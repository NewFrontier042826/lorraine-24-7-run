const crypto = require('crypto');
const {
  LORRAINE_GEMINI_MODELS,
  getGeminiApiKey,
  requireUser,
  loadUser,
  saveUser,
  sanitizeUserForClient,
  getTierEntitlements,
  hasTierFeature,
  manilaDayKey,
  parseBody,
  sendJson,
  cleanStr,
  normalizeTargetLocation,
  isPhilippinesLocation,
  isPhoneValidForLocation,
  getRedisConfig,
  redis,
} = require('../lorraine-core');
const { consumeGeminiQuota, getUserLimits, isOwnerUser } = require('./gemini-guard');

const MAX_CALLS_PER_USER = 6;

function getCurrentManilaMonthKey(now = Date.now()) {
  return manilaDayKey(now).slice(0, 7);
}

function getVoipQuotaStatus(user, now = Date.now()) {
  const ent = getTierEntitlements(user);
  const overrideRaw = Number(process.env.LORRAINE_VOIP_MIN_LIMIT_OVERRIDE || 0);
  const limitMins = overrideRaw > 0 ? overrideRaw : Math.max(0, Number(ent.voipMinLimit) || 0);
  const monthKey = getCurrentManilaMonthKey(now);
  const usage = (user && user.callUsage) || {};
  const usedMins = usage.monthKey === monthKey ? Math.max(0, Number(usage.monthMins) || 0) : 0;
  const remainingMins = Math.max(0, limitMins - usedMins);

  return {
    limitMins,
    usedMins,
    remainingMins,
    monthKey,
    totalCalls: Math.max(0, Number(usage.totalCalls) || 0),
    totalMins: Math.max(0, Number(usage.totalMins) || 0),
    lastCallAt: Number(usage.lastCallAt) || 0,
  };
}

function recordVoipMinutes(user, durationSec, legs = 1, now = Date.now()) {
  const billedMins = durationSec > 0 ? Math.ceil(durationSec / 60) * Math.max(1, Number(legs) || 1) : 0;
  if (billedMins <= 0) return;
  const monthKey = getCurrentManilaMonthKey(now);
  user.callUsage = user.callUsage || { totalCalls: 0, totalMins: 0, monthKey, monthMins: 0, lastCallAt: 0 };
  if (user.callUsage.monthKey !== monthKey) {
    user.callUsage.monthKey = monthKey;
    user.callUsage.monthMins = 0;
  }
  user.callUsage.monthMins = (Number(user.callUsage.monthMins) || 0) + billedMins;
  user.callUsage.totalMins = (Number(user.callUsage.totalMins) || 0) + billedMins;
  user.callUsage.lastCallAt = now;
}

const CALL_TTL_SEC = 86400;
const PAYLOAD_TTL_SEC = 3600;
const MAX_STORED_LEADS = 300;

const VALID_CALL_STATUSES = new Set([
  'queued',
  'dialing',
  'ringing',
  'live',
  'done',
  'completed',
  'busy',
  'no-answer',
  'failed',
  'canceled',
  'skipped',
]);

function getCallConfig(user) {
  const byo = (user && user.byo) || {};
  const hasByoTwilio = Boolean(byo.twilioAccountSid && byo.twilioAuthToken && byo.twilioFromNumber);
  const twilioSid = hasByoTwilio ? String(byo.twilioAccountSid).trim() : String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioToken = hasByoTwilio ? String(byo.twilioAuthToken).trim() : String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioFrom = hasByoTwilio
    ? String(byo.twilioFromNumber).trim()
    : String(process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_FROM_NUMBER || '').trim();
  const apiKeySid = String(process.env.TWILIO_API_KEY_SID || '').trim();
  const apiKeySecret = String(process.env.TWILIO_API_KEY_SECRET || '').trim();
  const twimlAppSid = String(process.env.TWILIO_TWIML_APP_SID || '').trim();
  const telnyxApiKey = String(process.env.TELNYX_API_KEY || '').trim();
  const telnyxConnectionId = String(process.env.TELNYX_CONNECTION_ID || '').trim();
  const telnyxFrom = String(process.env.TELNYX_FROM_NUMBER || '').trim();
  const geminiKey = getGeminiApiKey();
  const secret = String(
    process.env.LORRAINE_SESSION_SECRET ||
      process.env.CC_SESSION_SECRET ||
      process.env.KV_REST_API_TOKEN ||
      'lorraine-call-secret'
  ).trim();

  return {
    twilioSid,
    twilioToken,
    twilioFrom,
    apiKeySid,
    apiKeySecret,
    twimlAppSid,
    telnyxApiKey,
    telnyxConnectionId,
    telnyxFrom,
    telnyxReady: Boolean(telnyxApiKey && telnyxConnectionId && telnyxFrom),
    twilioReady: Boolean(twilioSid && twilioToken && twilioFrom),
    voipReady: Boolean(twilioSid && apiKeySid && apiKeySecret && twimlAppSid),
    geminiKey,
    secret,
  };
}

function buildTwilioVoipToken(cfg, user) {
  const now = Math.floor(Date.now() / 1000);
  const identity = cleanStr(user && user.email, 120) || `agent_${now}`;
  const header = Buffer.from(
    JSON.stringify({ typ: 'JWT', alg: 'HS256', cty: 'twilio-fpa;v=1' }),
    'utf8'
  ).toString('base64url');
  const payload = Buffer.from(
    JSON.stringify({
      jti: `${cfg.apiKeySid}-${now}`,
      iss: cfg.apiKeySid,
      sub: cfg.twilioSid,
      iat: now,
      exp: now + 3600,
      grants: {
        identity,
        voice: {
          incoming: { allow: true },
          outgoing: { application_sid: cfg.twimlAppSid },
        },
      },
    }),
    'utf8'
  ).toString('base64url');
  const sig = crypto.createHmac('sha256', cfg.apiKeySecret).update(`${header}.${payload}`).digest('base64url');
  return `${header}.${payload}.${sig}`;
}

function stripBanned(value, max = 300) {
  const raw = String(value == null ? '' : value)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0E\uFE0F\u200D]/gu, '')
    .replace(/https?:\/\/(?:www\.|m\.)?(?:facebook\.com|fb\.com|fb\.me)\S*/gi, '')
    .replace(/\bfrom our facebook page\b/gi, '')
    .replace(/\bfacebook\b/gi, '');
  return cleanStr(raw, max);
}

function maskPhone(num) {
  const s = String(num || '').trim();
  if (!s) return '';
  if (s.length <= 6) return s;
  return `${s.slice(0, 3)}***${s.slice(-4)}`;
}

function normalizePhone(raw, opts = {}) {
  const str = String(raw == null ? '' : raw).trim();
  if (!str) return '';
  const hasPlus = str.startsWith('+');
  const digits = str.replace(/\D/g, '');
  if (!digits) return '';
  const defaultPh = Boolean(opts && opts.defaultCountry === 'PH');

  let e164 = '';
  if (hasPlus) {
    e164 = `+${digits}`;
  } else if (/^09\d{9}$/.test(digits)) {
    e164 = `+63${digits.slice(1)}`;
  } else if (/^63\d{8,11}$/.test(digits)) {
    e164 = `+${digits}`;
  } else if (/^0[2-8]\d{7,9}$/.test(digits)) {
    e164 = `+63${digits.slice(1)}`;
  } else if (defaultPh && /^9\d{9}$/.test(digits)) {
    e164 = `+63${digits}`;
  } else if (defaultPh && /^[78]\d{7}$/.test(digits)) {
    e164 = `+632${digits}`;
  } else if (defaultPh && /^2[78]\d{7}$/.test(digits)) {
    e164 = `+63${digits}`;
  } else if (/^\d{10}$/.test(digits)) {
    e164 = `+1${digits}`;
  } else if (/^1\d{10}$/.test(digits)) {
    e164 = `+${digits}`;
  } else if (digits.length >= 8 && digits.length <= 15) {
    e164 = `+${digits}`;
  }

  return /^\+[1-9]\d{7,14}$/.test(e164) ? e164 : '';
}

function hmacSign(secret, payload) {
  return crypto.createHmac('sha256', secret).update(String(payload)).digest('base64url');
}

function verifyHmac(secret, payload, sig) {
  if (!sig || typeof sig !== 'string') return false;
  const expected = hmacSign(secret, payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function getQueryParam(req, name) {
  if (req.query && req.query[name] != null) {
    const val = req.query[name];
    return Array.isArray(val) ? String(val[0] || '') : String(val);
  }
  try {
    const u = new URL(req.url || '/', 'https://localhost');
    return u.searchParams.get(name) || '';
  } catch {
    return '';
  }
}

function parseFormOrJson(req) {
  let b = req.body;
  if (b && typeof b === 'object' && !Buffer.isBuffer(b)) {
    return b;
  }
  const text = Buffer.isBuffer(b) ? b.toString('utf8') : String(b || '').trim();
  if (!text) return {};
  if (text.startsWith('{')) {
    try {
      const parsed = JSON.parse(text);
      return parsed && typeof parsed === 'object' ? parsed : {};
    } catch {
      return {};
    }
  }
  const params = new URLSearchParams(text);
  const out = {};
  for (const [k, v] of params.entries()) out[k] = v;
  return out;
}

function getBaseUrl(req) {
  const configured = String(process.env.LORRAINE_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  const proto = String((req.headers && req.headers['x-forwarded-proto']) || 'https').split(',')[0].trim() || 'https';
  const host = String((req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || '').split(',')[0].trim();
  if (!host) {
    const err = new Error('Unable to determine public host for Twilio callback');
    err.status = 500;
    throw err;
  }
  return `${proto}://${host}`;
}

function escapeXml(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function twilioAuthHeader(cfg) {
  return `Basic ${Buffer.from(`${cfg.twilioSid}:${cfg.twilioToken}`).toString('base64')}`;
}

function mapTwilioError(status, data) {
  const code = Number(data && data.code);
  const msg = stripBanned((data && data.message) || '', 240);
  if (code === 21219 || code === 21608) {
    return {
      status: 400,
      code,
      message: 'Twilio Trial: verify this number in Twilio Verified Caller IDs first, or edit the lead phone to a verified number.',
    };
  }
  if (code === 21211 || code === 21214) {
    return {
      status: 400,
      code,
      message: 'Invalid destination phone number. Use E.164 format (e.g. +639171234567).',
    };
  }
  if (code === 20003) {
    return {
      status: 502,
      code,
      message: 'Twilio authentication failed. Verify TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.',
    };
  }
  if (code === 21215) {
    return {
      status: 400,
      code,
      message: 'Twilio geo-permissions block calling this country. Enable the destination country in Twilio Voice Geographic Permissions.',
    };
  }
  return {
    status: status >= 400 && status < 500 ? 400 : 502,
    code: code || undefined,
    message: msg || 'Twilio call request failed.',
  };
}

function buildCallScript(lead, user) {
  const campaign = (user && user.campaign) || {};
  const senderFull = stripBanned(campaign.senderName || (user && user.name) || 'Lorraine', 80) || 'Lorraine';
  const senderFirst = senderFull.replace(/^(mr|mrs|ms|dr)\.?\s+/i, '').trim().split(/\s+/)[0] || 'Lorraine';
  const agency = stripBanned(campaign.agency || 'Pru Life UK', 80) || 'Pru Life UK';
  const focusRaw = stripBanned(
    campaign.focus || 'Life Insurance, Health Coverage, College Fund Plan, Retirement Planning',
    200
  );
  const focusTop = focusRaw
    .split(/[,|]+/)
    .map((s) => s.trim())
    .filter(Boolean)
    .slice(0, 2)
    .join(' and ') || 'Life and Health Protection';

  const contactName = stripBanned(lead && lead.name, 80);
  const firstName = contactName ? contactName.split(/\s+/)[0] : '';
  const biz = stripBanned((lead && lead.business) || 'your business', 120) || 'your business';
  const loc = stripBanned((lead && lead.location) || (user && user.lastLocation) || '', 80);

  const greetingTarget = firstName || `the owner of ${biz}`;
  const locPhrase = loc ? ` in ${loc}` : '';

  return {
    opening: `Hi, this is ${senderFirst} from ${agency}, calling for ${greetingTarget}. Do you have 30 seconds?`,
    hook: `We help business owners${locPhrase} set up ${focusTop} to protect their family and key income.`,
    discovery: `How are you currently handling personal or business coverage planning for ${biz}?`,
    close: `I can send a brief 1-page overview and book a 10-minute review this week. Would morning or afternoon work better?`,
  };
}

function extractJsonArray(text) {
  const cleaned = String(text || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  if (!cleaned) return null;
  try {
    const direct = JSON.parse(cleaned);
    if (Array.isArray(direct)) return direct;
    if (direct && Array.isArray(direct.leads)) return direct.leads;
    if (direct && Array.isArray(direct.numbers)) return direct.numbers;
  } catch {
    // Locate array slice
  }
  const start = cleaned.indexOf('[');
  const end = cleaned.lastIndexOf(']');
  if (start !== -1 && end > start) {
    try {
      const sub = JSON.parse(cleaned.slice(start, end + 1));
      if (Array.isArray(sub)) return sub;
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function discoverNumbersWithGemini(cfg, location, count) {
  if (!cfg.geminiKey) {
    const err = new Error('GEMINI_KEY is not configured');
    err.status = 503;
    throw err;
  }

  const resolvedLocation = normalizeTargetLocation(location) || cleanStr(location, 120);
  const phRule = isPhilippinesLocation(resolvedLocation)
    ? '- Target location is in the Philippines. Return ONLY businesses physically located there with Philippine phone numbers (+63, 02, or 09). NEVER return foreign numbers (e.g. +351, +1, +44).'
    : '';
  const models = LORRAINE_GEMINI_MODELS;
  const buildPrompt = (useSearch) =>
    [
      `Find ${count} real local businesses in "${resolvedLocation}" that have a listed public phone number.`,
      useSearch
        ? 'Use Google Search to retrieve real businesses with their actual public landline or mobile numbers.'
        : 'Return real local businesses in that area with valid dialable local phone numbers.',
      'Return ONLY a valid JSON array with no markdown fences and no commentary.',
      'Each item must match: {"business":"Business Name","name":"Owner or Manager if known else empty string","phone":"Phone number in E.164 or local format","age":"Estimated 2-digit age 33-56 or empty string","email":"Verified inquiry email if known else empty string"}',
      'Rules:',
      '- Every item MUST include a valid dialable phone number.',
      phRule,
      '- Never use placeholder emails like example.com.',
      '- Zero emojis and zero Facebook mentions.',
    ]
      .filter(Boolean)
      .join('\n');

  for (const model of models) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const r = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: buildPrompt(true) }] }],
            tools: [{ google_search: {} }],
            generationConfig: {
              temperature: 0.25,
              maxOutputTokens: 2048,
              thinkingConfig: { thinkingLevel: 'MINIMAL' },
            },
          }),
        },
        15000
      );
      const json = await r.json().catch(() => null);
      const parts = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
      const text = Array.isArray(parts)
        ? parts
            .filter((p) => p && !p.thought && p.text)
            .map((p) => p.text)
            .join('\n')
            .trim()
        : '';
      const arr = r.ok ? extractJsonArray(text) : null;
      if (Array.isArray(arr) && arr.length > 0) {
        return arr;
      }
      if (r.status === 404) continue;
    } catch {
      // Fall back to standard JSON generation
    }

    try {
      const r2 = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: buildPrompt(false) }] }],
            generationConfig: {
              temperature: 0.3,
              maxOutputTokens: 2048,
              responseMimeType: 'application/json',
              thinkingConfig: { thinkingLevel: 'MINIMAL' },
            },
          }),
        },
        11000
      );
      const json2 = await r2.json().catch(() => null);
      const parts2 = json2 && json2.candidates && json2.candidates[0] && json2.candidates[0].content && json2.candidates[0].content.parts;
      const text2 = Array.isArray(parts2)
        ? parts2
            .filter((p) => p && !p.thought && p.text)
            .map((p) => p.text)
            .join('\n')
            .trim()
        : '';
      const arr2 = r2.ok ? extractJsonArray(text2) : null;
      if (Array.isArray(arr2) && arr2.length > 0) {
        return arr2;
      }
    } catch {
      // Try next model
    }
  }

  return [];
}

async function findMissingNumbersWithGemini(cfg, missingLeads, defaultLocation) {
  if (!cfg.geminiKey || !missingLeads.length) return [];

  const compact = missingLeads.map((l) => ({
    id: l.id,
    business: stripBanned(l.business, 120),
    location: stripBanned(l.location || defaultLocation, 100),
  }));

  const prompt = [
    `Find the public business phone numbers for these local businesses: ${JSON.stringify(compact)}`,
    'Use Google Search to verify each business public phone number.',
    'Return ONLY a valid JSON array matching [{"id":"...","phone":"..."}].',
    'Leave "phone" as "" if no public phone number can be confirmed. Never invent fake numbers. Zero emojis.',
  ].join('\n');

  const models = LORRAINE_GEMINI_MODELS;
  for (const model of models) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`;
    try {
      const r = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': cfg.geminiKey,
          },
          body: JSON.stringify({
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            tools: [{ google_search: {} }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 1024,
              thinkingConfig: { thinkingLevel: 'MINIMAL' },
            },
          }),
        },
        14000
      );
      const json = await r.json().catch(() => null);
      const parts = json && json.candidates && json.candidates[0] && json.candidates[0].content && json.candidates[0].content.parts;
      const text = Array.isArray(parts)
        ? parts
            .filter((p) => p && !p.thought && p.text)
            .map((p) => p.text)
            .join('\n')
            .trim()
        : '';
      const arr = r.ok ? extractJsonArray(text) : null;
      if (Array.isArray(arr) && arr.length > 0) {
        return arr;
      }
    } catch {
      // Try next model
    }
  }
  return [];
}

function makeGeneratedLead(item, location) {
  const business = stripBanned(item && (item.business || item.businessName), 140);
  const rawLoc = stripBanned(location, 120);
  const loc = normalizeTargetLocation(rawLoc) || rawLoc;
  const targetPh = isPhilippinesLocation(loc);
  const phone = normalizePhone(item && (item.phone || item.number), targetPh ? { defaultCountry: 'PH' } : undefined);
  if (!business || !phone || !isPhoneValidForLocation(phone, loc)) return null;
  const hash = crypto
    .createHash('sha1')
    .update(`${business.toLowerCase()}|${loc.toLowerCase()}`)
    .digest('hex')
    .slice(0, 12);

  const rawEmail = stripBanned(item && item.email, 160).toLowerCase();
  const validEmail = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail) && !/example\./i.test(rawEmail) ? rawEmail : '';
  const ageRaw = stripBanned(item && item.age, 16);
  const now = Date.now();

  return {
    id: `lead_${hash}`,
    phone,
    name: stripBanned(item && item.name, 100),
    age: /^\d{2}$/.test(ageRaw) ? ageRaw : '',
    business,
    email: validEmail,
    location: loc,
    status: 'scraped',
    callStatus: 'queued',
    phoneSource: 'generated',
    channel: 'online',
    contact_count: 0,
    last_topic: 'Pending initial outreach',
    next_topic: 'Business protection intro',
    pitchSubject: '',
    pitchBody: '',
    sentAt: 0,
    followupDueAt: 0,
    followupSentAt: 0,
    createdAt: now,
    updatedAt: now,
  };
}

async function kvSetJson(key, value, ttlSec) {
  if (!getRedisConfig().configured) return;
  const serialized = JSON.stringify(value);
  if (ttlSec && ttlSec > 0) {
    await redis(['SET', key, serialized, 'EX', String(Math.ceil(ttlSec))]);
  } else {
    await redis(['SET', key, serialized]);
  }
}

async function kvGetJson(key) {
  if (!getRedisConfig().configured) return null;
  const raw = await redis(['GET', key]);
  if (!raw) return null;
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

async function handleTwiml(req, res, cfg) {
  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Content-Type', 'text/xml; charset=utf-8');
    return res.status(405).send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
  }

  const key = cleanStr(getQueryParam(req, 'key'), 64);
  const sig = cleanStr(getQueryParam(req, 'sig'), 128);

  if (!key || !sig || !verifyHmac(cfg.secret, `lorraine-twiml:${key}`, sig)) {
    res.setHeader('Content-Type', 'text/xml; charset=utf-8');
    return res.status(403).send('<?xml version="1.0" encoding="UTF-8"?><Response><Hangup/></Response>');
  }

  const payload = await kvGetJson(`lorraine:callpayload:${key}`);
  res.setHeader('Content-Type', 'text/xml; charset=utf-8');

  if (!payload) {
    return res.status(200).send(
      '<?xml version="1.0" encoding="UTF-8"?><Response><Say voice="Polly.Joanna-Neural">Hello from Pru Life UK. Thank you for your time.</Say></Response>'
    );
  }

  if (payload.agentPhone && payload.leadPhone) {
    const biz = escapeXml(payload.businessName || 'your prospect');
    const callerId = escapeXml(payload.from || cfg.twilioFrom);
    const dest = escapeXml(payload.leadPhone);
    const xml = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<Response>',
      `  <Say voice="Polly.Joanna-Neural">Connecting you to ${biz} now.</Say>`,
      `  <Dial callerId="${callerId}" timeout="25" timeLimit="180">${dest}</Dial>`,
      '</Response>',
    ].join('\n');
    return res.status(200).send(xml);
  }

  const pitch = [payload.opening, payload.hook].filter(Boolean).join('. ') ||
    `Hello, this is a quick call for ${payload.businessName || 'your business'} regarding protection and financial planning.`;

  const safePitch = escapeXml(stripBanned(pitch, 600));
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<Response>',
    `  <Say voice="Polly.Joanna-Neural">${safePitch}</Say>`,
    '  <Pause length="2"/>',
    '  <Say voice="Polly.Joanna-Neural">Thank you for your time.</Say>',
    '</Response>',
  ].join('\n');
  return res.status(200).send(xml);
}

async function handleTwilioStatus(req, res, cfg) {
  if (req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const body = parseFormOrJson(req);
  const callSid = cleanStr(body.CallSid || body.callSid || '', 64);
  const callStatus = cleanStr(body.CallStatus || body.callStatus || '', 32).toLowerCase();
  const duration = parseInt(body.CallDuration || body.callDuration || '0', 10) || 0;
  const userB64 = cleanStr(getQueryParam(req, 'u'), 240);
  const leadId = cleanStr(getQueryParam(req, 'leadId'), 80);
  const sig = cleanStr(getQueryParam(req, 'sig'), 128);

  if (callSid && /^[\w-]{6,64}$/.test(callSid)) {
    const existing = (await kvGetJson(`lorraine:call:${callSid}`)) || {};
    await kvSetJson(
      `lorraine:call:${callSid}`,
      {
        ...existing,
        callSid,
        status: callStatus || existing.status || 'completed',
        duration: duration || existing.duration || 0,
        updatedAt: Date.now(),
      },
      CALL_TTL_SEC
    );
  }

  if (userB64 && leadId && sig && verifyHmac(cfg.secret, `lorraine-status:${userB64}:${leadId}`, sig)) {
    try {
      const email = Buffer.from(userB64, 'base64url').toString('utf8');
      const user = await loadUser(email);
      if (user && Array.isArray(user.leads)) {
        const idx = user.leads.findIndex((l) => l && l.id === leadId);
        if (idx >= 0) {
          const mapped =
            callStatus === 'completed' || callStatus === 'canceled'
              ? 'done'
              : VALID_CALL_STATUSES.has(callStatus)
              ? callStatus
              : user.leads[idx].callStatus || 'done';
          user.leads[idx] = {
            ...user.leads[idx],
            callStatus: mapped,
            lastCallDuration: duration || user.leads[idx].lastCallDuration || 0,
            lastCallAt: Date.now(),
          };
          if (callStatus === 'completed' && duration > 0) {
            const legs = user.campaign && user.campaign.agentPhone ? 2 : 1;
            recordVoipMinutes(user, duration, legs, Date.now());
          }
          await saveUser(user);
        }
      }
    } catch {
      // Do not fail Twilio webhook acknowledgement
    }
  }

  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  return res.status(200).send('OK');
}

async function handleCallStatus(req, res, cfg) {
  await requireUser(req);
  const sid = cleanStr(getQueryParam(req, 'sid'), 64);
  if (!sid || !/^[\w-]{6,64}$/.test(sid)) {
    return sendJson(res, 400, { ok: false, error: 'Valid call sid is required' });
  }

  const cached = (await kvGetJson(`lorraine:call:${sid}`)) || {};
  let status = String(cached.status || 'queued').toLowerCase();
  let duration = Number(cached.duration || 0);

  if (cfg.twilioReady) {
    try {
      const twRes = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioSid)}/Calls/${encodeURIComponent(sid)}.json`,
        {
          method: 'GET',
          headers: { Authorization: twilioAuthHeader(cfg) },
        }
      );
      if (twRes.ok) {
        const twData = await twRes.json().catch(() => null);
        if (twData && twData.status) {
          status = String(twData.status).toLowerCase();
          duration = parseInt(twData.duration || '0', 10) || duration;
          await kvSetJson(
            `lorraine:call:${sid}`,
            {
              ...cached,
              callSid: sid,
              status,
              duration,
              updatedAt: Date.now(),
            },
            CALL_TTL_SEC
          );
        }
      }
    } catch {
      // Return cached status if Twilio poll temporarily fails
    }
  }

  return sendJson(res, 200, {
    ok: true,
    callSid: sid,
    status,
    duration,
  });
}

module.exports = async function callHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(204).end();
  }

  const cfg = getCallConfig();
  const op = cleanStr(getQueryParam(req, 'op'), 40).toLowerCase();

  try {
    if (op === 'twiml') {
      return await handleTwiml(req, res, cfg);
    }
    if (op === 'twilio-status') {
      return await handleTwilioStatus(req, res, cfg);
    }
    if (op === 'call-status') {
      return await handleCallStatus(req, res, cfg);
    }

    const user = await requireUser(req);
    cfg = getCallConfig(user);

    if (req.method === 'GET') {
      const leads = Array.isArray(user.leads) ? user.leads : [];
      const withNumbers = leads.filter((l) => l && normalizePhone(l.phone));
      return sendJson(res, 200, {
        ok: true,
        twilioReady: cfg.twilioReady,
        telnyxReady: cfg.telnyxReady,
        voipReady: cfg.voipReady,
        voipUnlocked: hasTierFeature(user, 'voip'),
        voipQuota: getVoipQuotaStatus(user),
        twilioFrom: maskPhone(cfg.twilioFrom),
        agentPhone: (user.campaign && user.campaign.agentPhone) || '',
        numberCount: withNumbers.length,
        user: sanitizeUserForClient(user),
      });
    }

    if (req.method !== 'POST') {
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action || op, 40).toLowerCase();

    if (action === 'update-agent-phone') {
      const rawAgent = cleanStr(body.agentPhone, 40);
      let normalized = '';
      if (rawAgent) {
        normalized = normalizePhone(rawAgent);
        if (!normalized) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Enter a valid callback phone number (e.g. +639171234567).',
          });
        }
      }
      user.campaign = user.campaign || {};
      user.campaign.agentPhone = normalized;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        agentPhone: normalized,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'update-phone') {
      const leadId = cleanStr(body.leadId || body.id, 120);
      if (!leadId) return sendJson(res, 400, { ok: false, error: 'Lead ID is required' });
      const leads = Array.isArray(user.leads) ? user.leads : [];
      const idx = leads.findIndex((l) => l && l.id === leadId);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Lead not found' });

      const rawPhone = cleanStr(body.phone, 40);
      let nextPhone = '';
      if (rawPhone) {
        nextPhone = normalizePhone(rawPhone);
        if (!nextPhone) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Enter a valid phone number (e.g. +639171234567 or 09171234567).',
          });
        }
      }

      const prev = leads[idx];
      leads[idx] = {
        ...prev,
        phone: nextPhone,
        callStatus: nextPhone ? (prev.callStatus === 'failed' || !prev.callStatus ? 'queued' : prev.callStatus) : '',
        updatedAt: Date.now(),
      };
      user.leads = leads;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        lead: leads[idx],
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'add-number') {
      const business = stripBanned(body.business || body.name, 140);
      const name = stripBanned(body.name, 100);
      const rawPhone = cleanStr(body.phone, 40);
      const location = stripBanned(body.location || user.lastLocation || '', 120);
      const phone = normalizePhone(rawPhone);
      if (!business) return sendJson(res, 400, { ok: false, error: 'Business or contact name is required' });
      if (!phone) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Enter a valid phone number (e.g. +639171234567 or 09171234567).',
        });
      }

      const now = Date.now();
      const newLead = {
        id: `ld_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        phone,
        name,
        age: '',
        business,
        email: '',
        location,
        status: 'scraped',
        callStatus: 'queued',
        phoneSource: 'manual',
        channel: 'online',
        contact_count: 0,
        last_topic: 'Pending initial outreach',
        next_topic: 'Business protection intro',
        pitchSubject: '',
        pitchBody: '',
        sentAt: 0,
        followupDueAt: 0,
        followupSentAt: 0,
        createdAt: now,
        updatedAt: now,
      };
      const leads = Array.isArray(user.leads) ? [newLead, ...user.leads] : [newLead];
      user.leads = leads.slice(0, MAX_STORED_LEADS);
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        lead: newLead,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'generate-numbers') {
      const location = stripBanned(body.location || user.lastLocation, 120);
      if (!location || location.length < 2) {
        return sendJson(res, 400, { ok: false, error: 'Enter a target location to generate numbers' });
      }
      const quota = await consumeGeminiQuota(user, { kind: 'research' });
      if (!quota.allowed) {
        return sendJson(res, quota.status || 429, {
          ok: false,
          error: quota.error,
          quotaReason: quota.reason,
        });
      }
      const countRaw = parseInt(body.count, 10);
      const maxPerRun = quota.maxLeadsPerRun || 20;
      const count = Number.isFinite(countRaw) ? Math.min(maxPerRun, Math.max(3, countRaw)) : Math.min(maxPerRun, 10);

      const rawItems = await discoverNumbersWithGemini(cfg, location, count);
      const created = [];
      const existing = Array.isArray(user.leads) ? [...user.leads] : [];

      for (const item of rawItems) {
        const candidate = makeGeneratedLead(item, location);
        if (!candidate) continue;
        const matchIdx = existing.findIndex(
          (l) =>
            l &&
            (l.id === candidate.id ||
              (l.phone && normalizePhone(l.phone) === candidate.phone) ||
              (cleanStr(l.business, 140).toLowerCase() === candidate.business.toLowerCase() &&
                cleanStr(l.location, 120).toLowerCase() === candidate.location.toLowerCase()))
        );
        if (matchIdx >= 0) {
          const prev = existing[matchIdx];
          existing[matchIdx] = {
            ...prev,
            phone: prev.phone || candidate.phone,
            name: prev.name || candidate.name,
            age: prev.age || candidate.age,
            email: prev.email || candidate.email,
            callStatus: prev.callStatus || 'queued',
            phoneSource: prev.phoneSource || 'generated',
            updatedAt: Date.now(),
          };
          created.push(existing[matchIdx]);
        } else {
          existing.unshift(candidate);
          created.push(candidate);
        }
      }

      if (!created.length) {
        return sendJson(res, 404, {
          ok: false,
          error: 'No business phone numbers discovered for that location. Try a broader city or district.',
        });
      }

      user.leads = existing.slice(0, MAX_STORED_LEADS);
      user.lastLocation = location;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        count: created.length,
        generatedLeads: created,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'find-missing-numbers') {
      const leads = Array.isArray(user.leads) ? [...user.leads] : [];
      const missingAll = leads.filter((l) => l && !normalizePhone(l.phone) && l.business);
      if (!missingAll.length) {
        return sendJson(res, 200, {
          ok: true,
          updatedCount: 0,
          user: sanitizeUserForClient(user),
        });
      }

      const quota = await consumeGeminiQuota(user, { kind: 'research' });
      if (!quota.allowed) {
        return sendJson(res, quota.status || 429, {
          ok: false,
          error: quota.error,
          quotaReason: quota.reason,
        });
      }
      const missing = missingAll.slice(0, quota.maxLeadsPerRun || 15);

      const found = await findMissingNumbersWithGemini(cfg, missing, user.lastLocation || '');
      let updatedCount = 0;
      const byId = new Map();
      for (const item of found) {
        if (!item || !item.id || !item.phone) continue;
        const norm = normalizePhone(item.phone);
        if (norm) byId.set(String(item.id), norm);
      }

      for (let i = 0; i < leads.length; i += 1) {
        const l = leads[i];
        if (!l || !l.id) continue;
        const nextPhone = byId.get(String(l.id));
        if (nextPhone && !normalizePhone(l.phone)) {
          leads[i] = {
            ...l,
            phone: nextPhone,
            callStatus: l.callStatus || 'queued',
            phoneSource: 'generated',
            updatedAt: Date.now(),
          };
          updatedCount += 1;
        }
      }

      user.leads = leads;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        updatedCount,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'reset-queue') {
      const mode = cleanStr(body.mode || 'remaining', 20).toLowerCase();
      const leads = Array.isArray(user.leads) ? user.leads : [];
      for (let i = 0; i < leads.length; i += 1) {
        const l = leads[i];
        if (!l || !normalizePhone(l.phone)) continue;
        if (mode === 'all' || !l.callStatus || l.callStatus === 'failed' || l.callStatus === 'skipped' || l.callStatus === 'busy' || l.callStatus === 'no-answer') {
          l.callStatus = 'queued';
        }
      }
      user.leads = leads;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'complete-call') {
      const leadId = cleanStr(body.leadId || body.id, 120);
      if (!leadId) return sendJson(res, 400, { ok: false, error: 'Lead ID is required' });
      const leads = Array.isArray(user.leads) ? user.leads : [];
      const idx = leads.findIndex((l) => l && l.id === leadId);
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Lead not found' });

      const rawStatus = cleanStr(body.callStatus || 'done', 30).toLowerCase();
      const nextCallStatus = VALID_CALL_STATUSES.has(rawStatus)
        ? rawStatus === 'completed'
          ? 'done'
          : rawStatus
        : 'done';
      const duration = Math.max(0, parseInt(body.duration || '0', 10) || 0);
      const lead = { ...leads[idx] };
      lead.callStatus = nextCallStatus;
      lead.lastCallDuration = duration || lead.lastCallDuration || 0;
      lead.lastCallAt = Date.now();
      lead.updatedAt = Date.now();

      if (body.logTouchpoint === true) {
        lead.contact_count = (Number(lead.contact_count) || 0) + 1;
        lead.channel = 'online';
        lead.lastContactedAt = Date.now();
        lead.last_topic = cleanStr(body.topic || 'Auto call outreach', 200);
        lead.next_topic = lead.next_topic || 'Coverage consultation follow-up';
      }

      leads[idx] = lead;
      user.leads = leads;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        lead,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'voip-token') {
      if (!hasTierFeature(user, 'voip')) {
        return sendJson(res, 403, {
          ok: false,
          requiredTier: 't2_pro',
          error: 'In-app VoIP requires hundreds (Admin Access). Use Call Phone for tens.',
        });
      }
      if (!cfg.voipReady) {
        return sendJson(res, 503, {
          ok: false,
          voipReady: false,
          error: 'WebRTC VoIP credentials (TWILIO_API_KEY_SID, TWILIO_API_KEY_SECRET, TWILIO_TWIML_APP_SID) are not configured.',
        });
      }
      const token = buildTwilioVoipToken(cfg, user);
      return sendJson(res, 200, {
        ok: true,
        token,
        identity: user.email,
      });
    }

    if (action === 'dial') {
      if (!hasTierFeature(user, 'voip')) {
        return sendJson(res, 403, {
          ok: false,
          requiredTier: 't2_pro',
          error: 'In-app VoIP requires hundreds (Admin Access). Use Call Phone for tens.',
        });
      }
      if (!cfg.twilioReady && !cfg.telnyxReady) {
        return sendJson(res, 503, {
          ok: false,
          twilioReady: false,
          error: 'Voice provider not configured yet. Add Telnyx or Twilio credentials in Vercel.',
        });
      }

      const leadId = cleanStr(body.leadId || body.id, 120);
      const leads = Array.isArray(user.leads) ? user.leads : [];
      const idx = leadId ? leads.findIndex((l) => l && l.id === leadId) : -1;
      const lead = idx >= 0 ? leads[idx] : null;

      const leadPhone = normalizePhone(body.phone || (lead && lead.phone));
      if (!leadPhone) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Valid phone number required (e.g. +639171234567 or 09171234567).',
        });
      }

      let agentPhone = '';
      if (body.agentPhone !== undefined) {
        const agentRaw = cleanStr(body.agentPhone, 40);
        if (agentRaw) {
          agentPhone = normalizePhone(agentRaw);
          if (!agentPhone) {
            return sendJson(res, 400, {
              ok: false,
              error: 'Valid callback phone number required (e.g. +639171234567).',
            });
          }
        }
        user.campaign = user.campaign || {};
        user.campaign.agentPhone = agentPhone;
      } else {
        agentPhone = normalizePhone((user.campaign && user.campaign.agentPhone) || '');
      }

      const businessName = stripBanned(
        body.businessName || (lead && lead.business) || 'your business',
        120
      );
      const script = buildCallScript(lead || { business: businessName }, user);
      const baseUrl = getBaseUrl(req);
      const callKey = crypto.randomBytes(12).toString('hex');

      await kvSetJson(
        `lorraine:callpayload:${callKey}`,
        {
          leadId: lead ? lead.id : leadId,
          businessName,
          leadPhone,
          agentPhone,
          from: cfg.twilioFrom,
          opening: script.opening,
          hook: script.hook,
          createdAt: Date.now(),
        },
        PAYLOAD_TTL_SEC
      );

      const twimlSig = hmacSign(cfg.secret, `lorraine-twiml:${callKey}`);
      const twimlUrl = `${baseUrl}/api/lorraine/call?op=twiml&key=${encodeURIComponent(callKey)}&sig=${encodeURIComponent(twimlSig)}`;
      const userB64 = Buffer.from(user.email, 'utf8').toString('base64url');
      const targetLeadId = (lead && lead.id) || leadId || '';
      const statusSig = hmacSign(cfg.secret, `lorraine-status:${userB64}:${targetLeadId}`);
      const statusUrl = `${baseUrl}/api/lorraine/call?op=twilio-status&u=${encodeURIComponent(userB64)}&leadId=${encodeURIComponent(targetLeadId)}&sig=${encodeURIComponent(statusSig)}`;

      const form = new URLSearchParams();
      form.append('To', agentPhone || leadPhone);
      form.append('From', cfg.twilioFrom);
      form.append('Url', twimlUrl);
      form.append('Method', 'POST');
      form.append('StatusCallback', statusUrl);
      form.append('StatusCallbackMethod', 'POST');
      form.append('StatusCallbackEvent', 'initiated');
      form.append('StatusCallbackEvent', 'ringing');
      form.append('StatusCallbackEvent', 'answered');
      form.append('StatusCallbackEvent', 'completed');
      form.append('Timeout', '25');
      form.append('TimeLimit', '180');

      user.callUsage = user.callUsage || { totalCalls: 0, totalMins: 0, monthKey: getCurrentManilaMonthKey(), monthMins: 0, lastCallAt: 0 };
      const todayKey = manilaDayKey();
      if (user.callUsage.dayKey !== todayKey) {
        user.callUsage.dayKey = todayKey;
        user.callUsage.dayCalls = 0;
      }
      const isAdmin = isOwnerUser(user);
      const userLimits = getUserLimits(user);
      const voipQuota = getVoipQuotaStatus(user);
      if (!isAdmin && voipQuota.limitMins > 0 && voipQuota.remainingMins <= 0) {
        return sendJson(res, 429, {
          ok: false,
          code: 'VOIP_LIMIT_REACHED',
          voipQuota,
          error: `Monthly VoIP limit reached (${voipQuota.limitMins} mins). Add an overage pack (+$25 / 50 mins) or upgrade.`,
        });
      }
      if (!isAdmin && voipQuota.limitMins === 0) {
        if (userLimits.dailyVoipCalls > 0) {
          if (Number(user.callUsage.dayCalls || 0) >= userLimits.dailyVoipCalls) {
            return sendJson(res, 429, {
              ok: false,
              code: 'CALL_LIMIT_REACHED',
              error: `Daily limit reached (${userLimits.dailyVoipCalls}/${userLimits.dailyVoipCalls} calls today). Resets tomorrow.`,
            });
          }
        } else if (Number(user.callUsage.totalCalls || 0) >= MAX_CALLS_PER_USER) {
          return sendJson(res, 429, {
            ok: false,
            code: 'CALL_LIMIT_REACHED',
            error: `Max ${MAX_CALLS_PER_USER} calls reached for this account.`,
          });
        }
      }

      let callSid = '';
      let status = 'queued';

      if (cfg.telnyxReady) {
        const txRes = await fetch('https://api.telnyx.com/v2/calls', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.telnyxApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            connection_id: cfg.telnyxConnectionId,
            to: agentPhone || leadPhone,
            from: cfg.telnyxFrom,
            timeout_secs: 25,
            time_limit_secs: 180,
          }),
        });
        const txData = await txRes.json().catch(() => null);
        if (!txRes.ok || !txData || !txData.data || !txData.data.call_control_id) {
          const msg =
            (txData && txData.errors && txData.errors[0] && (txData.errors[0].detail || txData.errors[0].title)) ||
            `Telnyx HTTP ${txRes.status}`;
          return sendJson(res, txRes.status >= 400 && txRes.status < 500 ? 400 : 502, {
            ok: false,
            code: 'TELNYX_CALL_ERROR',
            error: cleanStr(msg, 200),
          });
        }
        callSid = String(txData.data.call_control_id);
        status = 'dialing';
      } else {
        const twRes = await fetch(
          `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioSid)}/Calls.json`,
          {
            method: 'POST',
            headers: {
              Authorization: twilioAuthHeader(cfg),
              'Content-Type': 'application/x-www-form-urlencoded',
            },
            body: form.toString(),
          }
        );
        const twData = await twRes.json().catch(() => null);
        if (!twRes.ok || !twData || !twData.sid) {
          const mapped = mapTwilioError(twRes.status, twData);
          return sendJson(res, mapped.status, {
            ok: false,
            code: mapped.code,
            error: mapped.message,
          });
        }

        callSid = String(twData.sid);
        status = String(twData.status || 'queued').toLowerCase();
      }

      user.callUsage.totalCalls = (Number(user.callUsage.totalCalls) || 0) + 1;
      user.callUsage.dayCalls = (Number(user.callUsage.dayCalls) || 0) + 1;
      user.callUsage.lastCallAt = Date.now();

      await kvSetJson(
        `lorraine:call:${callSid}`,
        {
          callSid,
          leadId: targetLeadId,
          status,
          duration: 0,
          updatedAt: Date.now(),
        },
        CALL_TTL_SEC
      );

      if (idx >= 0) {
        leads[idx] = {
          ...leads[idx],
          phone: leadPhone,
          callStatus: 'dialing',
          lastCallSid: callSid,
          lastCallAt: Date.now(),
          updatedAt: Date.now(),
        };
        user.leads = leads;
      }

      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        callSid,
        status,
        script,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'hangup') {
      if (!cfg.twilioReady) {
        return sendJson(res, 503, { ok: false, twilioReady: false, error: 'Twilio not configured yet.' });
      }
      const callSid = cleanStr(body.callSid || body.sid, 64);
      if (!callSid || !/^[\w-]{6,64}$/.test(callSid)) {
        return sendJson(res, 400, { ok: false, error: 'Valid callSid is required' });
      }

      const form = new URLSearchParams();
      form.append('Status', 'completed');

      const twRes = await fetch(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(cfg.twilioSid)}/Calls/${encodeURIComponent(callSid)}.json`,
        {
          method: 'POST',
          headers: {
            Authorization: twilioAuthHeader(cfg),
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        }
      );
      if (!twRes.ok) {
        const twData = await twRes.json().catch(() => null);
        const mapped = mapTwilioError(twRes.status, twData);
        return sendJson(res, mapped.status, { ok: false, error: mapped.message });
      }

      const cached = (await kvGetJson(`lorraine:call:${callSid}`)) || {};
      user.callUsage.totalCalls = (Number(user.callUsage.totalCalls) || 0) + 1;
      user.callUsage.dayCalls = (Number(user.callUsage.dayCalls) || 0) + 1;
      user.callUsage.lastCallAt = Date.now();

      await kvSetJson(
        `lorraine:call:${callSid}`,
        {
          ...cached,
          callSid,
          status: 'completed',
          updatedAt: Date.now(),
        },
        CALL_TTL_SEC
      );

      return sendJson(res, 200, {
        ok: true,
        callSid,
        status: 'completed',
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported call action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'Call request failed', 240),
    });
  }
}

module.exports.buildCallScript = buildCallScript;
module.exports.normalizePhone = normalizePhone;
module.exports.discoverNumbersWithGemini = discoverNumbersWithGemini;
module.exports.getCallConfig = getCallConfig;
module.exports.stripBanned = stripBanned;

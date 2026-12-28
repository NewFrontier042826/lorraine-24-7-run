const crypto = require('crypto');
const {
  LORRAINE_GEMINI_MODELS,
  getGeminiApiKeys,
  getGeminiApiKey,
  requireUser,
  loadUser,
  saveUser,
  withUserLock,
  sanitizeUserForClient,
  getValidGoogleAccessToken,
  hasTierFeature,
  manilaDayKey,
  parseBody,
  sendJson,
  cleanStr,
  normEmail,
  normalizeTargetLocation,
  isPhilippinesLocation,
  isPhoneValidForLocation,
} = require('../lorraine-core');
const {
  discoverBusinesses,
  syncAllLeadsToGoogleSheet,
  cleanPhone,
  cleanValidEmail,
  stripBannedContent,
  makeLeadId,
} = require('./scrape');
const {
  buildDeterministicPitch,
  populatePitchesForLeads,
  buildRawMimeMessage,
  sendGmailMessage,
  isValidEmail,
} = require('./scheduler');
const {
  buildCallScript,
  normalizePhone,
  getCallConfig,
  stripBanned,
} = require('./call');
const {
  getSemaphoreConfig,
  normalizePhMobile,
  getSmsQuotaStatus,
  sendSemaphoreSms,
  buildSmsPitch,
  recordSmsUsage,
} = require('./sms');
const {
  computeAvailableSlots,
  formatManilaTime,
  getCalendarBusyRanges,
  createCalendarEvent,
} = require('./calendar');
const { consumeGeminiQuota } = require('./gemini-guard');

const GEMINI_MODEL = LORRAINE_GEMINI_MODELS[0] || 'gemini-3.5-flash-lite';
const GEMINI_SECONDARY_MODEL = LORRAINE_GEMINI_MODELS[1] || 'gemini-3.6-flash';
const GEMINI_TERTIARY_MODEL = LORRAINE_GEMINI_MODELS[2] || 'gemini-3.8-flash';
const MAX_STORED_LEADS = 1000;
const DAY_MS = 86400 * 1000;
const MANILA_OFFSET_MS = 8 * 3600 * 1000;

function stripSafe(value, max = 300) {
  return stripBannedContent(value, max);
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

function extractLocationFromPrompt(prompt) {
  const clean = stripSafe(prompt, 600);
  if (!clean) return '';
  const labeledMatch = /\bLocation\s*:\s*([^;|\n]{2,80})/i.exec(clean);
  if (labeledMatch && labeledMatch[1]) {
    const firstLoc = labeledMatch[1].split(',')[0];
    const raw = stripSafe(firstLoc, 80);
    return normalizeTargetLocation(raw) || raw;
  }
  const match = /\b(?:in|around|near|at|from)\s+([A-Za-z0-9\s,.-]{2,60})$/i.exec(clean);
  if (match && match[1]) {
    const raw = stripSafe(match[1].replace(/[.?!]+$/, ''), 80);
    return normalizeTargetLocation(raw) || raw;
  }
  const midMatch = /\b(?:in|around|near)\s+([A-Za-z0-9\s.-]{2,45})(?:\s+(?:with|for|that|who|and)\b|$)/i.exec(clean);
  if (midMatch && midMatch[1]) {
    const raw = stripSafe(midMatch[1], 80);
    return normalizeTargetLocation(raw) || raw;
  }
  if (clean.split(/\s+/).length <= 3) {
    return normalizeTargetLocation(clean) || clean;
  }
  return '';
}

function disambiguatePromptLocations(prompt) {
  const clean = stripSafe(prompt, 600);
  if (!clean) return '';
  const extracted = extractLocationFromPrompt(clean);
  if (!isPhilippinesLocation(extracted)) return clean;
  return clean.replace(/\bLocation\s*:\s*([^;|\n]{2,80})/i, (_m, rawLoc) => {
    const expanded = normalizeTargetLocation(rawLoc) || stripSafe(rawLoc, 80);
    return `Location: ${expanded}`;
  });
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
  } catch {
    // Fall through to bracket slice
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

function extractJsonObject(text) {
  const cleaned = String(text || '')
    .replace(/```json\s*/gi, '')
    .replace(/```\s*/g, '')
    .trim();
  if (!cleaned) return null;
  try {
    const direct = JSON.parse(cleaned);
    if (direct && typeof direct === 'object' && !Array.isArray(direct)) return direct;
  } catch {
    // Fall through
  }
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      const sub = JSON.parse(cleaned.slice(start, end + 1));
      if (sub && typeof sub === 'object') return sub;
    } catch {
      return null;
    }
  }
  return null;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 8500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function discoverPromptLeadsWithGemini(prompt, count, cloneId, diagnostics, maxAttempts = 5) {
  const apiKeys = getGeminiApiKeys();
  if (!apiKeys.length) {
    if (diagnostics) diagnostics.gemini = 'GEMINI_KEY not set';
    return [];
  }

  const targetCount = Math.max(3, Math.min(15, Number(count) || 8));
  const sliceHint = cloneId
    ? `Focus on an independent non-overlapping segment for lane ${cloneId}.`
    : '';
  const disambiguatedPrompt = disambiguatePromptLocations(prompt);
  const extractedLoc = extractLocationFromPrompt(prompt);
  const phRule = isPhilippinesLocation(extractedLoc)
    ? `Target location is in the Philippines (${extractedLoc}). Return ONLY businesses physically located in that Philippine area with Philippine phone numbers (+63, 02, or 09). NEVER return foreign businesses or foreign phone numbers (such as +351, +1, +44).`
    : '';

  const buildPrompt = (useSearch) =>
    [
      `Find ${targetCount} real businesses or prospects matching: "${disambiguatedPrompt}".`,
      sliceHint,
      phRule,
      'If no city or region is specified, default to Metro Manila, Philippines.',
      useSearch
        ? 'Use Google Search to retrieve real public phone numbers and inquiry emails.'
        : 'Return real local businesses matching the niche and area with valid dialable phone numbers or business emails.',
      'Every item MUST include at least one valid dialable phone number or verified business inquiry email.',
      'Return ONLY a compact valid JSON array with no markdown and no commentary.',
      'Schema: [{"business":"Name","name":"Owner/Contact or empty","phone":"Local or E.164 phone","email":"Business email or empty","location":"City/district","nicheNote":"4-8 word fit note"}]',
      'Rules: Zero emojis. Only official business websites, never social media links. Never use example.com emails.',
    ]
      .filter(Boolean)
      .join('\n');

  const allAttempts = [
    { model: GEMINI_MODEL, useSearch: true, timeoutMs: 16000 },
    { model: GEMINI_SECONDARY_MODEL, useSearch: true, timeoutMs: 16000 },
    { model: GEMINI_MODEL, useSearch: false, timeoutMs: 12000 },
    { model: GEMINI_TERTIARY_MODEL, useSearch: false, timeoutMs: 12000 },
    { model: GEMINI_SECONDARY_MODEL, useSearch: false, timeoutMs: 12000 },
  ];
  const attempts = allAttempts.slice(0, Math.max(1, Math.min(allAttempts.length, Number(maxAttempts) || 5)));

  async function runSingleAttempt(attempt, apiKey, includeThinkingConfig) {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${attempt.model}:generateContent`;
    const generationConfig = attempt.useSearch
      ? { temperature: 0.2, maxOutputTokens: 2048 }
      : { temperature: 0.25, maxOutputTokens: 2048, responseMimeType: 'application/json' };
    if (includeThinkingConfig) {
      generationConfig.thinkingConfig = { thinkingLevel: 'MINIMAL' };
    }
    const payload = {
      contents: [{ role: 'user', parts: [{ text: buildPrompt(attempt.useSearch) }] }],
      generationConfig,
    };
    if (attempt.useSearch) {
      payload.tools = [{ google_search: {} }];
    }
    const resp = await fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify(payload),
      },
      attempt.timeoutMs
    );
    if (!resp.ok) {
      const errJson = await resp.json().catch(() => null);
      const errMsg = (errJson && errJson.error && errJson.error.message) || `HTTP ${resp.status}`;
      return { ok: false, status: resp.status, error: errMsg };
    }
    const data = await resp.json().catch(() => null);
    const parts =
      data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const text = Array.isArray(parts)
      ? parts
          .filter((p) => p && !p.thought && p.text)
          .map((p) => p.text)
          .join('\n')
          .trim()
      : '';
    const arr = extractJsonArray(text);
    if (Array.isArray(arr) && arr.length > 0) {
      return { ok: true, items: arr };
    }
    return { ok: false, status: 200, error: 'empty or non-JSON response' };
  }

  const errors = [];
  const deadKeys = new Set();

  for (const attempt of attempts) {
    const tag = `${attempt.model}${attempt.useSearch ? '+search' : ''}`;
    for (let kIdx = 0; kIdx < apiKeys.length; kIdx += 1) {
      if (deadKeys.has(kIdx)) continue;
      const apiKey = apiKeys[kIdx];
      try {
        let res = await runSingleAttempt(attempt, apiKey, true);
        if (!res.ok && res.status === 400 && /thinking/i.test(res.error || '')) {
          res = await runSingleAttempt(attempt, apiKey, false);
        }
        if (res.ok) {
          return res.items;
        }
        const msg = `${tag}: ${res.error}`;
        if (!errors.includes(msg)) errors.push(msg);
        if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(res.error || ''))) {
          deadKeys.add(kIdx);
          continue;
        }
        if (res.status === 429 && kIdx + 1 < apiKeys.length) {
          continue;
        }
        break;
      } catch (err) {
        const reason = err && err.name === 'AbortError' ? 'timeout' : (err && err.message) || 'network error';
        const msg = `${tag}: ${reason}`;
        if (!errors.includes(msg)) errors.push(msg);
        break;
      }
    }
  }
  if (diagnostics && errors.length) {
    diagnostics.gemini = errors.slice(0, 3).join(' | ');
  }
  return [];
}

function buildPreparedLead(raw, prompt, extractedLocation, cloneId, user) {
  const business = stripSafe(raw && (raw.business || raw.businessName || raw.company), 150);
  if (!business) return null;
  const rawLoc = stripSafe((raw && raw.location) || '', 120);
  if (extractedLocation && isPhilippinesLocation(extractedLocation) && rawLoc && !isPhilippinesLocation(rawLoc) && /\b(?:portugal|spain|france|uk|usa|united\s+states|canada|australia|singapore|malaysia|japan|india|germany|italy|brazil|mexico)\b/i.test(rawLoc)) {
    return null;
  }
  const loc = normalizeTargetLocation(rawLoc || extractedLocation || (user && user.lastLocation) || '') || stripSafe(rawLoc || extractedLocation || (user && user.lastLocation) || '', 120);
  const targetPh = isPhilippinesLocation(extractedLocation || loc);
  let phone = normalizePhone(raw && raw.phone, targetPh ? { defaultCountry: 'PH' } : undefined) || cleanPhone(raw && raw.phone);
  if (phone && !isPhoneValidForLocation(phone, extractedLocation || loc)) {
    phone = '';
  }
  const email = cleanValidEmail(raw && raw.email);
  if (!phone && !email) return null;
  const id = makeLeadId(business, loc || prompt);
  const now = Date.now();
  const baseLead = {
    id,
    phone,
    name: stripSafe(raw && raw.name, 100),
    age: cleanStr(raw && raw.age, 20),
    business,
    email,
    location: loc,
    nicheNote: stripSafe(raw && raw.nicheNote, 120),
    sourcePrompt: stripSafe(prompt, 200),
    cloneId: cleanStr(cloneId, 30),
    bucket: 'leads',
    leadCategory: 'New',
    status: 'queued',
    callStatus: phone ? 'queued' : '',
    channel: 'online',
    contact_count: 0,
    last_topic: 'Researched via prompt',
    next_topic: 'Concurrent outreach',
    appendedAt: now,
    createdAt: now,
    updatedAt: now,
  };

  baseLead.callScript = buildCallScript(baseLead, user);
  baseLead.smsPitch = buildSmsPitch(baseLead, user, false);
  return baseLead;
}

async function prepareScriptsForLeads(leads, user, prompt) {
  if (!Array.isArray(leads) || leads.length === 0) return;

  // Run email pitch generation and tailored call scripts concurrently
  await Promise.allSettled([
    populatePitchesForLeads(leads, user),
    (async () => {
      for (const lead of leads) {
        const base = buildCallScript(lead, user);
        if (lead.nicheNote) {
          base.hook = stripSafe(`${base.hook} (${lead.nicheNote})`, 220);
        } else if (prompt) {
          base.hook = stripSafe(base.hook, 220);
        }
        lead.callScript = base;
        if (!lead.smsPitch) {
          lead.smsPitch = buildSmsPitch(lead, user, false);
        }
      }
    })(),
  ]);
}

function mergeAppendedLeads(existingLeads, incomingLeads) {
  const existing = Array.isArray(existingLeads) ? [...existingLeads] : [];
  const appended = [];

  for (const incoming of incomingLeads) {
    if (!incoming || (!incoming.phone && !incoming.email)) continue;
    const matchIdx = existing.findIndex((item) => {
      if (!item) return false;
      if (item.id && item.id === incoming.id) return true;
      if (incoming.email && item.email && normEmail(item.email) === normEmail(incoming.email)) return true;
      if (incoming.phone && item.phone && normalizePhone(item.phone) === normalizePhone(incoming.phone)) return true;
      return (
        cleanStr(item.business, 150).toLowerCase() === cleanStr(incoming.business, 150).toLowerCase() &&
        cleanStr(item.location, 120).toLowerCase() === cleanStr(incoming.location, 120).toLowerCase()
      );
    });

    if (matchIdx >= 0) {
      const prev = existing[matchIdx];
      const merged = {
        ...incoming,
        ...prev,
        id: prev.id || incoming.id,
        phone: prev.phone || incoming.phone || '',
        email: prev.email || incoming.email || '',
        name: prev.name || incoming.name || '',
        location: prev.location || incoming.location || '',
        callScript: prev.callScript || incoming.callScript,
        pitchSubject: prev.pitchSubject || incoming.pitchSubject,
        pitchBody: prev.pitchBody || incoming.pitchBody,
        followupSubject: prev.followupSubject || incoming.followupSubject,
        followupBody: prev.followupBody || incoming.followupBody,
        smsPitch: prev.smsPitch || incoming.smsPitch,
        bucket: prev.bucket || 'leads',
        leadCategory: prev.leadCategory || 'New',
        appendedAt: prev.appendedAt || incoming.appendedAt,
        updatedAt: Date.now(),
      };
      existing[matchIdx] = merged;
      appended.push(merged);
    } else {
      existing.unshift(incoming);
      appended.push(incoming);
    }
  }

  const trimmed = existing.slice(0, MAX_STORED_LEADS);
  return { nextLeads: trimmed, appended };
}

async function handleResearchAndPrep(req, res, authUser, body) {
  const prompt = stripSafe(body.prompt || body.query || '', 600);
  if (!prompt || prompt.length < 2) {
    return sendJson(res, 400, { ok: false, error: 'Enter a target audience, niche, or location.' });
  }

  const quota = await consumeGeminiQuota(authUser, { kind: 'research' });
  if (!quota.allowed) {
    return sendJson(res, quota.status || 429, {
      ok: false,
      error: quota.error,
      quotaReason: quota.reason,
    });
  }

  const maxPerRun = quota.maxLeadsPerRun || 15;
  const count = Math.max(3, Math.min(maxPerRun, parseInt(body.count, 10) || Math.min(maxPerRun, 8)));
  const cloneId = cleanStr(body.cloneId, 30);
  const extractedLocation = extractLocationFromPrompt(prompt);

  // Step 1A: Grounded Gemini prompt research first; fast directory fallback only if needed
  const diagnostics = {};
  const geminiItems = await discoverPromptLeadsWithGemini(
    prompt,
    count,
    cloneId,
    diagnostics,
    quota.maxModelAttempts || 5
  ).catch(() => []);

  const prepared = [];
  const seenKey = new Set();
  function collectCandidates(items) {
    if (!Array.isArray(items)) return;
    for (const item of items) {
      const lead = buildPreparedLead(item, prompt, extractedLocation, cloneId, authUser);
      if (!lead) continue;
      const dedupeKey = `${lead.business.toLowerCase()}|${lead.phone || lead.email}`;
      if (seenKey.has(dedupeKey)) continue;
      seenKey.add(dedupeKey);
      prepared.push(lead);
      if (prepared.length >= count) break;
    }
  }

  collectCandidates(geminiItems);

  if (prepared.length < Math.min(3, count) && extractedLocation) {
    const osmItems = await discoverBusinesses(extractedLocation, {
      skipGemini: true,
      acceptEmail: true,
      maxRadii: 1,
    }).catch(() => []);
    collectCandidates(osmItems);
  }

  if (!prepared.length) {
    const detail = diagnostics.gemini ? ` (${stripSafe(diagnostics.gemini, 180)})` : '';
    return sendJson(res, 404, {
      ok: false,
      error: `No contacts with phone or email found for that prompt. Include a city or specific business type.${detail}`,
    });
  }

  // Step 1B: Concurrent Script & Pitch Prep
  await prepareScriptsForLeads(prepared, authUser, prompt);

  // Step 1C: Locked append to $THE_LEADS
  const result = await withUserLock(authUser.email, async () => {
    const freshUser = (await loadUser(authUser.email)) || authUser;
    const { nextLeads, appended } = mergeAppendedLeads(freshUser.leads, prepared);
    freshUser.leads = nextLeads;
    if (extractedLocation) {
      freshUser.lastLocation = extractedLocation;
    }
    const saved = await saveUser(freshUser);
    return { saved, appended };
  });

  if (result.saved.oauth && result.saved.oauth.refreshToken) {
    syncAllLeadsToGoogleSheet(result.saved, req).catch(() => null);
  }

  return sendJson(res, 200, {
    ok: true,
    prompt,
    cloneId,
    count: result.appended.length,
    leads: result.appended,
    user: sanitizeUserForClient(result.saved),
  });
}

async function sendSingleEmailChannel(user, lead, req) {
  const toEmail = cleanStr(lead && lead.email, 180).toLowerCase();
  if (!isValidEmail(toEmail)) {
    return { ok: false, skipped: true, reason: 'No valid email' };
  }
  if (!user.oauth || !user.oauth.refreshToken) {
    return { ok: false, skipped: true, reason: 'Google not connected' };
  }

  const accessToken = await getValidGoogleAccessToken(user, req);
  const fallback = buildDeterministicPitch(lead, user);
  const subject = stripSafe(lead.pitchSubject || fallback.pitchSubject, 140);
  const body = stripBannedContent(lead.pitchBody || fallback.pitchBody, 3000);
  const fromEmail = cleanStr((user.oauth && user.oauth.googleEmail) || user.email, 180);
  const senderName = stripSafe((user.campaign && user.campaign.senderName) || user.name, 100) || 'Lorraine';
  const customMessageId = `<lorraine.${crypto.randomBytes(12).toString('hex')}@lorraine-advisory.mail>`;

  const raw = buildRawMimeMessage({
    fromName: senderName,
    fromEmail,
    toName: stripSafe(lead.name, 100),
    toEmail,
    subject,
    body,
    messageId: customMessageId,
  });

  const sent = await sendGmailMessage(accessToken, {
    raw,
    threadId: lead.gmailThreadId || undefined,
  });

  return {
    ok: true,
    skipped: false,
    messageId: sent.id || '',
    threadId: sent.threadId || lead.gmailThreadId || '',
    subject,
    body,
    sentAt: Date.now(),
  };
}

async function sendSingleSmsChannel(user, lead) {
  const cfg = getSemaphoreConfig();
  if (!cfg.configured) {
    return { ok: false, skipped: true, reason: 'SMS not configured' };
  }
  const mobile = normalizePhMobile(lead && lead.phone);
  if (!mobile) {
    return { ok: false, skipped: true, reason: 'No PH mobile number' };
  }
  const quota = getSmsQuotaStatus(user);
  if (quota.remaining <= 0) {
    return { ok: false, skipped: true, reason: `SMS quota reached (${quota.limit})` };
  }
  const message = stripBannedContent((lead && lead.smsPitch) || buildSmsPitch(lead, user, false), 300);
  const sent = await sendSemaphoreSms({ to: mobile, message, cfg });
  return {
    ok: true,
    skipped: false,
    messageId: sent.messageId || '',
    status: sent.status || 'sent',
    recipient: mobile,
    message,
    sentAt: Date.now(),
  };
}

function buildCallChannelResult(user, lead) {
  const script = (lead && lead.callScript) || buildCallScript(lead, user);
  const rawPhone = cleanStr(lead && lead.phone, 40);
  const norm = normalizePhone(rawPhone) || rawPhone;
  const telDigits = String(norm || '').replace(/[^+\d]/g, '');
  return {
    ok: Boolean(telDigits),
    skipped: !telDigits,
    reason: telDigits ? '' : 'No phone number',
    mode: 'screen-dialer',
    phone: norm,
    telHref: telDigits ? `tel:${telDigits}` : '',
    script,
  };
}

async function handleOutreachConcurrent(req, res, authUser, body) {
  const leadId = cleanStr(body.leadId || body.id, 120);
  if (!leadId) {
    return sendJson(res, 400, { ok: false, error: 'Lead ID is required' });
  }

  const cloneId = cleanStr(body.cloneId, 30);
  const requested = Array.isArray(body.channels) && body.channels.length
    ? body.channels.map((c) => String(c).toLowerCase())
    : ['call', 'email', 'sms'];

  const leadSnapshot = (authUser.leads || []).find((l) => l && l.id === leadId);
  if (!leadSnapshot) {
    return sendJson(res, 404, { ok: false, error: 'Lead not found' });
  }

  const callPromise = requested.includes('call')
    ? Promise.resolve(buildCallChannelResult(authUser, leadSnapshot))
    : Promise.resolve({ ok: false, skipped: true, reason: 'Not requested' });

  const emailPromise = requested.includes('email')
    ? sendSingleEmailChannel(authUser, leadSnapshot, req).catch((err) => ({
        ok: false,
        skipped: false,
        reason: cleanStr(err && err.message, 160) || 'Email failed',
      }))
    : Promise.resolve({ ok: false, skipped: true, reason: 'Not requested' });

  const smsPromise = requested.includes('sms')
    ? sendSingleSmsChannel(authUser, leadSnapshot).catch((err) => ({
        ok: false,
        skipped: false,
        reason: cleanStr(err && err.message, 160) || 'SMS failed',
      }))
    : Promise.resolve({ ok: false, skipped: true, reason: 'Not requested' });

  const [callRes, emailRes, smsRes] = await Promise.all([callPromise, emailPromise, smsPromise]);

  const savedResult = await withUserLock(authUser.email, async () => {
    const freshUser = (await loadUser(authUser.email)) || authUser;
    const list = Array.isArray(freshUser.leads) ? freshUser.leads : [];
    const idx = list.findIndex((l) => l && l.id === leadId);
    if (idx === -1) return { saved: freshUser, lead: leadSnapshot };

    const now = Date.now();
    const target = { ...list[idx] };
    target.callScript = callRes.script || target.callScript || buildCallScript(target, freshUser);
    target.lastContactedAt = now;
    target.updatedAt = now;

    if (callRes.ok) {
      target.callStatus = 'dialing';
      target.lastCallAt = now;
    }
    if (emailRes.ok) {
      target.sentAt = emailRes.sentAt || now;
      target.pitchSubject = emailRes.subject || target.pitchSubject;
      target.pitchBody = emailRes.body || target.pitchBody;
      target.gmailThreadId = emailRes.threadId || target.gmailThreadId || '';
      target.gmailMessageId = emailRes.messageId || target.gmailMessageId || '';
      target.followupDueAt = (emailRes.sentAt || now) + 3 * DAY_MS;
      target.contact_count = (Number(target.contact_count) || 0) + 1;
      if (target.status === 'scraped' || target.status === 'queued') target.status = 'pitched';
    }
    if (smsRes.ok) {
      target.smsSentAt = smsRes.sentAt || now;
      target.smsMessageId = smsRes.messageId || '';
      target.smsStatus = smsRes.status || 'sent';
      target.smsPitch = smsRes.message || target.smsPitch;
      target.contact_count = (Number(target.contact_count) || 0) + 1;
      recordSmsUsage(freshUser, smsRes.sentAt || now);
      if (target.status === 'scraped' || target.status === 'queued') target.status = 'pitched';
    }

    const summaryParts = [];
    if (callRes.ok) summaryParts.push('Call');
    if (emailRes.ok) summaryParts.push('Email');
    if (smsRes.ok) summaryParts.push('SMS');
    if (summaryParts.length) {
      target.last_topic = `Outreach: ${summaryParts.join(' + ')}`;
      target.threadNotes = [
        {
          id: `nt_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          text: target.last_topic,
          at: now,
          day: Math.max(1, parseInt(target.followupDay, 10) || 1),
          channel: 'online',
        },
        ...(Array.isArray(target.threadNotes) ? target.threadNotes : []),
      ].slice(0, 40);
    }

    list[idx] = target;
    freshUser.leads = list;
    const saved = await saveUser(freshUser);
    return { saved, lead: target };
  });

  return sendJson(res, 200, {
    ok: true,
    leadId,
    cloneId,
    script: callRes.script || buildCallScript(leadSnapshot, authUser),
    results: { call: callRes, email: emailRes, sms: smsRes },
    lead: savedResult.lead,
    user: sanitizeUserForClient(savedResult.saved),
  });
}

function leadMatchesContainer(lead, container) {
  if (!lead || typeof lead !== 'object') return false;
  const bucket = cleanStr(lead.bucket, 30).toLowerCase();
  const cat = cleanStr(lead.leadCategory, 30).toLowerCase();
  if (container === 'follow_up') {
    if (bucket === 'follow_up') return true;
    if (!bucket && (cat === 'hot' || cat === 'warm' || lead.status === 'followup' || lead.status === 'booked')) {
      return true;
    }
    return false;
  }
  if (container === 'ice') {
    if (bucket === 'ice') return true;
    if (!bucket && (cat === 'ice' || cat === 'cold')) return true;
    return false;
  }
  return true;
}

async function handleBatchContainerAction(req, res, authUser, body) {
  const container = cleanStr(body.container, 30).toLowerCase();
  const channel = cleanStr(body.channel, 20).toLowerCase();
  if (!['follow_up', 'ice', 'leads'].includes(container)) {
    return sendJson(res, 400, { ok: false, error: 'Invalid container' });
  }
  if (!['call', 'email', 'sms'].includes(channel)) {
    return sendJson(res, 400, { ok: false, error: 'Invalid channel' });
  }

  const filterIds = Array.isArray(body.leadIds) && body.leadIds.length
    ? new Set(body.leadIds.map((id) => cleanStr(id, 120)))
    : null;

  const targets = (authUser.leads || []).filter((l) => {
    if (!leadMatchesContainer(l, container)) return false;
    if (filterIds && !filterIds.has(l.id)) return false;
    return true;
  });

  if (!targets.length) {
    return sendJson(res, 404, { ok: false, error: 'No leads in this container yet.' });
  }

  if (channel === 'call') {
    const queue = targets
      .filter((l) => Boolean(normalizePhone(l.phone) || cleanPhone(l.phone)))
      .map((l) => ({
        ...l,
        callScript: l.callScript || buildCallScript(l, authUser),
      }));
    if (!queue.length) {
      return sendJson(res, 400, { ok: false, error: 'No dialable phone numbers in this container.' });
    }
    return sendJson(res, 200, {
      ok: true,
      channel: 'call',
      container,
      queue,
    });
  }

  const details = [];
  const BATCH_SIZE = 4;
  for (let i = 0; i < targets.length; i += BATCH_SIZE) {
    const chunk = targets.slice(i, i + BATCH_SIZE);
    const settled = await Promise.allSettled(
      chunk.map(async (lead) => {
        const resItem = channel === 'email'
          ? await sendSingleEmailChannel(authUser, lead, req)
          : await sendSingleSmsChannel(authUser, lead);
        return { leadId: lead.id, business: lead.business, ...resItem };
      })
    );
    for (const s of settled) {
      if (s.status === 'fulfilled') {
        details.push(s.value);
      } else {
        details.push({ ok: false, skipped: false, reason: cleanStr(s.reason && s.reason.message, 120) });
      }
    }
  }

  const sentItems = details.filter((d) => d.ok);
  const saved = await withUserLock(authUser.email, async () => {
    const freshUser = (await loadUser(authUser.email)) || authUser;
    const list = Array.isArray(freshUser.leads) ? freshUser.leads : [];
    const now = Date.now();
    for (const item of sentItems) {
      const idx = list.findIndex((l) => l && l.id === item.leadId);
      if (idx === -1) continue;
      const t = { ...list[idx] };
      t.contact_count = (Number(t.contact_count) || 0) + 1;
      t.lastContactedAt = now;
      t.updatedAt = now;
      if (channel === 'email') {
        t.sentAt = item.sentAt || now;
        t.gmailThreadId = item.threadId || t.gmailThreadId || '';
        t.gmailMessageId = item.messageId || t.gmailMessageId || '';
        t.last_topic = `Batch Auto Email: ${item.subject || t.pitchSubject || 'Outreach'}`;
      } else {
        t.smsSentAt = item.sentAt || now;
        t.smsMessageId = item.messageId || '';
        t.smsStatus = item.status || 'sent';
        t.last_topic = 'Batch Auto SMS sent';
        recordSmsUsage(freshUser, item.sentAt || now);
      }
      list[idx] = t;
    }
    freshUser.leads = list;
    return await saveUser(freshUser);
  });

  return sendJson(res, 200, {
    ok: true,
    channel,
    container,
    attempted: details.length,
    sent: sentItems.length,
    skipped: details.filter((d) => d.skipped).length,
    details,
    user: sanitizeUserForClient(saved),
  });
}

function deterministicCategorize(transcript, callDurationSec) {
  const text = String(transcript || '').trim().toLowerCase();
  const dur = Number(callDurationSec) || 0;

  const hotRe = /\b(yes|sure|book|schedule|zoom|video\s*call|meeting|send\s*(?:me|proposal|details)|interested|tomorrow|this\s*week|available|go\s*ahead)\b/;
  const iceRe = /\b(not\s*interested|no\s*thanks|stop\s*calling|do\s*not\s*call|remove|wrong\s*number|busy|declined|no\s*answer|voicemail|hang\s*up)\b/;

  if (!text && dur < 10) {
    return {
      category: 'Ice',
      bucket: 'ice',
      summary: 'No conversation captured on call',
      nextTopic: 'Re-engage later via SMS or email',
      wantsAppointment: false,
    };
  }
  if (iceRe.test(text)) {
    return {
      category: 'Ice',
      bucket: 'ice',
      summary: 'Declined or unavailable during call',
      nextTopic: 'Low-pressure re-warm later',
      wantsAppointment: false,
    };
  }
  if (hotRe.test(text)) {
    return {
      category: 'Hot',
      bucket: 'follow_up',
      summary: 'Positive interest; ready for video consultation',
      nextTopic: 'Confirm video call appointment',
      wantsAppointment: true,
    };
  }
  return {
    category: 'Warm',
    bucket: 'follow_up',
    summary: text ? stripSafe(text, 160) : 'Initial contact made; needs follow-up',
    nextTopic: 'Follow-up call on coverage options',
    wantsAppointment: false,
  };
}

async function categorizeLeadWithGemini(transcript, callDurationSec, lead, authUser) {
  const fallback = deterministicCategorize(transcript, callDurationSec);
  const apiKey = getGeminiApiKey();
  if (!apiKey || !String(transcript || '').trim()) return fallback;

  if (authUser) {
    const quota = await consumeGeminiQuota(authUser, { kind: 'categorize' }).catch(() => ({ allowed: true }));
    if (quota && !quota.allowed) return fallback;
  }

  const prompt = [
    'Classify this sales call transcript into exactly one category: "Hot", "Warm", or "Ice".',
    'Rules:',
    '- "Hot": prospect showed clear interest or agreed to a meeting/video call/proposal.',
    '- "Warm": prospect engaged, asked questions, or requested callback/follow-up.',
    '- "Ice": prospect declined, asked not to call, wrong number, voicemail, or unresponsive.',
    `Lead business: ${stripSafe(lead && lead.business, 100)}`,
    `Call duration seconds: ${Number(callDurationSec) || 0}`,
    `Transcript: ${stripSafe(transcript, 1500)}`,
    'Return ONLY valid JSON: {"category":"Hot|Warm|Ice","summary":"max 16 words","nextTopic":"max 10 words","wantsAppointment":true|false}',
  ].join('\n');

  try {
    const resp = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig: {
            temperature: 0.1,
            maxOutputTokens: 256,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
          },
        }),
      },
      6500
    );
    if (!resp.ok) return fallback;
    const data = await resp.json().catch(() => null);
    const parts =
      data && data.candidates && data.candidates[0] && data.candidates[0].content && data.candidates[0].content.parts;
    const rawText = Array.isArray(parts)
      ? parts
          .filter((p) => p && !p.thought && p.text)
          .map((p) => p.text)
          .join('')
          .trim()
      : '';
    const parsed = extractJsonObject(rawText);
    if (!parsed) return fallback;

    const rawCat = String(parsed.category || '').trim().toLowerCase();
    const category = rawCat === 'hot' ? 'Hot' : rawCat === 'ice' || rawCat === 'cold' ? 'Ice' : 'Warm';
    return {
      category,
      bucket: category === 'Ice' ? 'ice' : 'follow_up',
      summary: stripSafe(parsed.summary, 160) || fallback.summary,
      nextTopic: stripSafe(parsed.nextTopic, 120) || fallback.nextTopic,
      wantsAppointment: category === 'Hot' || Boolean(parsed.wantsAppointment),
    };
  } catch {
    return fallback;
  }
}

async function scheduleFollowupSlot(user, req, category) {
  const daysOffset = category === 'Hot' ? 1 : category === 'Warm' ? 3 : 14;
  const targetMs = Date.now() + daysOffset * DAY_MS;
  const dateStr = manilaDayKey(targetMs);
  const { ranges } = await getCalendarBusyRanges(user, req, dateStr).catch(() => ({ ranges: [] }));
  const slots = computeAvailableSlots({ dateStr, durationMin: 15, busyRanges: ranges });
  const open = slots.find((s) => s.available) || slots[0];
  return {
    followupScheduledAt: open ? open.startIso : `${dateStr}T09:00:00+08:00`,
    label: open ? `${dateStr} ${open.timeLabel}` : `${dateStr} 9:00 AM`,
  };
}

async function scheduleVideoAppointment(user, req, lead, shouldBook, cloneId) {
  if (!shouldBook) return null;

  for (let offset = 1; offset <= 5; offset += 1) {
    const dateStr = manilaDayKey(Date.now() + offset * DAY_MS);
    const { ranges } = await getCalendarBusyRanges(user, req, dateStr).catch(() => ({ ranges: [] }));
    const slots = computeAvailableSlots({ dateStr, durationMin: 30, busyRanges: ranges });
    const open = slots.find((s) => s.available);
    if (!open) continue;

    const clientName = stripSafe((lead && (lead.name || lead.business)) || 'Client', 120);
    const topic = stripSafe(`Video Call Appointment - ${clientName}`, 160);
    const calRes = await createCalendarEvent(user, req, {
      summary: topic,
      description: `Lorraine auto-scheduled video consultation with ${clientName}`,
      startIso: open.startIso,
      endIso: open.endIso,
      attendeeEmail: lead ? lead.email : '',
    }).catch(() => ({ created: false, eventId: '', htmlLink: '' }));

    const now = Date.now();
    return {
      id: `mtg_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
      leadId: lead ? lead.id : '',
      clientName,
      topic,
      startIso: open.startIso,
      endIso: open.endIso,
      dateKey: dateStr,
      timeLabel: open.timeLabel,
      durationMin: 30,
      type: 'video_call',
      cloneId: cleanStr(cloneId, 30),
      dayOfReminder: true,
      provider: calRes.created ? 'google_calendar' : 'lorraine',
      googleEventId: calRes.eventId || '',
      googleHtmlLink: calRes.htmlLink || '',
      status: 'scheduled',
      createdAt: now,
    };
  }
  return null;
}

async function handlePostCallPipeline(req, res, authUser, body) {
  const leadId = cleanStr(body.leadId || body.id, 120);
  if (!leadId) {
    return sendJson(res, 400, { ok: false, error: 'Lead ID is required' });
  }

  const transcript = stripSafe(body.transcript || '', 3000);
  const callDurationSec = Math.max(0, parseInt(body.callDurationSec || '0', 10) || 0);
  const cloneId = cleanStr(body.cloneId, 30);

  const leadSnapshot = (authUser.leads || []).find((l) => l && l.id === leadId);
  if (!leadSnapshot) {
    return sendJson(res, 404, { ok: false, error: 'Lead not found' });
  }

  // Step 3B: Run Categorization, Follow-up Call Scheduling, and Appointment Scheduling in parallel
  const catResult = await categorizeLeadWithGemini(transcript, callDurationSec, leadSnapshot, authUser);
  const [followupSlot, appointment] = await Promise.all([
    scheduleFollowupSlot(authUser, req, catResult.category),
    scheduleVideoAppointment(
      authUser,
      req,
      leadSnapshot,
      catResult.category === 'Hot' || catResult.wantsAppointment,
      cloneId
    ),
  ]);

  const savedResult = await withUserLock(authUser.email, async () => {
    const freshUser = (await loadUser(authUser.email)) || authUser;
    const list = Array.isArray(freshUser.leads) ? freshUser.leads : [];
    const idx = list.findIndex((l) => l && l.id === leadId);
    if (idx === -1) return { saved: freshUser, lead: leadSnapshot };

    const now = Date.now();
    const target = { ...list[idx] };
    target.leadCategory = catResult.category;
    target.bucket = catResult.bucket;
    target.status = appointment ? 'booked' : catResult.bucket === 'ice' ? 'ice' : 'followup';
    target.transcript = transcript || target.transcript || '';
    target.lastCallDuration = callDurationSec || target.lastCallDuration || 0;
    target.callStatus = 'done';
    target.lastCallAt = now;
    target.lastContactedAt = now;
    target.updatedAt = now;
    target.last_topic = catResult.summary;
    target.next_topic = catResult.nextTopic;
    target.followupScheduledAt = followupSlot.followupScheduledAt;
    target.followupLabel = followupSlot.label;
    if (appointment) {
      target.appointmentAt = appointment.startIso;
      target.appointmentId = appointment.id;
    }
    target.threadNotes = [
      {
        id: `nt_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        text: `${catResult.category}: ${catResult.summary}${appointment ? ` | Video call: ${appointment.dateKey} ${appointment.timeLabel}` : ''}`,
        at: now,
        day: Math.max(1, parseInt(target.followupDay, 10) || 1),
        channel: 'online',
      },
      ...(Array.isArray(target.threadNotes) ? target.threadNotes : []),
    ].slice(0, 40);

    list[idx] = target;
    freshUser.leads = list;
    if (appointment) {
      freshUser.meetings = [appointment, ...(Array.isArray(freshUser.meetings) ? freshUser.meetings : [])].slice(0, 120);
    }
    const saved = await saveUser(freshUser);
    return { saved, lead: target };
  });

  if (savedResult.saved.oauth && savedResult.saved.oauth.refreshToken) {
    syncAllLeadsToGoogleSheet(savedResult.saved, req).catch(() => null);
  }

  return sendJson(res, 200, {
    ok: true,
    leadId,
    cloneId,
    category: catResult.category,
    bucket: catResult.bucket,
    summary: catResult.summary,
    nextTopic: catResult.nextTopic,
    followupScheduledAt: followupSlot.followupScheduledAt,
    followupLabel: followupSlot.label,
    appointment,
    lead: savedResult.lead,
    user: sanitizeUserForClient(savedResult.saved),
  });
}

async function handleUpdateLeadBucket(req, res, authUser, body) {
  const leadId = cleanStr(body.leadId || body.id, 120);
  const bucket = cleanStr(body.bucket, 30).toLowerCase();
  const leadCategory = cleanStr(body.leadCategory || '', 30);
  if (!leadId || !['leads', 'follow_up', 'ice'].includes(bucket)) {
    return sendJson(res, 400, { ok: false, error: 'Valid leadId and bucket are required' });
  }

  const result = await withUserLock(authUser.email, async () => {
    const freshUser = (await loadUser(authUser.email)) || authUser;
    const list = Array.isArray(freshUser.leads) ? freshUser.leads : [];
    const idx = list.findIndex((l) => l && l.id === leadId);
    if (idx === -1) return null;

    const target = { ...list[idx] };
    target.bucket = bucket;
    if (leadCategory) target.leadCategory = leadCategory;
    else if (bucket === 'ice') target.leadCategory = 'Ice';
    else if (bucket === 'follow_up' && (!target.leadCategory || target.leadCategory === 'New' || target.leadCategory === 'Ice')) {
      target.leadCategory = 'Warm';
    }
    target.updatedAt = Date.now();
    list[idx] = target;
    freshUser.leads = list;
    const saved = await saveUser(freshUser);
    return { saved, lead: target };
  });

  if (!result) {
    return sendJson(res, 404, { ok: false, error: 'Lead not found' });
  }
  return sendJson(res, 200, {
    ok: true,
    lead: result.lead,
    user: sanitizeUserForClient(result.saved),
  });
}

async function handleRemoveLead(req, res, authUser, body) {
  const leadId = cleanStr(body.leadId || body.id, 120);
  if (!leadId) {
    return sendJson(res, 400, { ok: false, error: 'Valid leadId is required' });
  }

  const result = await withUserLock(authUser.email, async () => {
    const freshUser = (await loadUser(authUser.email)) || authUser;
    const list = Array.isArray(freshUser.leads) ? freshUser.leads : [];
    const idx = list.findIndex((l) => l && l.id === leadId);
    if (idx === -1) return null;

    const removed = list[idx];
    freshUser.leads = list.filter((l) => l && l.id !== leadId);
    const saved = await saveUser(freshUser);
    return { saved, removed };
  });

  if (!result) {
    return sendJson(res, 404, { ok: false, error: 'Lead not found' });
  }
  return sendJson(res, 200, {
    ok: true,
    removedId: leadId,
    user: sanitizeUserForClient(result.saved),
  });
}

function handleDayReminders(res, user) {
  const todayKey = manilaDayKey(Date.now());
  const meetings = Array.isArray(user.meetings) ? user.meetings : [];
  const reminders = meetings
    .filter((m) => {
      if (!m || m.status === 'canceled') return false;
      const ms = Date.parse(m.startIso);
      if (!Number.isFinite(ms)) return false;
      return manilaDayKey(ms) === todayKey;
    })
    .sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso))
    .map((m) => ({
      id: m.id,
      leadId: m.leadId || '',
      clientName: stripSafe(m.clientName || m.topic || 'Client', 120),
      topic: stripSafe(m.topic || 'Video Call Appointment', 160),
      startIso: m.startIso,
      timeLabel: m.timeLabel || formatManilaTime(m.startIso),
      googleHtmlLink: m.googleHtmlLink || '',
      joinUrl: m.joinUrl || '',
      cloneId: m.cloneId || '',
    }));

  return sendJson(res, 200, {
    ok: true,
    todayKey,
    reminders,
  });
}

module.exports = async function pipelineHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(204).end();
  }

  try {
    const user = await requireUser(req);

    if (req.method === 'GET') {
      const op = cleanStr(getQueryParam(req, 'op') || 'day-reminders', 40).toLowerCase();
      if (op === 'day-reminders') {
        return handleDayReminders(res, user);
      }
      return sendJson(res, 400, { ok: false, error: 'Unsupported pipeline GET operation' });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action, 50).toLowerCase();

    if (action === 'research-and-prep') {
      return await handleResearchAndPrep(req, res, user, body);
    }
    if (action === 'outreach-concurrent') {
      return await handleOutreachConcurrent(req, res, user, body);
    }
    if (action === 'batch-container-action') {
      return await handleBatchContainerAction(req, res, user, body);
    }
    if (action === 'post-call-pipeline') {
      return await handlePostCallPipeline(req, res, user, body);
    }
    if (action === 'update-lead-bucket') {
      return await handleUpdateLeadBucket(req, res, user, body);
    }
    if (action === 'remove-lead') {
      return await handleRemoveLead(req, res, user, body);
    }
    if (action === 'move-to-appointments') {
      const leadId = cleanStr(body.leadId, 120);
      const lead = (user.leads || []).find((l) => l && l.id === leadId);
      if (!lead) return sendJson(res, 404, { ok: false, error: 'Lead not found' });
      lead.bucket = 'appointments';
      if (!lead.appointmentAt) {
        lead.appointmentAt = lead.followupLabel || 'Confirmed Appointment';
      }
      const saved = await saveUser(user);
      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(saved) });
    }

    if (action === 'decide-lead') {
      const leadId = cleanStr(body.leadId, 120);
      const decision = cleanStr(body.decision, 40).toLowerCase();
      const lead = (user.leads || []).find((l) => l && l.id === leadId);
      if (!lead) return sendJson(res, 404, { ok: false, error: 'Lead not found' });
      if (decision === 'cold') {
        lead.bucket = 'ice';
        lead.leadCategory = 'Cold';
      } else if (decision === 'warm') {
        lead.bucket = 'warm';
        lead.leadCategory = 'Warm';
      } else if (decision === 'hot') {
        lead.bucket = 'hot';
        lead.leadCategory = 'Hot';
      } else {
        return sendJson(res, 400, { ok: false, error: 'Invalid decision' });
      }
      const saved = await saveUser(user);
      return sendJson(res, 200, { ok: true, user: sanitizeUserForClient(saved) });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported pipeline action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'Pipeline request failed', 240),
    });
  }
};

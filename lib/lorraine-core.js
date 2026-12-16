const crypto = require('crypto');

const DB_USERS_KEY = 'lorraine:users:v1';
const USER_PREFIX = 'lorraine:u:v1:';
const SESSION_PREFIX = 'lorraine:sess:v1:';
const OAUTH_STATE_PREFIX = 'lorraine:oauth:v1:';

const SESSION_COOKIE = 'lorraine_sid';
const SESSION_TTL_SEC = 30 * 86400;
const OAUTH_STATE_TTL_SEC = 600;
const MANILA_OFFSET_MS = 8 * 3600 * 1000;

const SHEET_COLS = ['phone', 'name', 'age', 'business', 'email', 'status', 'followup_day', 'last_note', 'next_topic'];

const LORRAINE_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];

function getGeminiApiKeys() {
  const candidates = [
    process.env.GEMINI_KEY_AINE,
    process.env.GEMINI_KEY,
    process.env.GEMINI_API_KEY,
  ];
  const out = [];
  for (const raw of candidates) {
    const k = String(raw || '').trim();
    if (k && !out.includes(k)) out.push(k);
  }
  return out;
}

function getGeminiApiKey() {
  return getGeminiApiKeys()[0] || '';
}

const TIERS = {
  t1_basic: {
    id: 't1_basic',
    name: 'Basic',
    badge: 'Beta',
    crmCore: true,
    nativeDialer: true,
    autoCallOnRun: false,
    voip: false,
    voipMinLimit: 0,
    calAi: false,
    zoom: false,
    sharedHostLock: false,
    clonesMax: 0,
    dayOfReminderOnly: false,
    byoTelecom: false,
    smsLimit: 50,
    researchDailyLimit: 5,
  },
  t2_pro: {
    id: 't2_pro',
    name: 'Pro',
    badge: 'Admin Access',
    crmCore: true,
    nativeDialer: true,
    autoCallOnRun: true,
    voip: true,
    voipMinLimit: 80,
    calAi: true,
    zoom: false,
    sharedHostLock: false,
    clonesMax: 0,
    dayOfReminderOnly: false,
    byoTelecom: false,
    smsLimit: 500,
    researchDailyLimit: 20,
  },
  t3_enterprise: {
    id: 't3_enterprise',
    name: 'Enterprise',
    badge: 'Admin Access',
    crmCore: true,
    nativeDialer: true,
    autoCallOnRun: true,
    voip: true,
    voipMinLimit: 200,
    calAi: true,
    zoom: true,
    sharedHostLock: true,
    clonesMax: 0,
    dayOfReminderOnly: false,
    byoTelecom: false,
    smsLimit: 2000,
    researchDailyLimit: 50,
  },
  t4_millions: {
    id: 't4_millions',
    name: 'Millions',
    badge: '2x Clones',
    crmCore: true,
    nativeDialer: true,
    autoCallOnRun: true,
    voip: true,
    voipMinLimit: 600,
    calAi: true,
    zoom: true,
    sharedHostLock: true,
    clonesMax: 2,
    dayOfReminderOnly: true,
    byoTelecom: true,
    smsLimit: 10000,
    researchDailyLimit: 150,
  },
};

function normalizeTier(tier) {
  const key = String(tier || '').trim().toLowerCase();
  if (key === 't2_pro' || key === 'pro' || key === 't2') return 't2_pro';
  if (key === 't3_enterprise' || key === 'enterprise' || key === 't3') return 't3_enterprise';
  if (key === 't4_millions' || key === 'millions' || key === 't4') return 't4_millions';
  return 't1_basic';
}

function getTierEntitlements(user) {
  const override = String(process.env.LORRAINE_OVERRIDE_TIER || '').trim();
  const tierId = normalizeTier(override || (user && user.tier) || 't1_basic');
  return TIERS[tierId] || TIERS.t1_basic;
}

function hasTierFeature(user, featureKey) {
  const ent = getTierEntitlements(user);
  return Boolean(ent && ent[featureKey]);
}

const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/gmail.send',
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/drive.file',
  'https://www.googleapis.com/auth/calendar.events',
  'https://www.googleapis.com/auth/calendar.readonly',
].join(' ');

function getRedisConfig() {
  const url = String(process.env.KV_REST_API_URL || process.env.UPSTASH_REDIS_REST_URL || '')
    .trim()
    .replace(/\/+$/, '');
  const token = String(process.env.KV_REST_API_TOKEN || process.env.UPSTASH_REDIS_REST_TOKEN || '').trim();
  return { url, token, configured: Boolean(url && token) };
}

async function redis(cmd) {
  const { url, token, configured } = getRedisConfig();
  if (!configured) {
    const err = new Error('Cloud database is not configured');
    err.status = 503;
    throw err;
  }
  const resp = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(cmd),
  });
  let json = null;
  try {
    json = await resp.json();
  } catch {
    throw new Error('Invalid Redis response');
  }
  if (!resp.ok || !json || json.error) {
    throw new Error((json && json.error) || `Redis HTTP ${resp.status}`);
  }
  return json.result;
}

function cleanStr(v, max = 300) {
  return String(v == null ? '' : v)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function normEmail(v) {
  return cleanStr(v, 180).toLowerCase();
}

function hashPassword(password, saltHex) {
  const salt = saltHex || crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, stored) {
  if (!stored || typeof stored !== 'string' || !stored.includes(':')) return false;
  const [salt, origHash] = stored.split(':');
  if (!salt || !origHash) return false;
  const check = crypto.scryptSync(String(password), salt, 64).toString('hex');
  const a = Buffer.from(origHash, 'hex');
  const b = Buffer.from(check, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

function parseCookies(req) {
  const raw = String((req && req.headers && req.headers.cookie) || '');
  const out = {};
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) out[k] = decodeURIComponent(v);
  }
  return out;
}

function setSessionCookie(res, token, maxAgeSec = SESSION_TTL_SEC) {
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (secure) parts.push('Secure');
  const existing = res.getHeader('Set-Cookie');
  const next = parts.join('; ');
  if (Array.isArray(existing)) {
    res.setHeader('Set-Cookie', [...existing, next]);
  } else if (existing) {
    res.setHeader('Set-Cookie', [existing, next]);
  } else {
    res.setHeader('Set-Cookie', next);
  }
}

function clearSessionCookie(res) {
  setSessionCookie(res, '', 0);
}

async function createSession(email) {
  const sid = crypto.randomBytes(32).toString('base64url');
  const payload = JSON.stringify({ email: normEmail(email), createdAt: Date.now() });
  await redis(['SET', `${SESSION_PREFIX}${sid}`, payload, 'EX', String(SESSION_TTL_SEC)]);
  return sid;
}

async function destroySession(req) {
  const cookies = parseCookies(req);
  const sid = cookies[SESSION_COOKIE];
  if (sid) {
    await redis(['DEL', `${SESSION_PREFIX}${sid}`]).catch(() => null);
  }
}

async function getSessionEmail(req) {
  const cookies = parseCookies(req);
  let sid = cookies[SESSION_COOKIE] || '';
  if (!sid && req.headers && req.headers.authorization) {
    const m = /^Bearer\s+(\S+)$/i.exec(req.headers.authorization);
    if (m) sid = m[1];
  }
  if (!sid) return null;
  const raw = await redis(['GET', `${SESSION_PREFIX}${sid}`]);
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return parsed && parsed.email ? normEmail(parsed.email) : null;
  } catch {
    return null;
  }
}

function defaultUserRecord(email, name = '') {
  return {
    email: normEmail(email),
    name: cleanStr(name, 100) || normEmail(email).split('@')[0],
    passwordHash: '',
    tier: 't1_basic',
    createdAt: Date.now(),
    updatedAt: Date.now(),
    oauth: {
      connected: false,
      googleEmail: '',
      refreshToken: '',
      accessToken: '',
      expiryDate: 0,
      scope: '',
      updatedAt: 0,
    },
    sheet: {
      spreadsheetId: '',
      spreadsheetUrl: '',
      tabName: 'Leads',
      folderId: '',
      folderUrl: '',
    },
    integrations: {
      readyState: 'pending',
      updatedAt: 0,
      services: {},
    },
    campaign: {
      senderName: cleanStr(name, 100) || 'Lorraine Puertollano',
      agency: 'Pru Life UK',
      focus: 'Life Insurance, Health Coverage, College Fund Plan, Retirement Planning, Wealth Accumulation Plans',
      scheduleHourManila: 8,
      followupDays: 3,
      autoSendEnabled: true,
      autoFollowupEnabled: true,
      lastBatchDay: '',
      pitchDocs: [
        {
          id: 'doc_overview',
          title: '1-Page Protection Overview',
          body: 'Quick summary covering life, health, education, and retirement protection options tailored to business owners.',
        },
        {
          id: 'doc_zoom',
          title: '10-Min Zoom Review Agenda',
          body: '1. Current coverage check (3 min)\n2. Gap and income protection targets (4 min)\n3. Next-step proposal options (3 min)',
        },
      ],
    },
    lastLocation: '',
    byo: {
      semaphoreApiKey: '',
      twilioAccountSid: '',
      twilioAuthToken: '',
      twilioFromNumber: '',
      updatedAt: 0,
    },
    leads: [],
    meetings: [],
    pushSubscription: null,
  };
}

function filterValidLeads(leads) {
  if (!Array.isArray(leads)) return [];
  return leads.filter((lead) => {
    if (!lead || typeof lead !== 'object') return false;
    if (String(lead.phone || '').trim() || String(lead.email || '').trim() || lead.appendedAt) return true;
    // Keep manually contacted/active tracker leads even if phone was omitted
    return Boolean(lead.status && lead.status !== 'scraped');
  });
}

async function loadUser(email) {
  const key = `${USER_PREFIX}${normEmail(email)}`;
  const raw = await redis(['GET', key]);
  if (!raw) return null;
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (!parsed || typeof parsed !== 'object') return null;
    const base = defaultUserRecord(email, parsed.name);
    return {
      ...base,
      ...parsed,
      oauth: { ...base.oauth, ...(parsed.oauth || {}) },
      sheet: { ...base.sheet, ...(parsed.sheet || {}) },
      integrations: { ...base.integrations, ...(parsed.integrations || {}) },
      campaign: { ...base.campaign, ...(parsed.campaign || {}) },
      byo: { ...base.byo, ...(parsed.byo || {}) },
      leads: filterValidLeads(parsed.leads),
    };
  } catch {
    return null;
  }
}

async function saveUser(user) {
  const email = normEmail(user.email);
  if (!email) throw new Error('Missing user email');
  const next = {
    ...user,
    email,
    leads: filterValidLeads(user.leads),
    updatedAt: Date.now(),
  };
  await redis(['SET', `${USER_PREFIX}${email}`, JSON.stringify(next)]);
  await redis(['SADD', DB_USERS_KEY, email]);
  return next;
}

async function listAllUserEmails() {
  const list = await redis(['SMEMBERS', DB_USERS_KEY]);
  return Array.isArray(list) ? list.map(normEmail).filter(Boolean) : [];
}

async function withUserLock(email, fn) {
  const cleanEmail = normEmail(email);
  if (!cleanEmail) throw new Error('Missing user email for lock');
  const lockKey = `lorraine:lock:u:v1:${cleanEmail}`;
  const token = crypto.randomBytes(12).toString('hex');
  let acquired = false;

  for (let attempt = 0; attempt < 30; attempt += 1) {
    const res = await redis(['SET', lockKey, token, 'NX', 'EX', '12']);
    if (res === 'OK') {
      acquired = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 70));
  }

  if (!acquired) {
    const err = new Error('Workspace sync is busy; retry shortly.');
    err.status = 409;
    throw err;
  }

  try {
    return await fn();
  } finally {
    await redis([
      'EVAL',
      'if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end',
      '1',
      lockKey,
      token,
    ]).catch(() => redis(['DEL', lockKey]).catch(() => null));
  }
}

async function requireUser(req) {
  const email = await getSessionEmail(req);
  if (!email) {
    const err = new Error('Authentication required');
    err.status = 401;
    throw err;
  }
  const user = await loadUser(email);
  if (!user) {
    const err = new Error('Account not found');
    err.status = 401;
    throw err;
  }
  return user;
}

function sanitizeUserForClient(user) {
  if (!user) return null;
  const entitlements = getTierEntitlements(user);
  return {
    email: user.email,
    name: user.name,
    tier: entitlements.id,
    entitlements,
    oauth: {
      connected: Boolean(user.oauth && user.oauth.refreshToken),
      googleEmail: (user.oauth && user.oauth.googleEmail) || '',
      updatedAt: (user.oauth && user.oauth.updatedAt) || 0,
    },
    sheet: {
      spreadsheetId: (user.sheet && user.sheet.spreadsheetId) || '',
      spreadsheetUrl: (user.sheet && user.sheet.spreadsheetUrl) || '',
      tabName: (user.sheet && user.sheet.tabName) || 'Leads',
      folderId: (user.sheet && user.sheet.folderId) || '',
      folderUrl: (user.sheet && user.sheet.folderUrl) || '',
    },
    integrations: user.integrations || {
      readyState: 'pending',
      updatedAt: 0,
      services: {},
    },
    campaign: user.campaign || {},
    smsUsage: user.smsUsage || { totalSent: 0, monthKey: '', monthSent: 0, lastSentAt: 0 },
    byo: {
      hasSemaphoreKey: Boolean(user.byo && user.byo.semaphoreApiKey),
      hasTwilio: Boolean(
        user.byo &&
          user.byo.twilioAccountSid &&
          user.byo.twilioAuthToken &&
          user.byo.twilioFromNumber
      ),
      twilioFromNumber: (user.byo && user.byo.twilioFromNumber) || '',
    },
    lastLocation: user.lastLocation || '',
    leads: filterValidLeads(user.leads),
    meetings: Array.isArray(user.meetings) ? user.meetings : [],
  };
}

function getGoogleOAuthConfig(req) {
  const clientId = String(process.env.GOOGLE_CLIENT_ID || process.env.LORRAINE_GOOGLE_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.GOOGLE_CLIENT_SECRET || process.env.LORRAINE_GOOGLE_CLIENT_SECRET || '').trim();
  let origin = String(process.env.LORRAINE_BASE_URL || '').trim().replace(/\/+$/, '');
  if (!origin && req && req.headers) {
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'lorraine-24-7-run.vercel.app').split(',')[0].trim();
    origin = `${proto}://${host}`;
  }
  const redirectUri = String(process.env.GOOGLE_REDIRECT_URI || `${origin}/api/lorraine/oauth-callback`).trim();
  return {
    clientId,
    clientSecret,
    redirectUri,
    configured: Boolean(clientId && clientSecret),
  };
}

async function createOAuthState(email, returnTo = '/beta/') {
  const state = crypto.randomBytes(24).toString('base64url');
  await redis([
    'SET',
    `${OAUTH_STATE_PREFIX}${state}`,
    JSON.stringify({ email: normEmail(email), returnTo, at: Date.now() }),
    'EX',
    String(OAUTH_STATE_TTL_SEC),
  ]);
  return state;
}

async function consumeOAuthState(state) {
  const clean = cleanStr(state, 120);
  if (!clean) return null;
  const key = `${OAUTH_STATE_PREFIX}${clean}`;
  const raw = await redis(['GET', key]);
  if (!raw) return null;
  await redis(['DEL', key]).catch(() => null);
  try {
    return typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return null;
  }
}

async function getValidGoogleAccessToken(user, req) {
  if (!user || !user.oauth || !user.oauth.refreshToken) {
    const err = new Error('Google account is not connected via OAuth yet');
    err.status = 400;
    throw err;
  }
  const now = Date.now();
  if (user.oauth.accessToken && user.oauth.expiryDate && user.oauth.expiryDate > now + 60000) {
    return user.oauth.accessToken;
  }
  const { clientId, clientSecret, configured } = getGoogleOAuthConfig(req);
  if (!configured) {
    const err = new Error('GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET must be set in environment variables');
    err.status = 503;
    throw err;
  }
  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    refresh_token: user.oauth.refreshToken,
    grant_type: 'refresh_token',
  });
  const resp = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const err = new Error((data && (data.error_description || data.error)) || 'Failed to refresh Google token');
    err.status = 401;
    throw err;
  }
  user.oauth.accessToken = data.access_token;
  user.oauth.expiryDate = Date.now() + (Number(data.expires_in) || 3500) * 1000;
  user.oauth.updatedAt = Date.now();
  await saveUser(user);
  return user.oauth.accessToken;
}

function manilaNow(ts = Date.now()) {
  return new Date(ts + MANILA_OFFSET_MS);
}

function manilaDayKey(ts = Date.now()) {
  return manilaNow(ts).toISOString().slice(0, 10);
}

function manilaHour(ts = Date.now()) {
  return manilaNow(ts).getUTCHours();
}

function parseBody(req) {
  let b = req.body;
  if (typeof b === 'string') {
    try {
      b = JSON.parse(b);
    } catch {
      b = {};
    }
  }
  return b && typeof b === 'object' ? b : {};
}

function sendJson(res, status, payload) {
  res.setHeader('Cache-Control', 'no-store, no-cache, max-age=0, must-revalidate');
  return res.status(status).json(payload);
}

const FOREIGN_COUNTRY_RE = /\b(?:portugal|spain|france|germany|italy|uk|united\s+kingdom|england|usa|united\s+states|canada|australia|new\s+zealand|singapore|malaysia|indonesia|thailand|vietnam|japan|south\s+korea|korea|china|taiwan|hong\s+kong|india|uae|dubai|qatar|saudi|brazil|mexico|argentina|netherlands|belgium|switzerland|sweden|norway|denmark|ireland|poland|austria|greece|turkey)\b/i;

const PH_LOCATION_HINT_RE = /\b(?:philippines|metro\s+manila|ncr|manila|bgc|bonifacio\s+global\s+city|makati|ortigas|taguig|pasig|quezon\s+city|qc|mandaluyong|pasay|alabang|muntinlupa|paranaque|parañaque|marikina|san\s+juan|caloocan|las\s+pinas|las\s+piñas|valenzuela|malabon|navotas|rockwell|eastwood|cebu|davao|iloilo|baguio|clark|subic|boracay|cavite|laguna|batangas|rizal|bulacan|pampanga)\b/i;

/**
 * Expands ambiguous Philippine shorthand locations (like "BGC") into
 * unambiguous Metro Manila / Philippines queries unless a foreign country is named.
 */
function normalizeTargetLocation(rawLocation) {
  const loc = cleanStr(rawLocation, 140);
  if (!loc) return '';
  if (FOREIGN_COUNTRY_RE.test(loc)) return loc;

  if (/^bgc(?:\s*,?\s*(?:taguig|metro\s+manila|philippines))?$/i.test(loc)) {
    return 'Bonifacio Global City (BGC), Taguig, Metro Manila, Philippines';
  }
  if (/\bbgc\b/i.test(loc) && !/bonifacio\s+global\s+city/i.test(loc)) {
    const expanded = loc.replace(/\bbgc\b/i, 'Bonifacio Global City (BGC), Taguig');
    return /philippines/i.test(expanded) ? expanded : `${expanded}, Metro Manila, Philippines`;
  }
  if (/^makati\s+cbd$/i.test(loc)) {
    return 'Makati CBD, Metro Manila, Philippines';
  }
  if (/^ortigas(?:\s+center)?$/i.test(loc)) {
    return 'Ortigas Center, Pasig, Metro Manila, Philippines';
  }
  if (/^(?:qc|quezon\s*city)$/i.test(loc)) {
    return 'Quezon City, Metro Manila, Philippines';
  }
  if (/^(?:alabang|filinvest)$/i.test(loc)) {
    return 'Alabang, Muntinlupa, Metro Manila, Philippines';
  }
  if (
    /^(?:makati|taguig|pasig|mandaluyong|pasay|manila|paranaque|parañaque|marikina|san\s*juan|muntinlupa|eastwood|rockwell)$/i.test(
      loc
    )
  ) {
    return `${loc}, Metro Manila, Philippines`;
  }
  if (
    /^(?:cebu|cebu\s+city|davao|davao\s+city|iloilo|baguio|clark|subic|boracay|batangas|laguna|cavite|bulacan|pampanga)$/i.test(
      loc
    )
  ) {
    return `${loc}, Philippines`;
  }
  if (PH_LOCATION_HINT_RE.test(loc) && !/philippines/i.test(loc)) {
    return `${loc}, Philippines`;
  }
  return loc;
}

function isPhilippinesLocation(location) {
  const loc = cleanStr(location, 140);
  if (!loc || FOREIGN_COUNTRY_RE.test(loc)) return false;
  return PH_LOCATION_HINT_RE.test(loc);
}

function isPhoneValidForLocation(phone, location) {
  const raw = cleanStr(phone, 40);
  if (!raw) return true;
  if (!isPhilippinesLocation(location)) return true;

  const trimmed = raw.trim();
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7) return false;

  if (trimmed.startsWith('+')) {
    return /^\+63\d{8,11}$/.test(`+${digits}`);
  }
  if (/^63\d{8,11}$/.test(digits)) return true;
  if (/^09\d{9}$/.test(digits)) return true;
  if (/^0[2-8]\d{7,9}$/.test(digits)) return true;
  if (/^9\d{9}$/.test(digits)) return true;
  if (/^[78]\d{7}$/.test(digits)) return true;
  if (/^2[78]\d{7}$/.test(digits)) return true;
  return false;
}

module.exports = {
  SHEET_COLS,
  LORRAINE_GEMINI_MODELS,
  getGeminiApiKeys,
  getGeminiApiKey,
  TIERS,
  normalizeTier,
  getTierEntitlements,
  hasTierFeature,
  GOOGLE_OAUTH_SCOPES,
  cleanStr,
  normEmail,
  hashPassword,
  verifyPassword,
  setSessionCookie,
  clearSessionCookie,
  createSession,
  destroySession,
  defaultUserRecord,
  loadUser,
  saveUser,
  withUserLock,
  listAllUserEmails,
  requireUser,
  sanitizeUserForClient,
  getGoogleOAuthConfig,
  createOAuthState,
  consumeOAuthState,
  getValidGoogleAccessToken,
  manilaNow,
  manilaDayKey,
  manilaHour,
  parseBody,
  sendJson,
  normalizeTargetLocation,
  isPhilippinesLocation,
  isPhoneValidForLocation,
  getRedisConfig,
  redis,
};

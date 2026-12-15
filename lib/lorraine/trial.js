const crypto = require('crypto');
const {
  getRedisConfig,
  redis,
  parseBody,
  sendJson,
  cleanStr,
} = require('../lorraine-core');

const TRIAL_COOKIE = 'lorraine_trial_sid';
const ADMIN_COOKIE = 'lorraine_admin_sid';
const TRIAL_CODE_PREFIX = 'lorraine:trial:code:v1:';
const TRIAL_CODE_INDEX_KEY = 'lorraine:trial:codes:index:v1';
const TRIAL_SESS_PREFIX = 'lorraine:trial:sess:v1:';
const ADMIN_SESS_PREFIX = 'lorraine:admin:sess:v1:';
const EARLY_ACCESS_REQ_KEY = 'lorraine:early-access:requests:v1';

const DEFAULT_TRIAL_HOURS = 168; // 7 days
const ADMIN_SESS_TTL_SEC = 4 * 3600; // 4 hours
const RETENTION_EXTRA_SEC = 30 * 86400;
const EXPIRED_MSG = 'Your access code has expired. Request a new code via Early Access.';

function getAdminPassword() {
  return String(process.env.LORRAINE_ADMIN_PASSWORD || '').trim() || 'im.billionair3';
}

function verifyAdminPassword(password) {
  const pw = String(password == null ? '' : password);
  return Boolean(pw) && safeEqual(pw, getAdminPassword());
}

function hashCode(code) {
  return crypto.createHash('sha256').update(String(code).trim().toUpperCase()).digest('hex').slice(0, 24);
}

function safeEqual(a, b) {
  const bufA = Buffer.from(String(a));
  const bufB = Buffer.from(String(b));
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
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

function setCookie(res, name, value, maxAgeSec) {
  const secure = process.env.NODE_ENV === 'production' || Boolean(process.env.VERCEL);
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.max(0, Math.floor(maxAgeSec))}`,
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

function getClientIp(req) {
  const fwd = req && req.headers && (req.headers['x-forwarded-for'] || req.headers['x-real-ip']);
  if (fwd) return String(fwd).split(',')[0].trim().slice(0, 64);
  return String((req && req.socket && req.socket.remoteAddress) || 'unknown').slice(0, 64);
}

async function sendTelegramNotification(text) {
  const token = String(process.env.TELEGRAM_BOT_TOKEN || '').trim();
  const chatId = String(process.env.TELEGRAM_CHAT_ID || '').trim();
  if (!token || !chatId) return false;
  try {
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: chatId,
        text: String(text || '').slice(0, 4000),
      }),
    });
    return resp.ok;
  } catch {
    return false;
  }
}

async function createPersonalInviteCode(label, ttlHours) {
  const safeHours = Number.isFinite(ttlHours) && ttlHours >= 1 && ttlHours <= 720
    ? Math.floor(ttlHours)
    : DEFAULT_TRIAL_HOURS;
  const code = generateSingleUserCode();
  const hash = hashCode(code);
  const now = Date.now();
  const expiresAt = now + safeHours * 3600 * 1000;
  const redisTtlSec = safeHours * 3600 + RETENTION_EXTRA_SEC;

  const record = {
    code,
    hash,
    label: cleanStr(label || 'Early Access User', 120),
    ttlHours: safeHours,
    createdAt: now,
    expiresAt,
    usedBySid: null,
    usedAt: null,
  };

  await redis([
    'SET',
    `${TRIAL_CODE_PREFIX}${hash}`,
    JSON.stringify(record),
    'EX',
    String(redisTtlSec),
  ]);
  await redis(['LPUSH', TRIAL_CODE_INDEX_KEY, JSON.stringify({ hash, createdAt: now })]);
  await redis(['LTRIM', TRIAL_CODE_INDEX_KEY, '0', '99']);

  return record;
}

function generateSingleUserCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(8);
  let raw = '';
  for (let i = 0; i < 8; i += 1) {
    raw += chars[bytes[i] % chars.length];
  }
  return `LOR-${raw.slice(0, 4)}-${raw.slice(4, 8)}`;
}

async function checkActiveTrialSession(req) {
  const cookies = parseCookies(req);
  const sid = cookies[TRIAL_COOKIE] || '';
  if (!sid) return { valid: false, expired: false, expiresAt: 0, remainingMs: 0 };

  const raw = await redis(['GET', `${TRIAL_SESS_PREFIX}${sid}`]);
  if (!raw) return { valid: false, expired: false, expiresAt: 0, remainingMs: 0 };

  let sess = null;
  try {
    sess = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    return { valid: false, expired: false, expiresAt: 0, remainingMs: 0 };
  }

  const expiresAt = Number(sess && sess.expiresAt) || 0;
  const now = Date.now();
  if (!expiresAt || now >= expiresAt) {
    return { valid: false, expired: true, expiresAt, remainingMs: 0 };
  }

  return {
    valid: true,
    expired: false,
    expiresAt,
    remainingMs: expiresAt - now,
  };
}

async function requireAdminSession(req) {
  const cookies = parseCookies(req);
  const sid = cookies[ADMIN_COOKIE] || '';
  if (!sid) return false;
  const raw = await redis(['GET', `${ADMIN_SESS_PREFIX}${sid}`]);
  return Boolean(raw);
}

async function issueAdminSession(req, res) {
  const sid = crypto.randomBytes(24).toString('base64url');
  await redis([
    'SET',
    `${ADMIN_SESS_PREFIX}${sid}`,
    JSON.stringify({ createdAt: Date.now(), ip: getClientIp(req) }),
    'EX',
    String(ADMIN_SESS_TTL_SEC),
  ]);
  setCookie(res, ADMIN_COOKIE, sid, ADMIN_SESS_TTL_SEC);
  return sid;
}

async function issueAdminTrialSession(res) {
  const now = Date.now();
  const ttlSec = DEFAULT_TRIAL_HOURS * 3600;
  const expiresAt = now + ttlSec * 1000;
  const sid = crypto.randomBytes(28).toString('base64url');

  await redis([
    'SET',
    `${TRIAL_SESS_PREFIX}${sid}`,
    JSON.stringify({ startedAt: now, expiresAt, label: 'Admin Access' }),
    'EX',
    String(ttlSec),
  ]);

  setCookie(res, TRIAL_COOKIE, sid, ttlSec);

  return {
    expiresAt,
    remainingMs: ttlSec * 1000,
  };
}

async function trialHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(204).end();
  }

  const dbCfg = getRedisConfig();
  if (!dbCfg.configured) {
    return sendJson(res, 503, { ok: false, error: 'Cloud storage not configured.' });
  }

  try {
    if (req.method === 'GET') {
      const status = await checkActiveTrialSession(req);
      const isAdmin = await requireAdminSession(req);
      const earlyAccessJoined = Number(await redis(['LLEN', EARLY_ACCESS_REQ_KEY]).catch(() => 0)) || 0;
      return sendJson(res, 200, {
        ok: true,
        isAdmin,
        earlyAccessJoined,
        ...status,
      });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action || 'redeem', 40).toLowerCase();

    if (action === 'early-access') {
      const education = cleanStr(body.education, 300);
      const contact = cleanStr(body.contact, 160);
      if (!education) {
        return sendJson(res, 400, { ok: false, error: 'Enter your educational background besides sales.' });
      }
      if (!contact) {
        return sendJson(res, 400, { ok: false, error: 'Enter your email so we can send your code.' });
      }

      const entry = {
        id: crypto.randomBytes(6).toString('hex'),
        education,
        contact,
        ip: getClientIp(req),
        createdAt: Date.now(),
      };

      const record = await createPersonalInviteCode(contact, DEFAULT_TRIAL_HOURS);

      await redis(['LPUSH', EARLY_ACCESS_REQ_KEY, JSON.stringify({ ...entry, code: record.code })]);
      await redis(['LTRIM', EARLY_ACCESS_REQ_KEY, '0', '99']);

      const msg = [
        'Lorraine Beta — Early Access Request',
        `Contact: ${contact}`,
        `Educational Background: ${education}`,
        `Invite Code: ${record.code}`,
        `Time: ${new Date(entry.createdAt).toISOString()}`,
      ].join('\n');

      await sendTelegramNotification(msg);

      return sendJson(res, 200, {
        ok: true,
        code: record.code,
        message: 'Your personal invite code is ready. Copy it and click Back to unlock.',
      });
    }

    if (action === 'admin-login') {
      const password = String(body.password == null ? '' : body.password);
      if (!verifyAdminPassword(password)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid admin password.' });
      }

      await issueAdminSession(req, res);

      const ua = cleanStr((req && req.headers && req.headers['user-agent']) || 'unknown', 160);
      const alertMsg = [
        'ALERT: Lorraine ADMIN Accessed',
        `IP: ${getClientIp(req)}`,
        `UA: ${ua}`,
        `Time: ${new Date().toISOString()}`,
      ].join('\n');
      await sendTelegramNotification(alertMsg);

      if (body.enterWorkspace) {
        const trial = await issueAdminTrialSession(res);
        return sendJson(res, 200, {
          ok: true,
          isAdmin: true,
          valid: true,
          expired: false,
          expiresAt: trial.expiresAt,
          remainingMs: trial.remainingMs,
        });
      }

      return sendJson(res, 200, { ok: true, isAdmin: true });
    }

    if (action === 'admin-enter') {
      const isAdmin = await requireAdminSession(req);
      if (!isAdmin) {
        return sendJson(res, 401, { ok: false, error: 'Admin session required.' });
      }

      const trial = await issueAdminTrialSession(res);

      return sendJson(res, 200, {
        ok: true,
        valid: true,
        expired: false,
        expiresAt: trial.expiresAt,
        remainingMs: trial.remainingMs,
      });
    }

    if (action === 'admin-list') {
      const isAdmin = await requireAdminSession(req);
      if (!isAdmin) {
        return sendJson(res, 401, { ok: false, error: 'Admin session required.' });
      }

      const rawCodes = (await redis(['LRANGE', TRIAL_CODE_INDEX_KEY, '0', '49'])) || [];
      const codes = [];
      for (const item of rawCodes) {
        try {
          const meta = typeof item === 'string' ? JSON.parse(item) : item;
          if (!meta || !meta.hash) continue;
          const liveRaw = await redis(['GET', `${TRIAL_CODE_PREFIX}${meta.hash}`]);
          const live = liveRaw ? (typeof liveRaw === 'string' ? JSON.parse(liveRaw) : liveRaw) : null;
          if (live) codes.push(live);
        } catch {
          // ignore malformed entry
        }
      }

      const rawReqs = (await redis(['LRANGE', EARLY_ACCESS_REQ_KEY, '0', '29'])) || [];
      const requests = rawReqs
        .map((r) => {
          try {
            return typeof r === 'string' ? JSON.parse(r) : r;
          } catch {
            return null;
          }
        })
        .filter(Boolean);

      return sendJson(res, 200, { ok: true, codes, requests });
    }

    if (action === 'admin-generate-code') {
      const isAdmin = await requireAdminSession(req);
      if (!isAdmin) {
        return sendJson(res, 401, { ok: false, error: 'Admin session required.' });
      }

      const label = cleanStr(body.label || 'Early Access User', 120);
      const ttlHoursRaw = Number(body.ttlHours);
      const record = await createPersonalInviteCode(label, ttlHoursRaw);

      return sendJson(res, 200, { ok: true, record });
    }

    if (action === 'admin-revoke-code') {
      const isAdmin = await requireAdminSession(req);
      if (!isAdmin) {
        return sendJson(res, 401, { ok: false, error: 'Admin session required.' });
      }
      const hash = cleanStr(body.hash, 40);
      if (!hash) {
        return sendJson(res, 400, { ok: false, error: 'Missing code hash.' });
      }
      await redis(['DEL', `${TRIAL_CODE_PREFIX}${hash}`]);
      return sendJson(res, 200, { ok: true });
    }

    // Default: redeem single-user expiring code
    const passcode = cleanStr(body.passcode, 120).toUpperCase();
    if (!passcode) {
      return sendJson(res, 400, { ok: false, error: 'Enter your access code.' });
    }

    const hash = hashCode(passcode);
    const key = `${TRIAL_CODE_PREFIX}${hash}`;
    const raw = await redis(['GET', key]);
    if (!raw) {
      return sendJson(res, 401, { ok: false, error: 'Invalid or expired access code.' });
    }

    let record = null;
    try {
      record = typeof raw === 'string' ? JSON.parse(raw) : raw;
    } catch {
      return sendJson(res, 401, { ok: false, error: 'Invalid access code.' });
    }

    const now = Date.now();
    const expiresAt = Number(record && record.expiresAt) || 0;
    if (!expiresAt || now >= expiresAt) {
      return sendJson(res, 403, {
        ok: false,
        expired: true,
        expiresAt,
        error: EXPIRED_MSG,
      });
    }

    const cookies = parseCookies(req);
    const existingSid = cookies[TRIAL_COOKIE] || '';
    if (record.usedBySid && record.usedBySid !== existingSid) {
      return sendJson(res, 403, {
        ok: false,
        error: 'This code has already been claimed by another user.',
      });
    }

    const remainingMs = Math.max(0, expiresAt - now);
    const remainingSec = Math.max(60, Math.ceil(remainingMs / 1000));
    const sid = record.usedBySid || crypto.randomBytes(28).toString('base64url');

    if (!record.usedBySid) {
      record.usedBySid = sid;
      record.usedAt = now;
      await redis([
        'SET',
        key,
        JSON.stringify(record),
        'EX',
        String(remainingSec + RETENTION_EXTRA_SEC),
      ]);
    }

    await redis([
      'SET',
      `${TRIAL_SESS_PREFIX}${sid}`,
      JSON.stringify({ startedAt: record.usedAt || now, expiresAt, label: record.label || '' }),
      'EX',
      String(remainingSec),
    ]);

    setCookie(res, TRIAL_COOKIE, sid, remainingSec);

    return sendJson(res, 200, {
      ok: true,
      valid: true,
      expired: false,
      expiresAt,
      remainingMs,
    });
  } catch (err) {
    return sendJson(res, Number(err && err.status) || 500, {
      ok: false,
      error: cleanStr((err && err.message) || 'Trial verification failed.', 200),
    });
  }
}

trialHandler.requireAdminSession = requireAdminSession;
trialHandler.verifyAdminPassword = verifyAdminPassword;
trialHandler.issueAdminSession = issueAdminSession;

module.exports = trialHandler;

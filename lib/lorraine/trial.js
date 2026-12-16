const crypto = require('crypto');
const {
  getRedisConfig,
  redis,
  parseBody,
  sendJson,
  cleanStr,
  normEmail,
  defaultUserRecord,
  loadUser,
  saveUser,
  createSession,
  setSessionCookie,
  requireUser,
  listAllUserEmails,
} = require('../lorraine-core');
const { isOwnerUser } = require('./gemini-guard');

const TRIAL_COOKIE = 'lorraine_trial_sid';
const ADMIN_COOKIE = 'lorraine_admin_sid';
const TRIAL_CODE_PREFIX = 'lorraine:trial:code:v1:';
const TRIAL_CODE_INDEX_KEY = 'lorraine:trial:codes:index:v1';
const TRIAL_SESS_PREFIX = 'lorraine:trial:sess:v1:';
const ADMIN_SESS_PREFIX = 'lorraine:admin:sess:v1:';
const EARLY_ACCESS_REQ_KEY = 'lorraine:early-access:requests:v1';
const EARLY_ACCESS_STATUS_PREFIX = 'lorraine:early-access:status:v1:';

const DEFAULT_TRIAL_HOURS = 168; // 7 days
const ADMIN_SESS_TTL_SEC = 4 * 3600; // 4 hours
const RETENTION_EXTRA_SEC = 30 * 86400;
const EXPIRED_MSG = 'Your access code has expired. Request a new code via Early Access.';
const ADMIN_WORKSPACE_EMAIL = 'admin@lorraine.local';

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

function cleanEnvSecret(raw) {
  const val = String(raw || '').trim().replace(/^["']|["']$/g, '').trim();
  if (!val || val === '[SENSITIVE]') return '';
  return val;
}

function signEarlyDecision(id, decision) {
  const secret = cleanEnvSecret(process.env.TELEGRAM_BOT_TOKEN) || 'lorraine-fallback';
  return crypto
    .createHmac('sha256', secret)
    .update(`early:${id}:${decision}`)
    .digest('hex')
    .slice(0, 24);
}

function verifyEarlyDecision(id, decision, sig) {
  const expected = signEarlyDecision(id, decision);
  const a = Buffer.from(String(expected));
  const b = Buffer.from(String(sig || ''));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

async function sendTelegramNotification(text, replyMarkup) {
  const token = cleanEnvSecret(process.env.TELEGRAM_BOT_TOKEN);
  const chatId = cleanEnvSecret(process.env.TELEGRAM_CHAT_ID);
  if (!token || !chatId) {
    console.error('[lorraine/trial] Missing or placeholder TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID');
    return { ok: false, error: 'Telegram bot credentials are not configured.' };
  }
  try {
    const payload = {
      chat_id: chatId,
      text: String(text || '').slice(0, 4000),
    };
    if (replyMarkup) payload.reply_markup = replyMarkup;
    const resp = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || !data.ok) {
      const desc = (data && data.description) || `HTTP ${resp.status}`;
      console.error('[lorraine/trial] Telegram sendMessage failed:', desc);
      return { ok: false, error: desc };
    }
    return { ok: true };
  } catch (err) {
    const msg = (err && err.message) || 'Telegram request failed';
    console.error('[lorraine/trial] Telegram sendMessage error:', msg);
    return { ok: false, error: msg };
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
  if (sid) {
    const raw = await redis(['GET', `${ADMIN_SESS_PREFIX}${sid}`]);
    if (raw) return true;
  }
  const user = await requireUser(req).catch(() => null);
  return isOwnerUser(user);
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

function getAdminWorkspaceEmail() {
  const direct = normEmail(process.env.LORRAINE_ADMIN_EMAIL);
  if (direct) return direct;
  const owners = String(process.env.LORRAINE_OWNER_EMAILS || '')
    .split(',')
    .map((s) => normEmail(s))
    .filter(Boolean);
  return owners[0] || ADMIN_WORKSPACE_EMAIL;
}

async function ensureAdminWorkspaceSession(req, res) {
  const existing = await requireUser(req).catch(() => null);
  if (existing) return existing;

  const email = getAdminWorkspaceEmail();
  let user = await loadUser(email);
  if (!user) {
    user = defaultUserRecord(email, email === ADMIN_WORKSPACE_EMAIL ? 'Admin' : '');
    user.tier = 't4_millions';
    if (email === ADMIN_WORKSPACE_EMAIL) {
      user.isAdminAccount = true;
    }
    user = await saveUser(user);
  }
  const sid = await createSession(user.email);
  setSessionCookie(res, sid);
  return user;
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
      const q = (req && req.query) || {};
      const rawAction = Array.isArray(q.action) ? q.action[q.action.length - 1] : q.action;
      const qAction = cleanStr(rawAction, 40).toLowerCase();
      const isTgDecide = cleanStr(q.tgDecide, 8) === '1' || qAction === 'tg-decide';

      if (isTgDecide) {
        const id = cleanStr(q.id, 32);
        const decision = cleanStr(q.decision, 16).toLowerCase();
        const sig = cleanStr(q.sig, 64);
        if (!id || (decision !== 'approve' && decision !== 'decline') || !verifyEarlyDecision(id, decision, sig)) {
          res.status(403).setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send('<!doctype html><html><body style="font-family:sans-serif;padding:32px;"><h2>Invalid or expired approval link.</h2></body></html>');
        }

        const rawReq = await redis(['GET', `${EARLY_ACCESS_STATUS_PREFIX}${id}`]);
        if (!rawReq) {
          res.status(404).setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send('<!doctype html><html><body style="font-family:sans-serif;padding:32px;"><h2>Request not found or expired.</h2></body></html>');
        }
        const rec = typeof rawReq === 'string' ? JSON.parse(rawReq) : rawReq;

        if (decision === 'approve') {
          let code = rec.code;
          if (!code) {
            const issued = await createPersonalInviteCode(rec.contact, DEFAULT_TRIAL_HOURS);
            code = issued.code;
          }
          await redis([
            'SET',
            `${EARLY_ACCESS_STATUS_PREFIX}${id}`,
            JSON.stringify({ ...rec, status: 'approved', code, decidedAt: Date.now() }),
            'EX',
            '86400',
          ]);
          res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
          return res.send(`<!doctype html><html><body style="font-family:sans-serif;padding:32px;max-width:480px;margin:auto;"><h2>Approved</h2><p>Personal invite code <strong>${code}</strong> has been released to <strong>${rec.contact}</strong>.</p></body></html>`);
        }

        await redis([
          'SET',
          `${EARLY_ACCESS_STATUS_PREFIX}${id}`,
          JSON.stringify({ ...rec, status: 'declined', code: null, decidedAt: Date.now() }),
          'EX',
          '86400',
        ]);
        res.status(200).setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.send(`<!doctype html><html><body style="font-family:sans-serif;padding:32px;max-width:480px;margin:auto;"><h2>Declined</h2><p>No invite code was issued for <strong>${rec.contact}</strong>.</p></body></html>`);
      }

      if (q.earlyRequestId) {
        const id = cleanStr(q.earlyRequestId, 32);
        const rawReq = id ? await redis(['GET', `${EARLY_ACCESS_STATUS_PREFIX}${id}`]) : null;
        if (!rawReq) {
          return sendJson(res, 200, { ok: true, status: 'pending', code: null });
        }
        const rec = typeof rawReq === 'string' ? JSON.parse(rawReq) : rawReq;
        return sendJson(res, 200, {
          ok: true,
          status: rec.status || 'pending',
          code: rec.status === 'approved' ? (rec.code || null) : null,
        });
      }

async function countApprovedEarlyAccess() {
  const rawReqs = (await redis(['LRANGE', EARLY_ACCESS_REQ_KEY, '0', '99']).catch(() => [])) || [];
  const approvedEmails = new Set();
  const pendingIds = [];

  for (const item of rawReqs) {
    try {
      const r = typeof item === 'string' ? JSON.parse(item) : item;
      if (!r || !r.contact) continue;
      if (r.status === 'approved') {
        const email = normEmail(r.contact) || cleanStr(r.contact, 160).toLowerCase();
        if (email) approvedEmails.add(email);
      } else if (r.id) {
        pendingIds.push(r.id);
      }
    } catch {
      // ignore malformed entry
    }
  }

  if (pendingIds.length > 0) {
    const statuses = await Promise.all(
      pendingIds.map((id) => redis(['GET', `${EARLY_ACCESS_STATUS_PREFIX}${id}`]).catch(() => null))
    );
    for (const raw of statuses) {
      if (!raw) continue;
      try {
        const rec = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (rec && rec.status === 'approved' && rec.contact) {
          const email = normEmail(rec.contact) || cleanStr(rec.contact, 160).toLowerCase();
          if (email) approvedEmails.add(email);
        }
      } catch {
        // ignore malformed entry
      }
    }
  }

  return approvedEmails.size;
}

      let status = await checkActiveTrialSession(req);
      const sessionUser = await requireUser(req).catch(() => null);
      const ownerUser = isOwnerUser(sessionUser);
      if (!status.valid && ownerUser) {
        const adminTrial = await issueAdminTrialSession(res);
        status = {
          valid: true,
          expired: false,
          expiresAt: adminTrial.expiresAt,
          remainingMs: adminTrial.remainingMs,
        };
      }
      const isAdmin = Boolean(ownerUser || (await requireAdminSession(req)));
      const [earlyAccessJoined, earlyAccessApproved] = await Promise.all([
        redis(['LLEN', EARLY_ACCESS_REQ_KEY]).then((n) => Number(n) || 0).catch(() => 0),
        countApprovedEarlyAccess().catch(() => 0),
      ]);
      return sendJson(res, 200, {
        ok: true,
        isAdmin,
        earlyAccessJoined,
        earlyAccessApproved,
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
      const years = cleanStr(body.years, 10);
      const nickname = cleanStr(body.nickname, 80);
      const contact = cleanStr(body.contact, 160);
      const phone = cleanStr(body.phone, 40);
      if (!education) {
        return sendJson(res, 400, { ok: false, error: 'Enter your educational background besides sales.' });
      }
      if (!contact) {
        return sendJson(res, 400, { ok: false, error: 'Enter your email so we can send your code.' });
      }

      const entry = {
        id: crypto.randomBytes(6).toString('hex'),
        education,
        years,
        nickname,
        contact,
        phone,
        ip: getClientIp(req),
        createdAt: Date.now(),
      };

      await redis([
        'SET',
        `${EARLY_ACCESS_STATUS_PREFIX}${entry.id}`,
        JSON.stringify({ ...entry, status: 'pending', code: null }),
        'EX',
        '86400',
      ]);
      await redis(['LPUSH', EARLY_ACCESS_REQ_KEY, JSON.stringify({ ...entry, status: 'pending' })]);
      await redis(['LTRIM', EARLY_ACCESS_REQ_KEY, '0', '99']);

      const host = cleanStr((req && req.headers && (req.headers['x-forwarded-host'] || req.headers.host)) || 'lorraine-24-7-run.vercel.app', 120);
      const approveUrl = `https://${host}/api/lorraine/trial?tgDecide=1&id=${entry.id}&decision=approve&sig=${signEarlyDecision(entry.id, 'approve')}`;
      const declineUrl = `https://${host}/api/lorraine/trial?tgDecide=1&id=${entry.id}&decision=decline&sig=${signEarlyDecision(entry.id, 'decline')}`;

      const msg = [
        'Lorraine Beta — Early Access Request',
        ...(nickname ? [`Nickname: ${nickname}`] : []),
        `Contact: ${contact}`,
        ...(phone ? [`Phone/Viber: ${phone}`] : []),
        `Educational Background: ${education}${years ? ` (${years} yrs)` : ''}`,
        `Time: ${new Date(entry.createdAt).toISOString()}`,
        'Tap Approve below to release their personal invite code.',
      ].join('\n');

      const tg = await sendTelegramNotification(msg, {
        inline_keyboard: [[
          { text: 'Approve & Send Code', url: approveUrl },
          { text: 'Decline', url: declineUrl },
        ]],
      });

      if (!tg.ok) {
        return sendJson(res, 502, {
          ok: false,
          error: 'Could not notify admin on Telegram. Please check TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_ID in Vercel.',
        });
      }

      return sendJson(res, 200, {
        ok: true,
        requestId: entry.id,
        status: 'pending',
        message: 'Request sent. Waiting for approval...',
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
        await ensureAdminWorkspaceSession(req, res);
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
      await ensureAdminWorkspaceSession(req, res);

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

    if (action === 'admin-registered') {
      const isAdmin = await requireAdminSession(req);
      if (!isAdmin) {
        return sendJson(res, 401, { ok: false, error: 'Admin session required.' });
      }

      const byEmail = new Map();

      const rawReqs = (await redis(['LRANGE', EARLY_ACCESS_REQ_KEY, '0', '99'])) || [];
      for (const item of rawReqs) {
        try {
          const r = typeof item === 'string' ? JSON.parse(item) : item;
          if (!r || !r.contact || r.status !== 'approved') continue;
          const email = normEmail(r.contact) || cleanStr(r.contact, 160).toLowerCase();
          if (!email) continue;
          const nick = cleanStr(r.nickname, 80);
          const createdAt = Number(r.createdAt) || 0;
          const prev = byEmail.get(email);
          if (!prev) {
            byEmail.set(email, { email, nickname: nick, createdAt, source: 'early-access' });
          } else {
            if (!prev.nickname && nick) prev.nickname = nick;
            if (createdAt > prev.createdAt) prev.createdAt = createdAt;
          }
        } catch {
          // ignore malformed entry
        }
      }

      const accountEmails = await listAllUserEmails().catch(() => []);
      for (const acctEmail of accountEmails) {
        if (normEmail(acctEmail) === ADMIN_WORKSPACE_EMAIL) continue;
        const user = await loadUser(acctEmail).catch(() => null);
        if (!user || !user.email) continue;
        const email = normEmail(user.email);
        const nick = cleanStr(user.name, 80);
        const createdAt = Number(user.createdAt) || 0;
        const prev = byEmail.get(email);
        if (!prev) {
          byEmail.set(email, { email, nickname: nick, createdAt, source: 'account' });
        } else {
          if (!prev.nickname && nick) prev.nickname = nick;
          if (createdAt > prev.createdAt) prev.createdAt = createdAt;
        }
      }

      const registered = Array.from(byEmail.values())
        .map((entry) => ({
          email: entry.email,
          nickname: entry.nickname || (entry.email.includes('@') ? entry.email.split('@')[0] : entry.email),
          createdAt: entry.createdAt,
          source: entry.source,
        }))
        .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      return sendJson(res, 200, { ok: true, registered });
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
trialHandler.issueAdminTrialSession = issueAdminTrialSession;
trialHandler.checkActiveTrialSession = checkActiveTrialSession;

module.exports = trialHandler;

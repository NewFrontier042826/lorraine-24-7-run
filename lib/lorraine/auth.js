const {
  GOOGLE_OAUTH_SCOPES,
  loadUser,
  saveUser,
  normalizeTier,
  defaultUserRecord,
  hashPassword,
  verifyPassword,
  createSession,
  destroySession,
  setSessionCookie,
  clearSessionCookie,
  requireUser,
  sanitizeUserForClient,
  getGoogleOAuthConfig,
  createOAuthState,
  parseBody,
  sendJson,
  cleanStr,
  normEmail,
  getRedisConfig,
  redis,
} = require('../lorraine-core');
const { runIntegrationOrchestrator } = require('./integrations');
const { getGeminiQuotaStatus, isOwnerUser } = require('./gemini-guard');
const { requireAdminSession, verifyAdminPassword, issueAdminSession } = require('./trial');

const EARLY_ACCESS_COUNT_KEY = 'lorraine:early-access:count:v1';

function isInviteOnlyEnabled() {
  const raw = String(process.env.LORRAINE_INVITE_ONLY || 'true').trim().toLowerCase();
  return raw !== 'false' && raw !== '0' && raw !== 'off';
}

function getInviteCodes() {
  const raw = String(process.env.LORRAINE_INVITE_CODES || '');
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

async function getEarlyAccessCount() {
  const raw = await redis(['GET', EARLY_ACCESS_COUNT_KEY]).catch(() => 0);
  return Math.max(0, Number(raw) || 0);
}

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function safeReturnPath(input) {
  const raw = cleanStr(input, 200);
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return '/beta/';
  }
  return raw;
}

async function buildGoogleAuthUrl(email, returnToInput, oauthCfg) {
  const returnTo = safeReturnPath(returnToInput || '/beta/');
  const state = await createOAuthState(email, returnTo);
  const params = new URLSearchParams({
    client_id: oauthCfg.clientId,
    redirect_uri: oauthCfg.redirectUri,
    response_type: 'code',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
    scope: GOOGLE_OAUTH_SCOPES,
    state,
  });
  return `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
}

module.exports = async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(204).end();
  }

  const dbCfg = getRedisConfig();
  const oauthCfg = getGoogleOAuthConfig(req);

  try {
    if (req.method === 'GET') {
      let user = null;
      if (dbCfg.configured) {
        user = await requireUser(req).catch(() => null);
        if (user && (!user.integrations || !user.integrations.updatedAt)) {
          const orch = await runIntegrationOrchestrator(user, req).catch(() => null);
          if (orch && orch.user) user = orch.user;
        }
      }
      const clientUser = sanitizeUserForClient(user);
      if (clientUser) {
        clientUser.geminiQuota = await getGeminiQuotaStatus(user).catch(() => null);
      }
      const earlyAccessCount = dbCfg.configured ? await getEarlyAccessCount() : 0;
      const isAdmin = dbCfg.configured
        ? Boolean((await requireAdminSession(req).catch(() => false)) || isOwnerUser(user))
        : false;
      return sendJson(res, 200, {
        ok: true,
        dbConfigured: dbCfg.configured,
        oauthConfigured: oauthCfg.configured,
        redirectUri: oauthCfg.redirectUri,
        authenticated: Boolean(user),
        isAdmin,
        inviteOnly: isInviteOnlyEnabled(),
        earlyAccessCount,
        user: clientUser,
      });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST, OPTIONS');
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action, 40).toLowerCase();

    if (action === 'logout') {
      if (dbCfg.configured) {
        await destroySession(req).catch(() => null);
      }
      clearSessionCookie(res);
      return sendJson(res, 200, { ok: true });
    }

    if (!dbCfg.configured) {
      return sendJson(res, 503, {
        ok: false,
        error: 'Cloud database is not configured',
      });
    }

    if (action === 'signup') {
      const email = normEmail(body.email);
      const password = String(body.password == null ? '' : body.password);

      if (!email || !EMAIL_RE.test(email)) {
        return sendJson(res, 400, { ok: false, error: 'Enter a valid email address' });
      }
      if (email === 'admin@lorraine.local') {
        return sendJson(res, 403, { ok: false, error: 'Reserved admin account. Use Admin Access.' });
      }
      if (password.length < 6) {
        return sendJson(res, 400, { ok: false, error: 'Password must be at least 6 characters' });
      }

      const existing = await loadUser(email);
      if (existing) {
        return sendJson(res, 409, { ok: false, error: 'An account with this email already exists' });
      }

      const user = defaultUserRecord(email);
      user.passwordHash = hashPassword(password);
      await saveUser(user);

      const sid = await createSession(user.email);
      setSessionCookie(res, sid);

      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUserForClient(user),
      });
    }

    if (action === 'login') {
      const email = normEmail(body.email);
      const password = String(body.password == null ? '' : body.password);

      if (!email || !EMAIL_RE.test(email) || !password) {
        return sendJson(res, 400, { ok: false, error: 'Enter your email and password' });
      }
      if (email === 'admin@lorraine.local') {
        return sendJson(res, 403, { ok: false, error: 'Reserved admin account. Use Admin Access.' });
      }

      const user = await loadUser(email);
      if (!user || !verifyPassword(password, user.passwordHash)) {
        return sendJson(res, 401, { ok: false, error: 'Invalid email or password' });
      }

      const sid = await createSession(user.email);
      setSessionCookie(res, sid);
      if (isOwnerUser(user)) {
        await issueAdminSession(req, res).catch(() => null);
      }

      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUserForClient(user),
      });
    }

    if (action === 'oauth-url') {
      const user = await requireUser(req);
      if (!oauthCfg.configured) {
        return sendJson(res, 503, {
          ok: false,
          error: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured',
        });
      }

      const url = await buildGoogleAuthUrl(user.email, body.returnTo, oauthCfg);

      return sendJson(res, 200, {
        ok: true,
        url,
      });
    }

    if (action === 'google-signin') {
      if (!oauthCfg.configured) {
        return sendJson(res, 503, {
          ok: false,
          error: 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are not configured',
        });
      }

      const url = await buildGoogleAuthUrl('__google_signin__', body.returnTo, oauthCfg);

      return sendJson(res, 200, {
        ok: true,
        url,
      });
    }

    if (action === 'provision-integrations') {
      const user = await requireUser(req);
      const orch = await runIntegrationOrchestrator(user, req);
      return sendJson(res, 200, {
        ok: true,
        readyState: orch.readyState,
        integrations: orch.integrations,
        user: sanitizeUserForClient(orch.user),
      });
    }

    if (action === 'set-tier') {
      const user = await requireUser(req);
      const nextTier = normalizeTier(body.tier);
      let isAdmin = Boolean((await requireAdminSession(req).catch(() => false)) || isOwnerUser(user));
      if (nextTier !== 't1_basic') {
        if (!isAdmin && body.adminPasscode) {
          if (verifyAdminPassword(body.adminPasscode)) {
            await issueAdminSession(req, res);
            isAdmin = true;
          }
        }
        if (!isAdmin) {
          return sendJson(res, 403, {
            ok: false,
            adminRequired: true,
            error: 'Invalid admin passcode.',
          });
        }
      }
      user.tier = nextTier;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        tier: saved.tier,
        isAdmin,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'disconnect-oauth') {
      const user = await requireUser(req);
      user.oauth = {
        connected: false,
        googleEmail: '',
        refreshToken: '',
        accessToken: '',
        expiryDate: 0,
        scope: '',
        updatedAt: Date.now(),
      };
      const orch = await runIntegrationOrchestrator(user, req).catch(async () => ({
        user: await saveUser(user),
      }));
      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUserForClient(orch.user || user),
      });
    }

    if (action === 'save-byo-telecom') {
      const user = await requireUser(req);
      if (body.clear) {
        user.byo = {
          semaphoreApiKey: '',
          twilioAccountSid: '',
          twilioAuthToken: '',
          twilioFromNumber: '',
          updatedAt: Date.now(),
        };
      } else {
        const cur = user.byo || {};
        const semKey = cleanStr(body.semaphoreApiKey, 120);
        const twSid = cleanStr(body.twilioAccountSid, 120);
        const twTok = cleanStr(body.twilioAuthToken, 120);
        const twFrom = cleanStr(body.twilioFromNumber, 40);
        user.byo = {
          semaphoreApiKey: semKey || cur.semaphoreApiKey || '',
          twilioAccountSid: twSid || cur.twilioAccountSid || '',
          twilioAuthToken: twTok || cur.twilioAuthToken || '',
          twilioFromNumber: twFrom || cur.twilioFromNumber || '',
          updatedAt: Date.now(),
        };
      }
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUserForClient(saved),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported auth action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    const message = cleanStr((err && err.message) || 'Authentication request failed', 240);
    return sendJson(res, status, { ok: false, error: message });
  }
};

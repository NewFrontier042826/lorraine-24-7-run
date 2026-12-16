const {
  loadUser,
  saveUser,
  defaultUserRecord,
  createSession,
  setSessionCookie,
  getGoogleOAuthConfig,
  consumeOAuthState,
  cleanStr,
  normEmail,
  getRedisConfig,
} = require('../lorraine-core');
const { runIntegrationOrchestrator } = require('./integrations');
const { isOwnerUser } = require('./gemini-guard');
const { issueAdminSession, issueAdminTrialSession, checkActiveTrialSession } = require('./trial');

const DEFAULT_RETURN_PATH = '/lorraine/app/';

function safeReturnPath(input) {
  const raw = cleanStr(input, 200);
  if (!raw || !raw.startsWith('/') || raw.startsWith('//')) {
    return DEFAULT_RETURN_PATH;
  }
  return raw;
}

function appendQuery(basePath, params) {
  const safeBase = safeReturnPath(basePath);
  const qs = new URLSearchParams(params).toString();
  if (!qs) return safeBase;
  return `${safeBase}${safeBase.includes('?') ? '&' : '?'}${qs}`;
}

function redirect(res, location) {
  res.setHeader('Cache-Control', 'no-store, no-cache, max-age=0, must-revalidate');
  res.writeHead(302, { Location: location });
  return res.end();
}

function getQueryParams(req) {
  if (req && req.query && typeof req.query === 'object') {
    return req.query;
  }
  const rawUrl = String((req && req.url) || '');
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) return {};
  return Object.fromEntries(new URLSearchParams(rawUrl.slice(qIndex + 1)).entries());
}

module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', 'GET');
    return redirect(res, appendQuery(DEFAULT_RETURN_PATH, { oauth: 'error', reason: 'method_not_allowed' }));
  }

  const query = getQueryParams(req);
  const rawState = cleanStr(query.state, 160);
  const rawError = cleanStr(query.error, 120);
  const code = cleanStr(query.code, 2000);

  let returnTo = DEFAULT_RETURN_PATH;

  try {
    if (!getRedisConfig().configured) {
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'db_not_configured' }));
    }

    const stateData = rawState ? await consumeOAuthState(rawState).catch(() => null) : null;
    if (stateData && stateData.returnTo) {
      returnTo = safeReturnPath(stateData.returnTo);
    }

    if (rawError) {
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: rawError }));
    }

    if (!stateData || !stateData.email) {
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'invalid_or_expired_state' }));
    }

    if (!code) {
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'missing_code' }));
    }

    const oauthCfg = getGoogleOAuthConfig(req);
    if (!oauthCfg.configured) {
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'oauth_not_configured' }));
    }

    const tokenBody = new URLSearchParams({
      code,
      client_id: oauthCfg.clientId,
      client_secret: oauthCfg.clientSecret,
      redirect_uri: oauthCfg.redirectUri,
      grant_type: 'authorization_code',
    });

    const tokenResp = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: tokenBody.toString(),
    });

    const tokenData = await tokenResp.json().catch(() => ({}));
    if (!tokenResp.ok || !tokenData.access_token) {
      const reason = cleanStr(
        (tokenData && (tokenData.error || tokenData.error_description)) || 'token_exchange_failed',
        120
      );
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason }));
    }

    let googleEmail = '';
    let googleName = '';
    const profileResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
      method: 'GET',
      headers: { Authorization: `Bearer ${tokenData.access_token}` },
    });
    if (profileResp.ok) {
      const profileData = await profileResp.json().catch(() => ({}));
      googleEmail = normEmail(profileData && profileData.email);
      googleName = cleanStr(profileData && profileData.name, 100);
    }

    let user = null;
    if (stateData.email === '__google_signin__') {
      if (!googleEmail) {
        return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'missing_google_email' }));
      }
      user = await loadUser(googleEmail);
      if (!user) {
        user = defaultUserRecord(googleEmail, googleName);
      }
    } else {
      user = await loadUser(stateData.email);
      if (!user) {
        return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'account_not_found' }));
      }
    }

    const refreshToken =
      cleanStr(tokenData.refresh_token, 2000) ||
      cleanStr(user.oauth && user.oauth.refreshToken, 2000);

    if (!refreshToken) {
      return redirect(res, appendQuery(returnTo, { oauth: 'error', reason: 'missing_refresh_token' }));
    }

    user.oauth = {
      connected: true,
      googleEmail: googleEmail || (user.oauth && user.oauth.googleEmail) || user.email,
      refreshToken,
      accessToken: String(tokenData.access_token),
      expiryDate: Date.now() + (Number(tokenData.expires_in) || 3500) * 1000,
      scope: cleanStr(tokenData.scope || (user.oauth && user.oauth.scope) || '', 500),
      updatedAt: Date.now(),
    };

    await saveUser(user);

    const orch = await runIntegrationOrchestrator(user, req).catch(() => null);

    const sid = await createSession(user.email);
    setSessionCookie(res, sid);

    if (isOwnerUser(user)) {
      await issueAdminSession(req, res).catch(() => null);
      const trialStatus = await checkActiveTrialSession(req).catch(() => null);
      if (!trialStatus || !trialStatus.valid) {
        await issueAdminTrialSession(res).catch(() => null);
      }
    }

    return redirect(
      res,
      appendQuery(returnTo, {
        oauth: 'connected',
        provisioned: orch && orch.readyState === 'ready' ? '1' : '0',
      })
    );
  } catch (err) {
    const reason = cleanStr((err && err.message) || 'callback_failed', 100) || 'callback_failed';
    return redirect(res, appendQuery(returnTo, { oauth: 'error', reason }));
  }
};

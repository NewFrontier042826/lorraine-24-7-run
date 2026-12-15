const {
  listAllUserEmails,
  loadUser,
  sendJson,
  cleanStr,
} = require('../lorraine-core');
const { runAutomatedDispatchForUser } = require('./scheduler');
const { getSemaphoreConfig } = require('./sms');

module.exports = async function cronHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET,POST,OPTIONS');
    return res.status(200).end();
  }

  if (req.method !== 'GET' && req.method !== 'POST') {
    res.setHeader('Allow', 'GET,POST,OPTIONS');
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  const cronSecret = String(process.env.CRON_SECRET || '').trim();
  if (cronSecret) {
    const authHeader = String((req.headers && req.headers.authorization) || '').trim();
    if (authHeader !== `Bearer ${cronSecret}`) {
      return sendJson(res, 401, { ok: false, error: 'Unauthorized' });
    }
  }

  try {
    const emails = await listAllUserEmails();
    const smsCfg = getSemaphoreConfig();
    let processedUsers = 0;
    let totalInitialSent = 0;
    let totalFollowupsSent = 0;
    let totalSmsInitialSent = 0;
    let totalSmsFollowupsSent = 0;

    for (const email of emails) {
      try {
        const user = await loadUser(email);
        if (!user) continue;

        const autoSendEnabled = !user.campaign || user.campaign.autoSendEnabled !== false;
        const autoSmsEnabled = !user.campaign || user.campaign.autoSmsEnabled !== false;
        const hasRefreshToken = Boolean(user.oauth && user.oauth.refreshToken);
        const canEmail = autoSendEnabled && hasRefreshToken;
        const canSms = smsCfg.configured && autoSmsEnabled;
        if (!canEmail && !canSms) continue;

        processedUsers += 1;
        const result = await runAutomatedDispatchForUser(user, req, { force: false });
        totalInitialSent += Number(result && result.initialSent) || 0;
        totalFollowupsSent += Number(result && result.followupsSent) || 0;
        totalSmsInitialSent += Number(result && result.smsInitialSent) || 0;
        totalSmsFollowupsSent += Number(result && result.smsFollowupsSent) || 0;
      } catch {
        // Isolate individual user errors so remaining accounts still process on schedule
      }
    }

    return sendJson(res, 200, {
      ok: true,
      processedUsers,
      totalInitialSent,
      totalFollowupsSent,
      totalSmsInitialSent,
      totalSmsFollowupsSent,
    });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'Cron execution failed', 240),
    });
  }
};

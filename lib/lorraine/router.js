const authHandler = require('./auth');
const oauthCallbackHandler = require('./oauth-callback');
const scrapeHandler = require('./scrape');
const schedulerHandler = require('./scheduler');
const cronHandler = require('./cron');
const trackerHandler = require('./tracker');
const trialHandler = require('./trial');
const callHandler = require('./call');
const calendarHandler = require('./calendar');
const zoomHandler = require('./zoom');
const smsHandler = require('./sms');
const pipelineHandler = require('./pipeline');
const { sendJson } = require('../lorraine-core');

const ROUTES = {
  auth: authHandler,
  'oauth-callback': oauthCallbackHandler,
  scrape: scrapeHandler,
  scheduler: schedulerHandler,
  cron: cronHandler,
  tracker: trackerHandler,
  trial: trialHandler,
  call: callHandler,
  calendar: calendarHandler,
  zoom: zoomHandler,
  sms: smsHandler,
  pipeline: pipelineHandler,
};

module.exports = async function lorraineRouter(req, res) {
  let action = '';
  if (req.query && req.query.action) {
    action = Array.isArray(req.query.action) ? req.query.action[0] : String(req.query.action);
  }
  if (!action && req.url) {
    try {
      const u = new URL(req.url, 'http://localhost');
      action = u.searchParams.get('action') || '';
      if (!action) {
        const m = u.pathname.replace(/\/+$/, '').match(/\/api\/lorraine\/([^/]+)$/);
        if (m) action = m[1];
      }
    } catch {
      const cleanPath = String(req.url).split('?')[0].replace(/\/+$/, '');
      const m = cleanPath.match(/\/api\/lorraine\/([^/]+)$/);
      if (m) action = m[1];
    }
  }

  const handler = ROUTES[String(action || '').trim().toLowerCase()];
  if (!handler) {
    return sendJson(res, 404, { ok: false, error: 'Unknown Lorraine API endpoint' });
  }
  return handler(req, res);
};

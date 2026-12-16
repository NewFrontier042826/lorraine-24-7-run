const {
  requireUser,
  saveUser,
  sanitizeUserForClient,
  getTierEntitlements,
  manilaDayKey,
  parseBody,
  sendJson,
  cleanStr,
} = require('../lorraine-core');

const SEMAPHORE_ENDPOINT = 'https://api.semaphore.co/api/v4/messages';
const TELNYX_SMS_ENDPOINT = 'https://api.telnyx.com/v2/messages';
const DAY_MS = 86400 * 1000;
const MAX_SMS_CHARS = 160;

function getSemaphoreConfig(user) {
  const byoKey = String((user && user.byo && user.byo.semaphoreApiKey) || '').trim();
  const apiKey = byoKey || String(process.env.SEMAPHORE_API_KEY || '').trim();
  const senderName = cleanStr(process.env.SEMAPHORE_SENDER_NAME || '', 11);
  return {
    apiKey,
    senderName,
    configured: Boolean(apiKey),
  };
}

function getTelnyxSmsConfig() {
  const apiKey = String(process.env.TELNYX_API_KEY || '').trim();
  const from = String(process.env.TELNYX_FROM_NUMBER || '').trim();
  return {
    apiKey,
    from,
    configured: Boolean(apiKey && from),
  };
}

function normalizeInternationalPhone(raw) {
  const str = String(raw == null ? '' : raw).trim();
  if (!str) return '';
  const digits = str.replace(/\D/g, '');
  if (!digits || digits.length < 8 || digits.length > 15) return '';
  if (digits.startsWith('09') && digits.length === 11) return '';
  if (digits.startsWith('639') && digits.length === 12) return '';
  return `+${digits}`;
}

function normalizePhMobile(raw) {
  const digits = String(raw == null ? '' : raw).replace(/\D/g, '');
  if (!digits) return '';
  if (/^09\d{9}$/.test(digits)) return `63${digits.slice(1)}`;
  if (/^639\d{9}$/.test(digits)) return digits;
  if (/^9\d{9}$/.test(digits)) return `63${digits}`;
  return '';
}

function stripForbiddenSmsText(input, maxLen = MAX_SMS_CHARS) {
  let text = String(input == null ? '' : input);
  text = text.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0E\uFE0F\u200D]/gu, '');
  text = text.replace(/\bfacebook\s*(page|profile|group|post|messenger)?\b/gi, 'online directory');
  text = text.replace(/\s+/g, ' ').trim();
  return text.slice(0, maxLen);
}

function extractFirstName(fullName) {
  const cleaned = stripForbiddenSmsText(fullName, 80);
  if (!cleaned) return '';
  const withoutTitle = cleaned.replace(/^(mr|mrs|ms|dr|attorney|atty|engr|arch)\.?\s+/i, '').trim();
  const first = withoutTitle.split(/\s+/)[0] || '';
  return first.replace(/[^a-zA-Z0-9'-]/g, '');
}

function buildSmsPitch(lead, user, isFollowup = false) {
  const campaign = (user && user.campaign) || {};
  const senderName = stripForbiddenSmsText(campaign.senderName || (user && user.name), 60) || 'Lorraine';
  const senderFirst = extractFirstName(senderName) || 'Lorraine';
  const agency = stripForbiddenSmsText(campaign.agency, 60) || 'Pru Life UK';
  const focus = stripForbiddenSmsText(campaign.focus, 100) || 'Life & Health Coverage';

  const firstName = extractFirstName(lead && lead.name);
  const business = stripForbiddenSmsText(lead && lead.business, 60);
  const greeting = firstName ? `Hi ${firstName},` : business ? `Hi ${business} team,` : 'Hi,';

  if (isFollowup) {
    return stripForbiddenSmsText(
      `${greeting} following up from ${senderFirst} (${agency}) on ${focus}. Open for a 10-min chat this week? Reply YES.`,
      MAX_SMS_CHARS
    );
  }

  const target = business ? ` for ${business}` : '';
  return stripForbiddenSmsText(
    `${greeting} ${senderFirst} from ${agency}. Quick options on ${focus}${target}. Open for a 10-min call? Reply YES.`,
    MAX_SMS_CHARS
  );
}

function getCurrentManilaMonthKey(now = Date.now()) {
  return manilaDayKey(now).slice(0, 7);
}

function getSmsQuotaStatus(user, now = Date.now()) {
  const ent = getTierEntitlements(user);
  const overrideRaw = Number(process.env.LORRAINE_SMS_LIMIT_OVERRIDE || 0);
  const limit = overrideRaw > 0 ? overrideRaw : Math.max(0, Number(ent.smsLimit) || 50);

  const monthKey = getCurrentManilaMonthKey(now);
  const usage = (user && user.smsUsage) || {};
  const used = usage.monthKey === monthKey ? Math.max(0, Number(usage.monthSent) || 0) : 0;
  const remaining = Math.max(0, limit - used);

  return {
    limit,
    used,
    remaining,
    monthKey,
    totalSent: Math.max(0, Number(usage.totalSent) || 0),
    lastSentAt: Number(usage.lastSentAt) || 0,
  };
}

function recordSmsUsage(user, now = Date.now()) {
  const monthKey = getCurrentManilaMonthKey(now);
  user.smsUsage = user.smsUsage || { totalSent: 0, monthKey, monthSent: 0, lastSentAt: 0 };
  if (user.smsUsage.monthKey !== monthKey) {
    user.smsUsage.monthKey = monthKey;
    user.smsUsage.monthSent = 0;
  }
  user.smsUsage.monthSent = (Number(user.smsUsage.monthSent) || 0) + 1;
  user.smsUsage.totalSent = (Number(user.smsUsage.totalSent) || 0) + 1;
  user.smsUsage.lastSentAt = now;
}

async function sendTelnyxSms({ to, message, cfg }) {
  const config = cfg || getTelnyxSmsConfig();
  if (!config.configured) {
    const err = new Error('Telnyx SMS is not configured (TELNYX_API_KEY / TELNYX_FROM_NUMBER missing).');
    err.status = 503;
    throw err;
  }

  const cleanMsg = stripForbiddenSmsText(message, MAX_SMS_CHARS);
  if (!cleanMsg) {
    const err = new Error('SMS message cannot be empty.');
    err.status = 400;
    throw err;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const resp = await fetch(TELNYX_SMS_ENDPOINT, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: config.from,
        to,
        text: cleanMsg,
      }),
      signal: controller.signal,
    });

    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data || !data.data) {
      const errMsg =
        (data && data.errors && data.errors[0] && (data.errors[0].detail || data.errors[0].title)) ||
        `Telnyx HTTP ${resp.status}`;
      const err = new Error(cleanStr(errMsg, 200));
      err.status = resp.status >= 400 && resp.status < 500 ? 400 : 502;
      throw err;
    }

    return {
      messageId: String(data.data.id || ''),
      status: 'queued',
      network: 'telnyx',
      recipient: to,
    };
  } finally {
    clearTimeout(timer);
  }
}

async function sendSemaphoreSms({ to, message, cfg }) {
  const normalized = normalizePhMobile(to);
  if (!normalized) {
    const intl = normalizeInternationalPhone(to);
    if (intl) {
      return sendTelnyxSms({ to: intl, message });
    }
    const err = new Error('Valid phone number required (e.g. 09171234567 or +14155550199).');
    err.status = 400;
    throw err;
  }

  const config = cfg || getSemaphoreConfig();
  if (!config.configured) {
    const err = new Error('Semaphore SMS is not configured (SEMAPHORE_API_KEY missing).');
    err.status = 503;
    throw err;
  }

  const cleanMsg = stripForbiddenSmsText(message, MAX_SMS_CHARS);
  if (!cleanMsg) {
    const err = new Error('SMS message cannot be empty.');
    err.status = 400;
    throw err;
  }

  const params = new URLSearchParams();
  params.set('apikey', config.apiKey);
  params.set('number', normalized);
  params.set('message', cleanMsg);
  if (config.senderName) {
    params.set('sendername', config.senderName);
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);

  try {
    const resp = await fetch(SEMAPHORE_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: params.toString(),
      signal: controller.signal,
    });

    const data = await resp.json().catch(() => null);
    if (!resp.ok) {
      const errMsg =
        (data && (data.message || data.error)) ||
        (Array.isArray(data) && data[0] && data[0].message) ||
        `Semaphore HTTP ${resp.status}`;
      const err = new Error(cleanStr(errMsg, 200));
      err.status = resp.status >= 400 && resp.status < 500 ? 400 : 502;
      throw err;
    }

    const first = Array.isArray(data) ? data[0] : data;
    if (!first || (!first.message_id && first.status === 'Failed')) {
      throw new Error(cleanStr((first && first.message) || 'Semaphore SMS rejected', 200));
    }

    return {
      messageId: String(first.message_id || ''),
      status: cleanStr(first.status || 'Queued', 40).toLowerCase(),
      network: cleanStr(first.network || '', 40),
      recipient: normalized,
    };
  } finally {
    clearTimeout(timer);
  }
}

function isLeadEligibleForInitialSms(lead) {
  if (!lead || typeof lead !== 'object') return false;
  if (lead.smsSentAt || lead.replied) return false;
  if (!normalizePhMobile(lead.phone)) return false;
  const st = cleanStr(lead.status, 40).toLowerCase();
  if (st === 'converted' || st === 'replied') return false;
  if (lead.manualUnqueued && st !== 'queued') return false;
  return true;
}

function isLeadEligibleForFollowupSms(lead, now, campaign) {
  if (!lead || typeof lead !== 'object') return false;
  if (campaign && campaign.autoFollowupEnabled === false) return false;
  if (!lead.smsSentAt || lead.smsFollowupSentAt || lead.replied) return false;
  if (!normalizePhMobile(lead.phone)) return false;
  const dueAt = Number(lead.smsFollowupDueAt) || 0;
  return Boolean(dueAt && now >= dueAt);
}

async function runAutoSmsForUser(user, opts = { force: false }) {
  const cfg = getSemaphoreConfig(user);
  if (!cfg.configured || !user || typeof user !== 'object') {
    return { smsInitialSent: 0, smsFollowupsSent: 0, errors: [], dirty: false };
  }

  user.campaign = user.campaign || {};
  const force = Boolean(opts && opts.force);
  if (!force && user.campaign.autoSmsEnabled === false) {
    return { smsInitialSent: 0, smsFollowupsSent: 0, errors: [], dirty: false };
  }

  const now = Date.now();
  const leads = Array.isArray(user.leads) ? user.leads : [];
  const followupDays = Math.max(1, Math.min(30, Number(user.campaign.followupDays) || 3));

  const initialCandidates = leads.filter((l) => isLeadEligibleForInitialSms(l));
  const followupCandidates = leads.filter((l) => isLeadEligibleForFollowupSms(l, now, user.campaign));

  const errors = [];
  let smsInitialSent = 0;
  let smsFollowupsSent = 0;
  let dirty = false;

  for (const lead of initialCandidates) {
    const quota = getSmsQuotaStatus(user, now);
    if (quota.remaining <= 0) {
      errors.push(`Monthly SMS limit reached (${quota.limit}).`);
      break;
    }

    try {
      const mobile = normalizePhMobile(lead.phone);
      const message = stripForbiddenSmsText(lead.smsPitch || buildSmsPitch(lead, user, false), MAX_SMS_CHARS);
      const sent = await sendSemaphoreSms({ to: mobile, message, cfg });
      const sentTs = Date.now();

      lead.smsPitch = message;
      lead.smsSentAt = sentTs;
      lead.smsMessageId = sent.messageId;
      lead.smsStatus = sent.status || 'sent';
      lead.smsFollowupDueAt = sentTs + followupDays * DAY_MS;
      if (!lead.status || lead.status === 'scraped' || lead.status === 'queued') {
        lead.status = 'pitched';
      }
      lead.contact_count = (Number(lead.contact_count) || 0) + 1;
      lead.last_topic = lead.last_topic || 'Initial SMS outreach';
      lead.next_topic = lead.next_topic || '3-day follow-up';

      recordSmsUsage(user, sentTs);
      smsInitialSent += 1;
      dirty = true;
    } catch (err) {
      errors.push(`SMS failed for ${cleanStr(lead.phone, 40)}: ${cleanStr(err && err.message, 160)}`);
    }
  }

  for (const lead of followupCandidates) {
    const quota = getSmsQuotaStatus(user, now);
    if (quota.remaining <= 0) {
      errors.push(`Monthly SMS limit reached (${quota.limit}).`);
      break;
    }

    try {
      const mobile = normalizePhMobile(lead.phone);
      const message = stripForbiddenSmsText(lead.smsFollowup || buildSmsPitch(lead, user, true), MAX_SMS_CHARS);
      const sent = await sendSemaphoreSms({ to: mobile, message, cfg });
      const sentTs = Date.now();

      lead.smsFollowup = message;
      lead.smsFollowupSentAt = sentTs;
      lead.smsFollowupMessageId = sent.messageId;
      lead.smsStatus = 'followed_up';
      lead.contact_count = (Number(lead.contact_count) || 0) + 1;
      lead.last_topic = '3-day follow-up SMS';

      recordSmsUsage(user, sentTs);
      smsFollowupsSent += 1;
      dirty = true;
    } catch (err) {
      errors.push(`Follow-up SMS failed for ${cleanStr(lead.phone, 40)}: ${cleanStr(err && err.message, 160)}`);
    }
  }

  return { smsInitialSent, smsFollowupsSent, errors, dirty };
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET,POST,OPTIONS');
    return res.status(200).end();
  }

  try {
    const user = await requireUser(req);
    const cfg = getSemaphoreConfig(user);

    if (req.method === 'GET') {
      const quota = getSmsQuotaStatus(user);
      return sendJson(res, 200, {
        ok: true,
        configured: cfg.configured,
        senderName: cfg.senderName || 'Semaphore',
        quota,
      });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET,POST,OPTIONS');
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    if (!cfg.configured) {
      return sendJson(res, 503, {
        ok: false,
        configured: false,
        error: 'Semaphore SMS is not configured yet. Add SEMAPHORE_API_KEY in Vercel.',
      });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action, 60);

    if (action === 'send-one') {
      const quota = getSmsQuotaStatus(user);
      if (quota.remaining <= 0) {
        return sendJson(res, 429, {
          ok: false,
          error: `Monthly SMS limit reached (${quota.limit}). Upgrade plan for more SMS.`,
          quota,
        });
      }

      const leadId = cleanStr(body.leadId, 120);
      const leads = Array.isArray(user.leads) ? user.leads : [];
      const lead = leadId ? leads.find((l) => l && l.id === leadId) : null;

      const rawPhone = cleanStr(body.phone || (lead && lead.phone), 40);
      const mobile = normalizePhMobile(rawPhone);
      if (!mobile) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Valid Philippine mobile number required (e.g. 09171234567).',
        });
      }

      const message = stripForbiddenSmsText(
        body.message || buildSmsPitch(lead || { phone: mobile }, user, false),
        MAX_SMS_CHARS
      );
      const sent = await sendSemaphoreSms({ to: mobile, message, cfg });
      const sentTs = Date.now();
      const followupDays = Math.max(1, Math.min(30, Number(user.campaign && user.campaign.followupDays) || 3));

      if (lead) {
        lead.smsPitch = message;
        lead.smsSentAt = sentTs;
        lead.smsMessageId = sent.messageId;
        lead.smsStatus = sent.status || 'sent';
        lead.smsFollowupDueAt = sentTs + followupDays * DAY_MS;
        if (!lead.status || lead.status === 'scraped' || lead.status === 'queued') {
          lead.status = 'pitched';
        }
        lead.contact_count = (Number(lead.contact_count) || 0) + 1;
      }

      recordSmsUsage(user, sentTs);
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        sent,
        quota: getSmsQuotaStatus(saved),
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'send-batch') {
      const result = await runAutoSmsForUser(user, { force: true });
      const saved = result.dirty ? await saveUser(user) : user;
      return sendJson(res, 200, {
        ok: true,
        smsInitialSent: result.smsInitialSent,
        smsFollowupsSent: result.smsFollowupsSent,
        errors: result.errors,
        quota: getSmsQuotaStatus(saved),
        user: sanitizeUserForClient(saved),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported SMS action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'SMS request failed', 240),
    });
  }
}

module.exports = handler;
module.exports.getSemaphoreConfig = getSemaphoreConfig;
module.exports.normalizePhMobile = normalizePhMobile;
module.exports.getSmsQuotaStatus = getSmsQuotaStatus;
module.exports.sendSemaphoreSms = sendSemaphoreSms;
module.exports.runAutoSmsForUser = runAutoSmsForUser;
module.exports.buildSmsPitch = buildSmsPitch;
module.exports.recordSmsUsage = recordSmsUsage;

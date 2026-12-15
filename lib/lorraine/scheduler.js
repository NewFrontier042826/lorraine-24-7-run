const crypto = require('crypto');
const {
  LORRAINE_GEMINI_MODELS,
  getGeminiApiKey,
  requireUser,
  saveUser,
  sanitizeUserForClient,
  getValidGoogleAccessToken,
  manilaDayKey,
  manilaHour,
  parseBody,
  sendJson,
  cleanStr,
} = require('../lorraine-core');
const { runAutoSmsForUser } = require('./sms');
const { consumeGeminiQuota } = require('./gemini-guard');

const GEMINI_MODEL = LORRAINE_GEMINI_MODELS[0] || 'gemini-3.5-flash-lite';
const DAY_MS = 86400 * 1000;

function stripForbiddenText(input, maxLen = 2000) {
  let text = String(input == null ? '' : input);
  // Strip all emoji presentation, extended pictographs, variation selectors, and dingbats
  text = text.replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0E\uFE0F\u200D]/gu, '');
  // Never mention Facebook
  text = text.replace(/\bfacebook\s*(page|profile|group|post|messenger)?\b/gi, 'online directory');
  text = text.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n');
  return text.trim().slice(0, maxLen);
}

function stripSingleLine(input, maxLen = 200) {
  return cleanStr(stripForbiddenText(input, maxLen * 2), maxLen);
}

function isValidEmail(value) {
  const email = cleanStr(value, 180).toLowerCase();
  if (!email || email === 'n/a' || email === 'none' || email === '-') return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function isUnsentLead(lead) {
  if (!lead || typeof lead !== 'object') return false;
  if (lead.sentAt) return false;
  const st = cleanStr(lead.status, 40).toLowerCase();
  return !['pitched', 'followed_up', 'replied', 'converted'].includes(st);
}

function ensureLeadIds(user) {
  if (!Array.isArray(user.leads)) user.leads = [];
  let changed = false;
  for (let i = 0; i < user.leads.length; i += 1) {
    const lead = user.leads[i];
    if (!lead || typeof lead !== 'object') continue;
    if (!lead.id) {
      lead.id = `ld_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}_${i}`;
      changed = true;
    }
  }
  return changed;
}

function extractFirstName(fullName) {
  const cleaned = stripSingleLine(fullName, 100);
  if (!cleaned) return '';
  const withoutTitle = cleaned.replace(/^(mr|mrs|ms|dr|attorney|atty|engr|arch)\.?\s+/i, '').trim();
  const first = withoutTitle.split(/\s+/)[0] || '';
  return first.replace(/[^a-zA-Z0-9'-]/g, '');
}

const DEFAULT_FOCUS = 'Life Insurance, Health Coverage, College Fund Plan, Retirement Planning, Wealth Accumulation Plans';

function buildDeterministicPitch(lead, user) {
  const campaign = (user && user.campaign) || {};
  const focus = stripSingleLine(campaign.focus, 200) || DEFAULT_FOCUS;
  const senderName = stripSingleLine(campaign.senderName || (user && user.name), 100) || 'Lorraine Puertollano';
  const senderFirst = extractFirstName(senderName) || 'Lorraine';
  const agency = stripSingleLine(campaign.agency, 100) || 'Pru Life UK';

  const rawName = stripSingleLine(lead && lead.name, 100);
  const firstName = extractFirstName(rawName);
  const business = stripSingleLine(lead && lead.business, 120);

  const greeting = firstName ? `Hi ${firstName},` : business ? `Hi ${business} team,` : 'Hi,';
  const subjectTarget = business ? ` for ${business}` : '';
  const pitchSubject = stripSingleLine(`Financial Planning & Protection${subjectTarget} - ${agency}`, 140);

  const pillars = focus
    .split(/[,â€¢|]+/)
    .map((item) => stripSingleLine(item, 80))
    .filter(Boolean);
  const bulletLines = (pillars.length
    ? pillars
    : [
        'Life Insurance',
        'Health Coverage',
        'College Fund Plan',
        'Retirement Planning',
        'Wealth Accumulation Plans',
      ]
  ).map((p) => `- ${p}`);

  const introLine = agency ? `I am ${senderFirst} from ${agency}.` : `I am ${senderFirst}.`;
  const signOff = agency ? `${senderName}\n${agency}` : senderName;

  const pitchBody = stripForbiddenText(
    [
      greeting,
      '',
      introLine,
      '',
      `I just wanted to reach out and introduce the financial services I offer, which you might find helpful or worth exploring.`,
      '',
      `Here are some areas where I can assist you:`,
      ...bulletLines,
      '',
      `If any of these align with your goals, I would love to share more details whenever it is convenient for you. Just reply here whenever you are ready.`,
      '',
      `Thank you, and have a wonderful day.`,
      '',
      signOff,
    ].join('\n'),
    1800
  );

  const followupSubject = stripSingleLine(
    pitchSubject.toLowerCase().startsWith('re:') ? pitchSubject : `Re: ${pitchSubject}`,
    150
  );

  const followupBody = stripForbiddenText(
    [
      greeting,
      '',
      `Just checking in briefly on my earlier message from ${agency}.`,
      '',
      `If exploring ${pillars.slice(0, 3).join(', ')} or long-term financial planning is on your mind this month, I would be glad to share a quick overview whenever it suits your schedule. Simply reply here when ready.`,
      '',
      `Thank you, and have a great week ahead.`,
      '',
      signOff,
    ].join('\n'),
    1500
  );

  return {
    pitchSubject,
    pitchBody,
    followupSubject,
    followupBody,
  };
}

async function generatePitchesWithGemini(leadsBatch, user) {
  const apiKey = getGeminiApiKey();
  if (!apiKey || !Array.isArray(leadsBatch) || leadsBatch.length === 0) return null;

  const quota = await consumeGeminiQuota(user, { kind: 'pitches' }).catch(() => ({ allowed: true }));
  if (quota && !quota.allowed) return null;

  const campaign = (user && user.campaign) || {};
  const focus = stripSingleLine(campaign.focus, 200) || DEFAULT_FOCUS;
  const senderName = stripSingleLine(campaign.senderName || (user && user.name), 100) || 'Lorraine Puertollano';
  const agency = stripSingleLine(campaign.agency, 100) || 'Pru Life UK';
  const defaultLocation = stripSingleLine(user && user.lastLocation, 100);

  const leadInputs = leadsBatch.map((lead) => ({
    id: String(lead.id),
    name: stripSingleLine(lead.name, 100),
    age: stripSingleLine(lead.age, 20),
    business: stripSingleLine(lead.business, 120),
    location: stripSingleLine(lead.location || defaultLocation, 100),
  }));

  const systemInstruction = [
    'You write concise, executive-grade B2B and personal insurance advisory outreach emails.',
    'Rules:',
    '1. Strictly zero emojis, zero exclamation marks, zero buzzword fluff.',
    '2. Never mention social media, scraping, or directories.',
    '3. Tailor naturally to the recipient name, business, location, and life/ownership stage implied by age without explicitly stating their exact age number.',
    '4. Initial email body must be 65 to 95 words with clear paragraph breaks and end with a direct call to action for a 10-minute coverage review.',
    '5. Follow-up email (+3 days) body must be 40 to 65 words, polite, low-friction, and invite a 10-minute coverage review.',
    '6. Follow-up subject must start with "Re: " followed by the initial pitchSubject.',
    `7. Sign off with "${senderName}" and "${agency}".`,
    '8. Return ONLY valid JSON array matching [{ "id": "...", "pitchSubject": "...", "pitchBody": "...", "followupSubject": "...", "followupBody": "..." }].',
  ].join('\n');

  const userPrompt = JSON.stringify({
    pitchFocus: focus,
    senderName,
    agency,
    leads: leadInputs,
  });

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8500);

  try {
    const resp = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-goog-api-key': apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          system_instruction: { parts: [{ text: systemInstruction }] },
          contents: [{ role: 'user', parts: [{ text: userPrompt }] }],
          generationConfig: {
            temperature: 0.4,
            maxOutputTokens: 2048,
            responseMimeType: 'application/json',
            thinkingConfig: { thinkingLevel: 'MINIMAL' },
          },
        }),
      }
    );

    if (!resp.ok) return null;
    const data = await resp.json().catch(() => null);
    const parts =
      data &&
      data.candidates &&
      data.candidates[0] &&
      data.candidates[0].content &&
      data.candidates[0].content.parts;
    const rawText = Array.isArray(parts)
      ? parts
          .filter((p) => p && !p.thought && p.text)
          .map((p) => p.text)
          .join('')
          .trim()
      : '';
    if (!rawText) return null;

    const cleanedJson = rawText.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '').trim();
    const parsed = JSON.parse(cleanedJson);
    const arr = Array.isArray(parsed) ? parsed : Array.isArray(parsed && parsed.pitches) ? parsed.pitches : null;
    if (!arr) return null;

    const map = new Map();
    for (const item of arr) {
      if (!item || !item.id) continue;
      const pitchSubject = stripSingleLine(item.pitchSubject, 140);
      const pitchBody = stripForbiddenText(item.pitchBody, 1800);
      const followupSubject = stripSingleLine(
        item.followupSubject || (pitchSubject ? `Re: ${pitchSubject}` : ''),
        150
      );
      const followupBody = stripForbiddenText(item.followupBody, 1500);
      if (pitchSubject && pitchBody.length >= 40) {
        map.set(String(item.id), {
          pitchSubject,
          pitchBody,
          followupSubject,
          followupBody,
        });
      }
    }
    return map;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function populatePitchesForLeads(leads, user) {
  if (!Array.isArray(leads) || leads.length === 0) return 0;
  const CHUNK_SIZE = 12;
  let count = 0;

  for (let i = 0; i < leads.length; i += CHUNK_SIZE) {
    const chunk = leads.slice(i, i + CHUNK_SIZE);
    const geminiMap = await generatePitchesWithGemini(chunk, user);

    for (const lead of chunk) {
      const fallback = buildDeterministicPitch(lead, user);
      const ai = geminiMap ? geminiMap.get(String(lead.id)) : null;

      lead.pitchSubject = (ai && ai.pitchSubject) || fallback.pitchSubject;
      lead.pitchBody = (ai && ai.pitchBody) || fallback.pitchBody;
      lead.followupSubject = (ai && ai.followupSubject) || fallback.followupSubject;
      lead.followupBody = (ai && ai.followupBody) || fallback.followupBody;
      lead.pitchFocus = stripSingleLine(user.campaign && user.campaign.focus, 160);
      lead.pitchGeneratedAt = Date.now();
      count += 1;
    }
  }

  return count;
}

function encodeMimeHeaderText(text) {
  const clean = cleanStr(text, 250);
  if (!clean) return '';
  if (/^[\x20-\x7E]*$/.test(clean)) return clean;
  return `=?UTF-8?B?${Buffer.from(clean, 'utf8').toString('base64')}?=`;
}

function formatAddressHeader(displayName, email) {
  const addr = cleanStr(email, 180);
  const name = cleanStr(displayName, 100).replace(/["<>\\]/g, '').trim();
  if (!name) return addr;
  if (/^[\x20-\x7E]*$/.test(name)) {
    return `"${name}" <${addr}>`;
  }
  return `${encodeMimeHeaderText(name)} <${addr}>`;
}

function buildRawMimeMessage({
  fromName,
  fromEmail,
  toName,
  toEmail,
  subject,
  body,
  messageId,
  inReplyTo,
  references,
}) {
  const headers = [];
  if (fromEmail) {
    headers.push(`From: ${formatAddressHeader(fromName, fromEmail)}`);
  }
  headers.push(`To: ${formatAddressHeader(toName, toEmail)}`);
  headers.push(`Subject: ${encodeMimeHeaderText(subject)}`);
  if (messageId) {
    headers.push(`Message-ID: ${messageId}`);
  }
  if (inReplyTo) {
    headers.push(`In-Reply-To: ${inReplyTo}`);
  }
  if (references) {
    headers.push(`References: ${references}`);
  }
  headers.push('MIME-Version: 1.0');
  headers.push('Content-Type: text/plain; charset="UTF-8"');
  headers.push('Content-Transfer-Encoding: 8bit');

  const normalizedBody = stripForbiddenText(body, 4000).replace(/\r?\n/g, '\r\n');
  const mime = `${headers.join('\r\n')}\r\n\r\n${normalizedBody}`;

  return Buffer.from(mime, 'utf8')
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
}

async function fetchSentRfcMessageId(accessToken, gmailMessageId) {
  if (!accessToken || !gmailMessageId) return '';
  try {
    const resp = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(gmailMessageId)}?format=metadata&metadataHeaders=Message-ID`,
      {
        method: 'GET',
        headers: { Authorization: `Bearer ${accessToken}` },
      }
    );
    if (!resp.ok) return '';
    const data = await resp.json().catch(() => null);
    const headers = (data && data.payload && data.payload.headers) || [];
    const found = headers.find((h) => h && String(h.name || '').toLowerCase() === 'message-id');
    return found && found.value ? cleanStr(found.value, 220) : '';
  } catch {
    return '';
  }
}

async function sendGmailMessage(accessToken, { raw, threadId }) {
  const payload = { raw };
  if (threadId) payload.threadId = threadId;

  const resp = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
  });

  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.id) {
    const msg =
      (data && data.error && data.error.message) ||
      (data && data.error_description) ||
      `Gmail API HTTP ${resp.status}`;
    throw new Error(msg);
  }
  return data;
}

function isEligibleForInitialDispatch(lead) {
  if (!isUnsentLead(lead)) return false;
  if (!isValidEmail(lead.email)) return false;
  const st = cleanStr(lead.status, 40).toLowerCase();
  if (st === 'queued') return true;
  if ((!st || st === 'scraped') && !lead.manualUnqueued) return true;
  return false;
}

function isEligibleForFollowupDispatch(lead, now, campaign) {
  if (!lead || typeof lead !== 'object') return false;
  if (campaign && campaign.autoFollowupEnabled === false) return false;
  if (!isValidEmail(lead.email)) return false;
  if (lead.status !== 'pitched') return false;
  if (lead.followupSentAt) return false;
  if (lead.replied) return false;
  const dueAt = Number(lead.followupDueAt) || 0;
  if (!dueAt || now < dueAt) return false;
  return true;
}

async function runAutomatedDispatchForUser(user, req, opts = { force: false }) {
  const force = Boolean(opts && opts.force);
  const errors = [];
  let initialSent = 0;
  let followupsSent = 0;

  if (!user || typeof user !== 'object') {
    return { initialSent: 0, followupsSent: 0, errors: ['Invalid user record'] };
  }

  user.campaign = user.campaign || {};
  let dirty = ensureLeadIds(user);

  if (!force && user.campaign.autoSendEnabled === false) {
    if (dirty) await saveUser(user);
    return { initialSent: 0, followupsSent: 0, errors: [] };
  }

  const now = Date.now();
  const todayManila = manilaDayKey(now);
  const canRunInitialBatch = force || user.campaign.lastBatchDay !== todayManila;

  const initialCandidates = canRunInitialBatch
    ? user.leads.filter((lead) => isEligibleForInitialDispatch(lead))
    : [];

  const followupCandidates = user.leads.filter((lead) =>
    isEligibleForFollowupDispatch(lead, now, user.campaign)
  );

  if (initialCandidates.length > 0 || followupCandidates.length > 0) {
    let accessToken = '';
    try {
      accessToken = await getValidGoogleAccessToken(user, req);
    } catch (err) {
      errors.push(cleanStr(err && err.message ? err.message : 'Google OAuth connection required', 240));
    }

    if (accessToken) {
      // Ensure all initial candidates lacking pitches get pitches generated before sending
      const missingPitchLeads = initialCandidates.filter((l) => !l.pitchSubject || !l.pitchBody);
      if (missingPitchLeads.length > 0) {
        await populatePitchesForLeads(missingPitchLeads, user);
        dirty = true;
      }

      const fromEmail = cleanStr((user.oauth && user.oauth.googleEmail) || user.email, 180);
      const senderName = stripSingleLine(user.campaign.senderName || user.name, 100) || 'Lorraine';
      const followupDays = Math.max(1, Math.min(30, Number(user.campaign.followupDays) || 3));

      for (const lead of initialCandidates) {
        try {
          const fallback = buildDeterministicPitch(lead, user);
          const subject = stripSingleLine(lead.pitchSubject || fallback.pitchSubject, 140);
          const body = stripForbiddenText(lead.pitchBody || fallback.pitchBody, 3000);
          const customMessageId = `<lorraine.${crypto.randomBytes(12).toString('hex')}@lorraine-advisory.mail>`;

          const raw = buildRawMimeMessage({
            fromName: senderName,
            fromEmail,
            toName: stripSingleLine(lead.name, 100),
            toEmail: cleanStr(lead.email, 180),
            subject,
            body,
            messageId: customMessageId,
          });

          const sent = await sendGmailMessage(accessToken, { raw });
          const fetchedRfcId = await fetchSentRfcMessageId(accessToken, sent.id);
          const sentTs = Date.now();

          lead.pitchSubject = subject;
          lead.pitchBody = body;
          if (!lead.followupSubject || !lead.followupBody) {
            lead.followupSubject = fallback.followupSubject;
            lead.followupBody = fallback.followupBody;
          }
          lead.status = 'pitched';
          lead.channel = 'online';
          lead.contact_count = (Number(lead.contact_count) || 0) + 1;
          lead.sentAt = sentTs;
          lead.followupDueAt = sentTs + followupDays * DAY_MS;
          lead.gmailThreadId = sent.threadId || '';
          lead.gmailMessageId = sent.id || '';
          lead.rfcMessageId = fetchedRfcId || customMessageId;
          lead.last_topic = 'Initial insurance pitch';
          lead.next_topic = '3-day follow-up check-in';
          lead.manualUnqueued = false;

          initialSent += 1;
          dirty = true;
        } catch (err) {
          errors.push(
            `Initial send failed for ${cleanStr(lead.email, 120)}: ${cleanStr(err && err.message, 180)}`
          );
        }
      }

      if (initialSent > 0 && canRunInitialBatch) {
        user.campaign.lastBatchDay = todayManila;
        user.campaign.lastDispatchAt = Date.now();
        dirty = true;
      }

      for (const lead of followupCandidates) {
        try {
          const fallback = buildDeterministicPitch(lead, user);
          const baseSubject = stripSingleLine(lead.pitchSubject || fallback.pitchSubject, 140);
          const followupSubject = stripSingleLine(
            lead.followupSubject ||
              (baseSubject.toLowerCase().startsWith('re:') ? baseSubject : `Re: ${baseSubject}`),
            150
          );
          const followupBody = stripForbiddenText(lead.followupBody || fallback.followupBody, 3000);
          const replyRef = cleanStr(
            lead.rfcMessageId || (lead.gmailMessageId ? `<${lead.gmailMessageId}@mail.gmail.com>` : ''),
            220
          );

          const raw = buildRawMimeMessage({
            fromName: senderName,
            fromEmail,
            toName: stripSingleLine(lead.name, 100),
            toEmail: cleanStr(lead.email, 180),
            subject: followupSubject,
            body: followupBody,
            inReplyTo: replyRef || undefined,
            references: replyRef || undefined,
          });

          const sent = await sendGmailMessage(accessToken, {
            raw,
            threadId: lead.gmailThreadId || undefined,
          });
          const followupTs = Date.now();

          lead.followupSubject = followupSubject;
          lead.followupBody = followupBody;
          lead.status = 'followed_up';
          lead.contact_count = (Number(lead.contact_count) || 0) + 1;
          lead.followupSentAt = followupTs;
          lead.followupGmailMessageId = sent.id || '';
          if (!lead.gmailThreadId && sent.threadId) {
            lead.gmailThreadId = sent.threadId;
          }
          lead.last_topic = '3-day follow-up sent';
          lead.next_topic = 'Coverage consultation call';

          followupsSent += 1;
          dirty = true;
        } catch (err) {
          errors.push(
            `Follow-up failed for ${cleanStr(lead.email, 120)}: ${cleanStr(err && err.message, 180)}`
          );
        }
      }

      if (followupsSent > 0) {
        user.campaign.lastFollowupDispatchAt = Date.now();
        dirty = true;
      }
    }
  }

  const smsRes = await runAutoSmsForUser(user, { force });
  if (smsRes.errors && smsRes.errors.length) {
    errors.push(...smsRes.errors);
  }
  if (smsRes.dirty) {
    dirty = true;
  }

  if (dirty) {
    await saveUser(user);
  }

  return {
    initialSent,
    followupsSent,
    smsInitialSent: smsRes.smsInitialSent || 0,
    smsFollowupsSent: smsRes.smsFollowupsSent || 0,
    errors,
  };
}

function applyCampaignUpdates(user, body) {
  user.campaign = user.campaign || {};
  if (body.focus !== undefined) {
    const cleanedFocus = stripSingleLine(body.focus, 160);
    if (cleanedFocus) user.campaign.focus = cleanedFocus;
  }
  if (!user.campaign.focus) {
    user.campaign.focus = 'Business Protection and Key Person Coverage';
  }
  if (body.senderName !== undefined) {
    const cleanedSender = stripSingleLine(body.senderName, 100);
    user.campaign.senderName = cleanedSender || user.name || 'Lorraine';
  }
  if (body.agency !== undefined) {
    user.campaign.agency = stripSingleLine(body.agency, 120);
  }
  if (body.autoSendEnabled !== undefined) {
    user.campaign.autoSendEnabled = Boolean(body.autoSendEnabled);
  } else if (user.campaign.autoSendEnabled === undefined) {
    user.campaign.autoSendEnabled = true;
  }
  if (body.autoFollowupEnabled !== undefined) {
    user.campaign.autoFollowupEnabled = Boolean(body.autoFollowupEnabled);
  } else if (user.campaign.autoFollowupEnabled === undefined) {
    user.campaign.autoFollowupEnabled = true;
  }
  if (body.autoSmsEnabled !== undefined) {
    user.campaign.autoSmsEnabled = Boolean(body.autoSmsEnabled);
  } else if (user.campaign.autoSmsEnabled === undefined) {
    user.campaign.autoSmsEnabled = true;
  }
  if (body.followupDays !== undefined) {
    const days = parseInt(body.followupDays, 10);
    user.campaign.followupDays = !Number.isNaN(days) ? Math.max(1, Math.min(30, days)) : 3;
  } else if (!user.campaign.followupDays) {
    user.campaign.followupDays = 3;
  }
  if (body.scheduleHourManila !== undefined) {
    const hr = parseInt(body.scheduleHourManila, 10);
    user.campaign.scheduleHourManila = !Number.isNaN(hr) ? Math.max(0, Math.min(23, hr)) : 8;
  } else if (user.campaign.scheduleHourManila === undefined) {
    user.campaign.scheduleHourManila = 8;
  }
}

async function handler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET,POST,OPTIONS');
    return res.status(200).end();
  }

  try {
    const user = await requireUser(req);
    const idsAdded = ensureLeadIds(user);

    if (req.method === 'GET') {
      if (idsAdded) await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        manilaDay: manilaDayKey(),
        manilaHour: manilaHour(),
        user: sanitizeUserForClient(user),
      });
    }

    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET,POST,OPTIONS');
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action, 60);

    if (action === 'update-campaign') {
      applyCampaignUpdates(user, body);
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        campaign: saved.campaign,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'generate-pitches') {
      applyCampaignUpdates(user, body);
      if (body.armBatch) {
        user.campaign.autoSendEnabled = true;
      }

      const targetLeads = user.leads.filter(
        (lead) => isUnsentLead(lead) && isValidEmail(lead.email)
      );

      for (const lead of targetLeads) {
        if (!lead.manualUnqueued) {
          lead.status = 'queued';
        }
      }

      const generatedCount = await populatePitchesForLeads(targetLeads, user);
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        generatedCount,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'send-batch-now') {
      const result = await runAutomatedDispatchForUser(user, req, { force: true });
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        initialSent: result.initialSent,
        followupsSent: result.followupsSent,
        smsInitialSent: result.smsInitialSent,
        smsFollowupsSent: result.smsFollowupsSent,
        errors: result.errors,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'queue-lead') {
      const leadId = cleanStr(body.leadId || body.id, 120);
      const leadEmail = cleanStr(body.email, 180).toLowerCase();
      const idx = typeof body.index === 'number' ? body.index : -1;

      let target = null;
      if (leadId) {
        target = user.leads.find((l) => l && String(l.id) === leadId);
      }
      if (!target && leadEmail) {
        target = user.leads.find((l) => l && cleanStr(l.email, 180).toLowerCase() === leadEmail);
      }
      if (!target && idx >= 0 && idx < user.leads.length) {
        target = user.leads[idx];
      }

      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Lead not found' });
      }
      if (!isUnsentLead(target)) {
        return sendJson(res, 400, { ok: false, error: 'Lead has already been pitched' });
      }

      const nextStatus =
        typeof body.queued === 'boolean'
          ? body.queued
            ? 'queued'
            : 'scraped'
          : target.status === 'queued'
            ? 'scraped'
            : 'queued';

      target.status = nextStatus;
      target.manualUnqueued = nextStatus === 'scraped';

      if (nextStatus === 'queued' && (!target.pitchSubject || !target.pitchBody)) {
        const fallback = buildDeterministicPitch(target, user);
        target.pitchSubject = fallback.pitchSubject;
        target.pitchBody = fallback.pitchBody;
        target.followupSubject = fallback.followupSubject;
        target.followupBody = fallback.followupBody;
        target.pitchGeneratedAt = Date.now();
      }

      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        lead: target,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'send-direct-email') {
      const leadId = cleanStr(body.leadId || body.id, 120);
      if (!leadId) {
        return sendJson(res, 400, { ok: false, error: 'Lead ID is required' });
      }
      const target = user.leads.find((l) => l && String(l.id) === leadId);
      if (!target) {
        return sendJson(res, 404, { ok: false, error: 'Lead not found' });
      }

      const toEmail = cleanStr(body.email || target.email, 180).toLowerCase();
      if (!isValidEmail(toEmail)) {
        return sendJson(res, 400, { ok: false, error: 'Valid recipient email is required' });
      }
      target.email = toEmail;

      const accessToken = await getValidGoogleAccessToken(user, req);
      const fallback = buildDeterministicPitch(target, user);
      const subject = stripSingleLine(body.subject || target.pitchSubject || fallback.pitchSubject, 140);
      const emailBody = stripForbiddenText(body.body || target.pitchBody || fallback.pitchBody, 3000);
      const fromEmail = cleanStr((user.oauth && user.oauth.googleEmail) || user.email, 180);
      const senderName = stripSingleLine((user.campaign && user.campaign.senderName) || user.name, 100) || 'Lorraine';
      const customMessageId = `<lorraine.${crypto.randomBytes(12).toString('hex')}@lorraine-advisory.mail>`;

      const raw = buildRawMimeMessage({
        fromName: senderName,
        fromEmail,
        toName: stripSingleLine(target.name, 100),
        toEmail,
        subject,
        body: emailBody,
        messageId: customMessageId,
      });

      const sent = await sendGmailMessage(accessToken, {
        raw,
        threadId: target.gmailThreadId || undefined,
      });
      const sentTs = Date.now();
      const followupDays = Math.max(1, Math.min(30, Number(user.campaign && user.campaign.followupDays) || 3));

      target.pitchSubject = subject;
      target.pitchBody = emailBody;
      target.status = target.status === 'booked' || target.status === 'closed' ? target.status : 'pitched';
      target.channel = 'online';
      target.contact_count = (Number(target.contact_count) || 0) + 1;
      target.followupDay = Math.max(1, Math.min(5, parseInt(target.followupDay, 10) || 1));
      target.sentAt = sentTs;
      target.followupDueAt = sentTs + followupDays * DAY_MS;
      target.gmailThreadId = target.gmailThreadId || sent.threadId || '';
      target.gmailMessageId = sent.id || '';
      target.lastContactedAt = sentTs;
      target.updatedAt = sentTs;
      target.last_topic = `Email sent: ${subject}`;
      target.threadNotes = [
        {
          id: `nt_${sentTs.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          text: `Email sent: ${subject}`,
          at: sentTs,
          day: target.followupDay,
          channel: 'online',
        },
        ...(Array.isArray(target.threadNotes) ? target.threadNotes : []),
      ].slice(0, 40);

      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        lead: target,
        user: sanitizeUserForClient(saved),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported scheduler action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'Scheduler request failed', 240),
    });
  }
}

handler.runAutomatedDispatchForUser = runAutomatedDispatchForUser;
handler.buildDeterministicPitch = buildDeterministicPitch;
handler.generatePitchesWithGemini = generatePitchesWithGemini;
handler.populatePitchesForLeads = populatePitchesForLeads;
handler.buildRawMimeMessage = buildRawMimeMessage;
handler.sendGmailMessage = sendGmailMessage;
handler.isValidEmail = isValidEmail;

module.exports = handler;

const crypto = require('crypto');
const {
  requireUser,
  saveUser,
  sanitizeUserForClient,
  parseBody,
  sendJson,
  cleanStr,
  normEmail,
} = require('../lorraine-core');
const { syncAllLeadsToGoogleSheet } = require('./scrape');

const CONTACTED_STATUSES = new Set([
  'new',
  'followup',
  'booked',
  'pitched',
  'followed_up',
  'active',
  'closed',
]);
const VALID_CHANNELS = new Set(['online', 'physical']);
const VALID_TRACKER_STATUSES = new Set([
  'new',
  'followup',
  'booked',
  'closed',
  'pitched',
  'followed_up',
  'active',
  'scraped',
  'queued',
]);

function stripBanned(val, max = 300) {
  const cleaned = String(val == null ? '' : val)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0E\uFE0F\u200D]/gu, '')
    .replace(/https?:\/\/(?:www\.|m\.)?(?:facebook\.com|fb\.com|fb\.me)\S*/gi, '')
    .replace(/\bfrom our facebook page\b/gi, '')
    .replace(/\bfacebook\b/gi, '');
  return cleanStr(cleaned, max);
}

function isContactedLead(lead) {
  if (!lead || typeof lead !== 'object') return false;
  const count = Number(lead.contact_count) || 0;
  const day = parseInt(lead.followupDay, 10) || 0;
  const notes = Array.isArray(lead.threadNotes) ? lead.threadNotes.length : 0;
  const status = String(lead.status || '').trim().toLowerCase();
  return count > 0 || day > 0 || notes > 0 || CONTACTED_STATUSES.has(status);
}

function normalizeThreadNotes(lead) {
  const existing = Array.isArray(lead && lead.threadNotes) ? lead.threadNotes : [];
  const out = [];
  for (let i = 0; i < existing.length && out.length < 40; i += 1) {
    const item = existing[i];
    if (!item || typeof item !== 'object') continue;
    const text = stripBanned(item.text, 300);
    if (!text) continue;
    out.push({
      id: cleanStr(item.id, 60) || `nt_${i}`,
      text,
      at: Number(item.at) || Date.now(),
      day: Math.max(0, Math.min(5, parseInt(item.day, 10) || 0)),
      channel: VALID_CHANNELS.has(String(item.channel || '').toLowerCase())
        ? String(item.channel).toLowerCase()
        : 'online',
    });
  }
  if (!out.length && lead && lead.last_topic) {
    const fallbackText = stripBanned(lead.last_topic, 300);
    if (fallbackText && !/^pending initial/i.test(fallbackText)) {
      out.push({
        id: 'nt_init',
        text: fallbackText,
        at: Number(lead.lastContactedAt || lead.updatedAt || lead.createdAt) || Date.now(),
        day: Math.max(0, Math.min(5, parseInt(lead.followupDay, 10) || 0)),
        channel: VALID_CHANNELS.has(String(lead.channel || '').toLowerCase())
          ? String(lead.channel).toLowerCase()
          : 'online',
      });
    }
  }
  return out;
}

function normalizeLeadView(lead, idx) {
  const rawChannel = String((lead && lead.channel) || '').trim().toLowerCase();
  const channel = VALID_CHANNELS.has(rawChannel) ? rawChannel : 'online';
  const count = Math.max(0, parseInt(lead && lead.contact_count, 10) || 0);
  const followupDay = Math.max(0, Math.min(5, parseInt(lead && lead.followupDay, 10) || 0));
  const id = cleanStr(lead && lead.id, 120) || (typeof idx === 'number' ? `idx_${idx}` : '');
  const threadNotes = normalizeThreadNotes(lead);
  return {
    ...lead,
    id,
    channel,
    contact_count: count,
    followupDay,
    threadNotes,
    last_topic: stripBanned((threadNotes[0] && threadNotes[0].text) || (lead && lead.last_topic), 300),
    next_topic: stripBanned(lead && lead.next_topic, 300),
  };
}

function getContactedLeads(leads) {
  if (!Array.isArray(leads)) return [];
  const out = [];
  for (let i = 0; i < leads.length; i += 1) {
    if (isContactedLead(leads[i])) {
      out.push(normalizeLeadView(leads[i], i));
    }
  }
  return out.sort((a, b) => {
    const ta = Number(a.lastContactedAt || a.updatedAt || a.createdAt || 0);
    const tb = Number(b.lastContactedAt || b.updatedAt || b.createdAt || 0);
    return tb - ta;
  });
}

async function syncSheetNonBlocking(user, req) {
  if (!user || !user.oauth || !user.oauth.refreshToken) return false;
  try {
    await syncAllLeadsToGoogleSheet(user, req);
    return true;
  } catch {
    return false;
  }
}

module.exports = async function handler(req, res) {
  try {
    if (req.method === 'GET') {
      const user = await requireUser(req);
      const contactedLeads = getContactedLeads(user.leads);
      return sendJson(res, 200, {
        ok: true,
        leads: contactedLeads,
        user: sanitizeUserForClient(user),
      });
    }

    if (req.method !== 'POST') {
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const user = await requireUser(req);
    const body = parseBody(req);
    const action = cleanStr(body.action, 40).toLowerCase();

    if (action === 'quick-update' || action === 'add-note') {
      const id = cleanStr(body.id || body.leadId, 120);
      if (!id) return sendJson(res, 400, { ok: false, error: 'Lead id is required' });

      const leads = Array.isArray(user.leads) ? user.leads : [];
      const idx = leads.findIndex((item, i) => item && (String(item.id || '') === id || `idx_${i}` === id));
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Lead not found' });

      const lead = { ...leads[idx] };
      if (!lead.id) {
        lead.id = `ld_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      }

      const now = Date.now();
      const notes = normalizeThreadNotes(lead);

      if (body.channel !== undefined) {
        const ch = cleanStr(body.channel, 20).toLowerCase();
        if (VALID_CHANNELS.has(ch)) lead.channel = ch;
      } else if (!VALID_CHANNELS.has(String(lead.channel || '').toLowerCase())) {
        lead.channel = 'online';
      }

      if (body.followupDay !== undefined) {
        const parsedDay = parseInt(body.followupDay, 10);
        if (!Number.isNaN(parsedDay)) {
          lead.followupDay = Math.max(0, Math.min(5, parsedDay));
          lead.contact_count = Math.max(Number(lead.contact_count) || 0, lead.followupDay);
        }
      }

      if (body.status !== undefined) {
        const nextSt = cleanStr(body.status, 30).toLowerCase();
        if (!VALID_TRACKER_STATUSES.has(nextSt)) {
          return sendJson(res, 400, { ok: false, error: 'Invalid status' });
        }
        lead.status = nextSt;
      } else if (!lead.status || lead.status === 'scraped') {
        lead.status = 'followup';
      }

      if (body.next_topic !== undefined) {
        lead.next_topic = stripBanned(body.next_topic, 300);
      }

      if (body.phone !== undefined) {
        lead.phone = stripBanned(body.phone, 40);
      }

      if (body.email !== undefined) {
        const rawEmail = normEmail(body.email);
        if (!rawEmail || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(rawEmail)) {
          lead.email = rawEmail;
        }
      }

      const noteText = stripBanned(body.note, 300);
      if (action === 'add-note' && !noteText) {
        return sendJson(res, 400, { ok: false, error: 'Enter a note first' });
      }
      if (noteText) {
        notes.unshift({
          id: `nt_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          text: noteText,
          at: now,
          day: Math.max(0, Math.min(5, parseInt(lead.followupDay, 10) || 0)),
          channel: lead.channel || 'online',
        });
        lead.threadNotes = notes.slice(0, 40);
        lead.last_topic = noteText;
        lead.contact_count = Math.max(1, (Number(lead.contact_count) || 0) + 1);
      } else {
        lead.threadNotes = notes;
      }

      lead.lastContactedAt = now;
      lead.updatedAt = now;
      leads[idx] = lead;
      user.leads = leads;

      const saved = await saveUser(user);
      const sheetSynced = await syncSheetNonBlocking(saved, req);

      return sendJson(res, 200, {
        ok: true,
        sheetSynced,
        lead: normalizeLeadView(lead),
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'save-pitch-docs') {
      const rawDocs = Array.isArray(body.pitchDocs) ? body.pitchDocs : [];
      const cleanedDocs = [];
      for (let i = 0; i < rawDocs.length && cleanedDocs.length < 8; i += 1) {
        const doc = rawDocs[i];
        if (!doc || typeof doc !== 'object') continue;
        const title = stripBanned(doc.title, 80);
        const docBody = stripBanned(doc.body, 1200);
        if (!title || !docBody) continue;
        cleanedDocs.push({
          id: cleanStr(doc.id, 40) || `doc_${Date.now().toString(36)}_${i}`,
          title,
          body: docBody,
        });
      }
      user.campaign = user.campaign || {};
      user.campaign.pitchDocs = cleanedDocs;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        pitchDocs: saved.campaign.pitchDocs,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'log-touchpoint' || action === 'update-tracker') {
      const id = cleanStr(body.id, 120);
      if (!id) return sendJson(res, 400, { ok: false, error: 'Lead id is required' });

      const channel = cleanStr(body.channel, 20).toLowerCase();
      if (!VALID_CHANNELS.has(channel)) {
        return sendJson(res, 400, { ok: false, error: 'Channel must be online or physical' });
      }

      const leads = Array.isArray(user.leads) ? user.leads : [];
      const idx = leads.findIndex((item, i) => item && (String(item.id || '') === id || `idx_${i}` === id));
      if (idx === -1) return sendJson(res, 404, { ok: false, error: 'Lead not found' });

      const lead = { ...leads[idx] };
      if (!lead.id) {
        lead.id = `ld_${Date.now().toString(36)}_${crypto.randomBytes(4).toString('hex')}`;
      }
      const prevCount = Math.max(0, parseInt(lead.contact_count, 10) || 0);
      let nextCount = prevCount;

      if (body.incrementCount === true) {
        nextCount = prevCount + 1;
      } else if (body.contact_count !== undefined && body.contact_count !== null && body.contact_count !== '') {
        const parsed = Number(body.contact_count);
        if (!Number.isInteger(parsed) || parsed < 0) {
          return sendJson(res, 400, { ok: false, error: 'contact_count must be a non-negative integer' });
        }
        nextCount = parsed;
      } else if (prevCount === 0) {
        nextCount = 1;
      }

      if (body.name !== undefined) {
        const nextName = stripBanned(body.name, 140);
        if (nextName) lead.name = nextName;
      }

      lead.channel = channel;
      lead.contact_count = nextCount;
      lead.followupDay = Math.max(
        0,
        Math.min(5, parseInt(body.followupDay != null ? body.followupDay : lead.followupDay || nextCount, 10) || 0)
      );

      if (body.last_topic !== undefined) {
        lead.last_topic = stripBanned(body.last_topic, 300);
      } else {
        lead.last_topic = stripBanned(lead.last_topic, 300);
      }

      if (body.next_topic !== undefined) {
        lead.next_topic = stripBanned(body.next_topic, 300);
      } else {
        lead.next_topic = stripBanned(lead.next_topic, 300);
      }

      const now = Date.now();
      const notes = normalizeThreadNotes(lead);
      if (lead.last_topic && (!notes[0] || notes[0].text !== lead.last_topic)) {
        notes.unshift({
          id: `nt_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
          text: lead.last_topic,
          at: now,
          day: lead.followupDay,
          channel,
        });
      }
      lead.threadNotes = notes.slice(0, 40);
      lead.lastContactedAt = now;
      lead.updatedAt = now;

      const prevStatus = String(lead.status || '').trim().toLowerCase();
      if (!prevStatus || prevStatus === 'scraped') {
        lead.status = 'active';
      }

      leads[idx] = lead;
      user.leads = leads;

      const saved = await saveUser(user);
      await syncSheetNonBlocking(saved, req);
      return sendJson(res, 200, {
        ok: true,
        lead: normalizeLeadView(lead),
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'add-contacted') {
      const name = stripBanned(body.name, 140);
      if (!name) return sendJson(res, 400, { ok: false, error: 'Name is required' });

      const rawChannel = cleanStr(body.channel || 'online', 20).toLowerCase();
      const channel = VALID_CHANNELS.has(rawChannel) ? rawChannel : 'online';

      let count = 1;
      if (body.contact_count !== undefined && body.contact_count !== null && body.contact_count !== '') {
        const parsed = Number(body.contact_count);
        if (!Number.isInteger(parsed) || parsed < 1) {
          return sendJson(res, 400, { ok: false, error: 'contact_count must be an integer of at least 1' });
        }
        count = parsed;
      }

      const followupDay = Math.max(1, Math.min(5, parseInt(body.followupDay, 10) || 1));
      const now = Date.now();
      const lastTopic = stripBanned(body.last_topic || body.note, 300);
      const newLead = {
        id: `ld_${now.toString(36)}_${crypto.randomBytes(4).toString('hex')}`,
        name,
        business: stripBanned(body.business, 160),
        phone: stripBanned(body.phone, 60),
        email: body.email ? normEmail(body.email) : '',
        age: stripBanned(body.age, 20),
        channel,
        contact_count: count,
        followupDay,
        last_topic: lastTopic,
        next_topic: stripBanned(body.next_topic, 300),
        threadNotes: lastTopic
          ? [
              {
                id: `nt_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
                text: lastTopic,
                at: now,
                day: followupDay,
                channel,
              },
            ]
          : [],
        status: VALID_TRACKER_STATUSES.has(cleanStr(body.status, 30).toLowerCase())
          ? cleanStr(body.status, 30).toLowerCase()
          : 'followup',
        createdAt: now,
        updatedAt: now,
        lastContactedAt: now,
      };

      const leads = Array.isArray(user.leads) ? user.leads : [];
      user.leads = [newLead, ...leads];

      const saved = await saveUser(user);
      await syncSheetNonBlocking(saved, req);
      return sendJson(res, 200, {
        ok: true,
        lead: normalizeLeadView(newLead),
        user: sanitizeUserForClient(saved),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported tracker action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    const message = cleanStr(err && err.message, 240) || 'Tracker request failed';
    return sendJson(res, status, { ok: false, error: message });
  }
};

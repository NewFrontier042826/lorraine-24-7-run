const crypto = require('crypto');
const {
  requireUser,
  saveUser,
  sanitizeUserForClient,
  getValidGoogleAccessToken,
  hasTierFeature,
  manilaDayKey,
  parseBody,
  sendJson,
  cleanStr,
} = require('../lorraine-core');

const MANILA_OFFSET_MS = 8 * 3600 * 1000;

function getQueryParam(req, name) {
  if (req.query && req.query[name] != null) {
    const val = req.query[name];
    return Array.isArray(val) ? String(val[0] || '') : String(val);
  }
  try {
    const u = new URL(req.url || '/', 'https://localhost');
    return u.searchParams.get(name) || '';
  } catch {
    return '';
  }
}

function validDateStr(raw) {
  const s = cleanStr(raw, 20);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  return manilaDayKey(Date.now());
}

function formatManilaTime(isoOrMs) {
  const ms = typeof isoOrMs === 'number' ? isoOrMs : Date.parse(isoOrMs);
  if (!Number.isFinite(ms)) return '';
  const d = new Date(ms + MANILA_OFFSET_MS);
  let hr = d.getUTCHours();
  const min = d.getUTCMinutes();
  const ampm = hr >= 12 ? 'PM' : 'AM';
  hr = hr % 12 || 12;
  return `${hr}:${String(min).padStart(2, '0')} ${ampm}`;
}

function formatAiAlert({ agentName, clientName, startIso }) {
  const rawAgent = cleanStr(agentName, 80) || 'Agent';
  const first = rawAgent.replace(/^(mr|mrs|ms|dr)\.?\s+/i, '').trim().split(/\s+/)[0] || 'Agent';
  const client = cleanStr(clientName, 100) || 'Client';
  const timeLabel = formatManilaTime(startIso) || 'soon';
  return `Boss ${first}, Zoom w/ ${client} at ${timeLabel}`;
}

function computeAvailableSlots({
  dateStr,
  durationMin = 30,
  busyRanges = [],
  workStartHour = 8,
  workEndHour = 18,
}) {
  const dur = Math.max(15, Math.min(120, parseInt(durationMin, 10) || 30));
  const step = 30;
  const slots = [];

  for (let mins = workStartHour * 60; mins + dur <= workEndHour * 60; mins += step) {
    const sh = Math.floor(mins / 60);
    const sm = mins % 60;
    const endMins = mins + dur;
    const eh = Math.floor(endMins / 60);
    const em = endMins % 60;

    const startIso = `${dateStr}T${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}:00+08:00`;
    const endIso = `${dateStr}T${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}:00+08:00`;
    const startMs = Date.parse(startIso);
    const endMs = Date.parse(endIso);

    const overlap = busyRanges.find((b) => b && startMs < b.endMs && endMs > b.startMs);
    slots.push({
      startIso,
      endIso,
      startMs,
      endMs,
      timeLabel: formatManilaTime(startMs),
      available: !overlap,
      conflictReason: overlap ? overlap.reason || 'busy' : '',
      blockedBy: overlap ? overlap.label || '' : '',
    });
  }

  return slots;
}

function hasCalendarScope(user) {
  const scope = String((user && user.oauth && user.oauth.scope) || '');
  return /calendar/i.test(scope);
}

async function getCalendarBusyRanges(user, req, dateStr) {
  const ranges = [];
  let googleSynced = false;

  const userMeetings = Array.isArray(user && user.meetings) ? user.meetings : [];
  for (const m of userMeetings) {
    if (!m || m.status === 'canceled') continue;
    const startMs = Date.parse(m.startIso);
    const endMs = Date.parse(m.endIso) || startMs + (Number(m.durationMin) || 30) * 60000;
    if (Number.isFinite(startMs) && Number.isFinite(endMs)) {
      ranges.push({
        startMs,
        endMs,
        reason: 'booked',
        label: m.clientName || m.topic || 'Booked',
      });
    }
  }

  if (user && user.oauth && user.oauth.refreshToken && hasCalendarScope(user)) {
    try {
      const accessToken = await getValidGoogleAccessToken(user, req);
      const timeMin = `${dateStr}T00:00:00+08:00`;
      const timeMax = `${dateStr}T23:59:59+08:00`;
      const resp = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          timeMin,
          timeMax,
          timeZone: 'Asia/Manila',
          items: [{ id: 'primary' }],
        }),
      });
      if (resp.ok) {
        const data = await resp.json().catch(() => ({}));
        const busy =
          data &&
          data.calendars &&
          data.calendars.primary &&
          Array.isArray(data.calendars.primary.busy)
            ? data.calendars.primary.busy
            : [];
        googleSynced = true;
        for (const item of busy) {
          const s = Date.parse(item.start);
          const e = Date.parse(item.end);
          if (Number.isFinite(s) && Number.isFinite(e)) {
            ranges.push({ startMs: s, endMs: e, reason: 'calendar', label: 'Google Calendar' });
          }
        }
      }
    } catch {
      // Keep local & host slot checks operational even if Calendar API temporarily fails
    }
  }

  return { ranges, googleSynced };
}

async function createCalendarEvent(user, req, { summary, description, startIso, endIso, attendeeEmail, location }) {
  if (!user || !user.oauth || !user.oauth.refreshToken || !hasCalendarScope(user)) {
    return { created: false, eventId: '', htmlLink: '' };
  }
  try {
    const accessToken = await getValidGoogleAccessToken(user, req);
    const eventBody = {
      summary: cleanStr(summary, 180),
      description: cleanStr(description, 1000),
      start: { dateTime: startIso, timeZone: 'Asia/Manila' },
      end: { dateTime: endIso, timeZone: 'Asia/Manila' },
    };
    if (location) eventBody.location = cleanStr(location, 300);
    if (attendeeEmail && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(attendeeEmail)) {
      eventBody.attendees = [{ email: attendeeEmail }];
    }

    const resp = await fetch('https://www.googleapis.com/calendar/v3/calendars/primary/events', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(eventBody),
    });
    const data = await resp.json().catch(() => ({}));
    if (resp.ok && data.id) {
      return {
        created: true,
        eventId: String(data.id),
        htmlLink: String(data.htmlLink || ''),
      };
    }
  } catch {
    // Non-blocking fallback
  }
  return { created: false, eventId: '', htmlLink: '' };
}

async function listGoogleEvents(user, req) {
  if (!user || !user.oauth || !user.oauth.refreshToken || !hasCalendarScope(user)) {
    return { googleSynced: false, events: [] };
  }
  try {
    const accessToken = await getValidGoogleAccessToken(user, req);
    const nowIso = new Date().toISOString();
    const maxIso = new Date(Date.now() + 7 * 86400 * 1000).toISOString();
    const url =
      `https://www.googleapis.com/calendar/v3/calendars/primary/events?singleEvents=true&orderBy=startTime` +
      `&timeMin=${encodeURIComponent(nowIso)}&timeMax=${encodeURIComponent(maxIso)}&maxResults=25`;
    const resp = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!resp.ok) return { googleSynced: false, events: [] };
    const data = await resp.json().catch(() => ({}));
    const items = Array.isArray(data.items) ? data.items : [];
    return {
      googleSynced: true,
      events: items.map((ev) => ({
        id: ev.id,
        summary: cleanStr(ev.summary, 160) || 'Meeting',
        startIso: (ev.start && (ev.start.dateTime || ev.start.date)) || '',
        endIso: (ev.end && (ev.end.dateTime || ev.end.date)) || '',
        location: cleanStr(ev.location, 240),
        htmlLink: ev.htmlLink || '',
      })),
    };
  } catch {
    return { googleSynced: false, events: [] };
  }
}

async function calendarHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(204).end();
  }

  try {
    const user = await requireUser(req);
    const tierUnlocked = hasTierFeature(user, 'calAi');

    if (req.method === 'GET') {
      const op = cleanStr(getQueryParam(req, 'op') || 'availability', 30).toLowerCase();

      if (op === 'availability') {
        const dateStr = validDateStr(getQueryParam(req, 'date'));
        const duration = Math.max(15, Math.min(120, parseInt(getQueryParam(req, 'duration'), 10) || 30));
        const { ranges, googleSynced } = await getCalendarBusyRanges(user, req, dateStr);

        let hostSlots = [];
        try {
          const zoomMod = require('./zoom');
          if (typeof zoomMod.listSharedHostSlots === 'function') {
            hostSlots = await zoomMod.listSharedHostSlots(dateStr);
          }
        } catch {
          hostSlots = [];
        }

        const mergedBusy = [
          ...ranges,
          ...hostSlots.map((s) => ({
            startMs: Number(s.startMs),
            endMs: Number(s.endMs),
            reason: 'host_lock',
            label: s.agentName || 'Host Locked',
          })),
        ];

        const slots = computeAvailableSlots({
          dateStr,
          durationMin: duration,
          busyRanges: mergedBusy,
        });

        return sendJson(res, 200, {
          ok: true,
          date: dateStr,
          durationMin: duration,
          googleSynced,
          calendarScopeGranted: hasCalendarScope(user),
          tierUnlocked,
          slots,
        });
      }

      if (op === 'events') {
        const cal = await listGoogleEvents(user, req);
        const meetings = Array.isArray(user.meetings) ? user.meetings.filter((m) => m && m.status !== 'canceled') : [];
        return sendJson(res, 200, {
          ok: true,
          googleSynced: cal.googleSynced,
          calendarScopeGranted: hasCalendarScope(user),
          tierUnlocked,
          events: cal.events,
          meetings,
        });
      }

      if (op === 'reminders') {
        const now = Date.now();
        const horizon = now + 6 * 3600 * 1000;
        const meetings = Array.isArray(user.meetings) ? user.meetings : [];
        const upcoming = meetings
          .filter((m) => {
            if (!m || m.status === 'canceled') return false;
            const ms = Date.parse(m.startIso);
            return Number.isFinite(ms) && ms >= now - 5 * 60000 && ms <= horizon;
          })
          .sort((a, b) => Date.parse(a.startIso) - Date.parse(b.startIso));

        const alerts = upcoming.slice(0, 3).map((m) => ({
          id: m.id,
          leadId: m.leadId || '',
          clientName: m.clientName || m.topic || 'Client',
          startIso: m.startIso,
          timeLabel: formatManilaTime(m.startIso),
          message: formatAiAlert({
            agentName: user.name || (user.campaign && user.campaign.senderName) || 'Agent',
            clientName: m.clientName || m.topic || 'Client',
            startIso: m.startIso,
          }),
          joinUrl: m.joinUrl || '',
          meetingNumber: m.meetingNumber || '',
        }));

        return sendJson(res, 200, {
          ok: true,
          tierUnlocked,
          alerts,
        });
      }

      return sendJson(res, 400, { ok: false, error: 'Unsupported calendar op' });
    }

    if (req.method !== 'POST') {
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action, 40).toLowerCase();

    if (action === 'save-push-sub') {
      if (!tierUnlocked) {
        return sendJson(res, 403, {
          ok: false,
          requiredTier: 't2_pro',
          error: 'AI push alerts require hundreds (Admin Access).',
        });
      }
      user.pushSubscription = body.subscription && typeof body.subscription === 'object' ? body.subscription : null;
      await saveUser(user);
      return sendJson(res, 200, { ok: true });
    }

    if (action === 'book-event') {
      if (!tierUnlocked) {
        return sendJson(res, 403, {
          ok: false,
          requiredTier: 't2_pro',
          error: 'Calendar booking requires hundreds (Admin Access).',
        });
      }

      const leadId = cleanStr(body.leadId, 120);
      const startIso = cleanStr(body.startIso, 60);
      const durationMin = Math.max(15, Math.min(120, parseInt(body.durationMin, 10) || 30));
      const startMs = Date.parse(startIso);
      if (!Number.isFinite(startMs)) {
        return sendJson(res, 400, { ok: false, error: 'Valid startIso is required' });
      }
      const endMs = startMs + durationMin * 60000;
      const endIso = new Date(endMs).toISOString();
      const dateStr = manilaDayKey(startMs);

      const { ranges } = await getCalendarBusyRanges(user, req, dateStr);
      const conflict = ranges.find((r) => startMs < r.endMs && endMs > r.startMs);
      if (conflict) {
        return sendJson(res, 409, {
          ok: false,
          error: `Selected slot conflicts with ${conflict.label || 'an existing event'}.`,
        });
      }

      const leads = Array.isArray(user.leads) ? user.leads : [];
      const leadIdx = leadId ? leads.findIndex((l) => l && l.id === leadId) : -1;
      const lead = leadIdx >= 0 ? leads[leadIdx] : null;
      const clientName = cleanStr(body.clientName || (lead && (lead.name || lead.business)) || 'Client', 120);
      const topic = cleanStr(body.topic || `Coverage Review - ${clientName}`, 160);

      const calRes = await createCalendarEvent(user, req, {
        summary: topic,
        description: `Sales review with ${clientName}`,
        startIso,
        endIso,
        attendeeEmail: lead ? lead.email : '',
      });

      const now = Date.now();
      const meeting = {
        id: `mtg_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        leadId: lead ? lead.id : leadId,
        clientName,
        topic,
        startIso,
        endIso,
        durationMin,
        provider: 'google_calendar',
        googleEventId: calRes.eventId || '',
        googleHtmlLink: calRes.htmlLink || '',
        joinUrl: '',
        meetingNumber: '',
        status: 'scheduled',
        createdAt: now,
      };

      user.meetings = [meeting, ...(Array.isArray(user.meetings) ? user.meetings : [])].slice(0, 100);

      if (leadIdx >= 0) {
        const cur = { ...leads[leadIdx] };
        cur.status = 'booked';
        cur.followupDay = Math.max(1, Math.min(5, parseInt(cur.followupDay, 10) || 1));
        cur.lastContactedAt = now;
        cur.updatedAt = now;
        cur.last_topic = `Booked: ${formatManilaTime(startMs)} (${dateStr})`;
        cur.threadNotes = [
          {
            id: `nt_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
            text: cur.last_topic,
            at: now,
            day: cur.followupDay,
            channel: 'online',
          },
          ...(Array.isArray(cur.threadNotes) ? cur.threadNotes : []),
        ].slice(0, 40);
        leads[leadIdx] = cur;
        user.leads = leads;
      }

      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        meeting,
        googleEventId: calRes.eventId || '',
        user: sanitizeUserForClient(saved),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported calendar action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'Calendar request failed', 240),
    });
  }
}

calendarHandler.computeAvailableSlots = computeAvailableSlots;
calendarHandler.formatAiAlert = formatAiAlert;
calendarHandler.formatManilaTime = formatManilaTime;
calendarHandler.getCalendarBusyRanges = getCalendarBusyRanges;
calendarHandler.createCalendarEvent = createCalendarEvent;

module.exports = calendarHandler;


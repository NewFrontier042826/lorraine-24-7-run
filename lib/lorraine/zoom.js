const crypto = require('crypto');
const {
  requireUser,
  saveUser,
  sanitizeUserForClient,
  hasTierFeature,
  manilaDayKey,
  parseBody,
  sendJson,
  cleanStr,
  getRedisConfig,
  redis,
} = require('../lorraine-core');
const {
  computeAvailableSlots,
  formatManilaTime,
  getCalendarBusyRanges,
  createCalendarEvent,
} = require('./calendar');

const HOST_SLOTS_PREFIX = 'lorraine:zoom:host-slots:v1:';
const HOST_LOCK_PREFIX = 'lorraine:zoom:lock:v1:';
const SLOT_TTL_SEC = 14 * 86400;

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

function getZoomConfig() {
  const accountId = String(process.env.ZOOM_ACCOUNT_ID || '').trim();
  const clientId = String(process.env.ZOOM_CLIENT_ID || '').trim();
  const clientSecret = String(process.env.ZOOM_CLIENT_SECRET || '').trim();
  const hostEmail = String(process.env.ZOOM_SHARED_HOST_EMAIL || 'me').trim();
  const sdkKey = String(process.env.ZOOM_SDK_KEY || clientId || '').trim();
  const sdkSecret = String(process.env.ZOOM_SDK_SECRET || clientSecret || '').trim();
  return {
    accountId,
    clientId,
    clientSecret,
    hostEmail,
    sdkKey,
    sdkSecret,
    zoomConfigured: Boolean(accountId && clientId && clientSecret),
    sdkConfigured: Boolean(sdkKey && sdkSecret),
  };
}

function hasSlotOverlap(slots, startMs, endMs) {
  if (!Array.isArray(slots)) return null;
  for (const s of slots) {
    if (!s || s.status === 'canceled') continue;
    const sStart = Number(s.startMs);
    const sEnd = Number(s.endMs);
    if (!Number.isFinite(sStart) || !Number.isFinite(sEnd)) continue;
    if (startMs < sEnd && endMs > sStart) {
      return s;
    }
  }
  return null;
}

function base64UrlJson(obj) {
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
}

function generateZoomSdkSignature({ sdkKey, sdkSecret, meetingNumber, role = 0 }) {
  const cleanMn = String(meetingNumber || '').replace(/\D/g, '');
  if (!sdkKey || !sdkSecret || !cleanMn) {
    throw new Error('Zoom SDK key, secret, and meetingNumber are required');
  }
  const iat = Math.floor(Date.now() / 1000) - 30;
  const exp = iat + 7200;
  const header = base64UrlJson({ alg: 'HS256', typ: 'JWT' });
  const payload = base64UrlJson({
    sdkKey,
    appKey: sdkKey,
    mn: cleanMn,
    role: Number(role) || 0,
    iat,
    exp,
    tokenExp: exp,
  });
  const sig = crypto
    .createHmac('sha256', sdkSecret)
    .update(`${header}.${payload}`)
    .digest('base64url');
  return `${header}.${payload}.${sig}`;
}

async function listSharedHostSlots(dateStr) {
  if (!getRedisConfig().configured) return [];
  const raw = await redis(['GET', `${HOST_SLOTS_PREFIX}${dateStr}`]).catch(() => null);
  if (!raw) return [];
  try {
    const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

async function acquireAndBookSharedSlot(dateStr, slotRecord) {
  if (!getRedisConfig().configured) {
    return slotRecord;
  }
  const lockKey = `${HOST_LOCK_PREFIX}${dateStr}`;
  const acquired = await redis(['SET', lockKey, '1', 'NX', 'EX', '15']);
  if (acquired !== 'OK') {
    const err = new Error('Shared Zoom host slot allocator is busy. Retry in a moment.');
    err.status = 409;
    throw err;
  }

  try {
    const existing = await listSharedHostSlots(dateStr);
    const conflict = hasSlotOverlap(existing, slotRecord.startMs, slotRecord.endMs);
    if (conflict) {
      const err = new Error(
        `Shared Zoom host slot is already booked by ${conflict.agentName || 'another agent'} at ${formatManilaTime(conflict.startMs)}.`
      );
      err.status = 409;
      throw err;
    }

    const updated = [...existing, slotRecord];
    await redis(['SET', `${HOST_SLOTS_PREFIX}${dateStr}`, JSON.stringify(updated), 'EX', String(SLOT_TTL_SEC)]);
    return slotRecord;
  } finally {
    await redis(['DEL', lockKey]).catch(() => null);
  }
}

async function releaseSharedSlot(dateStr, slotId, requesterEmail) {
  if (!getRedisConfig().configured || !dateStr || !slotId) return false;
  const existing = await listSharedHostSlots(dateStr);
  const next = existing.filter((s) => {
    if (!s || s.slotId !== slotId) return true;
    if (requesterEmail && s.agentEmail && s.agentEmail !== requesterEmail) return true;
    return false;
  });
  await redis(['SET', `${HOST_SLOTS_PREFIX}${dateStr}`, JSON.stringify(next), 'EX', String(SLOT_TTL_SEC)]);
  return next.length !== existing.length;
}

async function getZoomAccessToken(cfg) {
  if (!cfg.zoomConfigured) {
    const err = new Error('Zoom Server-to-Server OAuth is not configured (ZOOM_ACCOUNT_ID, ZOOM_CLIENT_ID, ZOOM_CLIENT_SECRET).');
    err.status = 503;
    throw err;
  }
  const auth = Buffer.from(`${cfg.clientId}:${cfg.clientSecret}`).toString('base64');
  const resp = await fetch(
    `https://zoom.us/oauth/token?grant_type=account_credentials&account_id=${encodeURIComponent(cfg.accountId)}`,
    {
      method: 'POST',
      headers: { Authorization: `Basic ${auth}` },
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.access_token) {
    const err = new Error((data && (data.reason || data.message)) || 'Zoom OAuth token failed');
    err.status = 502;
    throw err;
  }
  return data.access_token;
}

async function createZoomMeetingViaApi(cfg, { topic, startIso, durationMin, agenda }) {
  const token = await getZoomAccessToken(cfg);
  const hostUser = cfg.hostEmail || 'me';
  const resp = await fetch(
    `https://api.zoom.us/v2/users/${encodeURIComponent(hostUser)}/meetings`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        topic: cleanStr(topic, 180) || 'Client Review',
        type: 2,
        start_time: new Date(Date.parse(startIso)).toISOString().replace(/\.\d{3}Z$/, 'Z'),
        duration: durationMin,
        timezone: 'Asia/Manila',
        agenda: cleanStr(agenda, 500),
        settings: {
          join_before_host: false,
          waiting_room: true,
          host_video: true,
          participant_video: true,
        },
      }),
    }
  );
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data.id) {
    const err = new Error((data && data.message) || `Zoom meeting creation failed (HTTP ${resp.status})`);
    err.status = 502;
    throw err;
  }
  return {
    meetingNumber: String(data.id),
    joinUrl: String(data.join_url || ''),
    startUrl: String(data.start_url || ''),
    password: String(data.password || ''),
  };
}

async function zoomHandler(req, res) {
  if (req.method === 'OPTIONS') {
    res.setHeader('Allow', 'GET, POST, OPTIONS');
    return res.status(204).end();
  }

  const cfg = getZoomConfig();

  try {
    const user = await requireUser(req);
    const tierUnlocked = hasTierFeature(user, 'zoom');

    if (req.method === 'GET') {
      const op = cleanStr(getQueryParam(req, 'op') || 'slots', 30).toLowerCase();
      if (op === 'slots') {
        const rawDate = cleanStr(getQueryParam(req, 'date'), 20);
        const dateStr = /^\d{4}-\d{2}-\d{2}$/.test(rawDate) ? rawDate : manilaDayKey(Date.now());
        const duration = Math.max(15, Math.min(120, parseInt(getQueryParam(req, 'duration'), 10) || 30));

        const [hostSlots, calBusy] = await Promise.all([
          listSharedHostSlots(dateStr),
          getCalendarBusyRanges(user, req, dateStr),
        ]);

        const mergedBusy = [
          ...calBusy.ranges,
          ...hostSlots.map((s) => ({
            startMs: Number(s.startMs),
            endMs: Number(s.endMs),
            reason: 'host_lock',
            label: s.agentName || 'Host Locked',
          })),
        ];

        const availableSlots = computeAvailableSlots({
          dateStr,
          durationMin: duration,
          busyRanges: mergedBusy,
        });

        return sendJson(res, 200, {
          ok: true,
          date: dateStr,
          durationMin: duration,
          zoomConfigured: cfg.zoomConfigured,
          sdkConfigured: cfg.sdkConfigured,
          tierUnlocked,
          hostSlots,
          availableSlots,
        });
      }
      return sendJson(res, 400, { ok: false, error: 'Unsupported zoom op' });
    }

    if (req.method !== 'POST') {
      return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
    }

    const body = parseBody(req);
    const action = cleanStr(body.action, 40).toLowerCase();

    if (!tierUnlocked) {
      return sendJson(res, 403, {
        ok: false,
        requiredTier: 't3_enterprise',
        error: 'Embedded Zoom and Shared Host Slot Lock require Enterprise (Admin Access).',
      });
    }

    if (action === 'book-meeting') {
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

      const hostSlots = await listSharedHostSlots(dateStr);
      const hostConflict = hasSlotOverlap(hostSlots, startMs, endMs);
      if (hostConflict) {
        return sendJson(res, 409, {
          ok: false,
          error: `Shared Zoom host slot is already booked by ${hostConflict.agentName || 'another agent'} at ${formatManilaTime(hostConflict.startMs)}.`,
        });
      }

      const calBusy = await getCalendarBusyRanges(user, req, dateStr);
      const calConflict = calBusy.ranges.find((r) => startMs < r.endMs && endMs > r.startMs);
      if (calConflict) {
        return sendJson(res, 409, {
          ok: false,
          error: `Selected slot conflicts with ${calConflict.label || 'an existing calendar event'}.`,
        });
      }

      const leads = Array.isArray(user.leads) ? user.leads : [];
      const leadIdx = leadId ? leads.findIndex((l) => l && l.id === leadId) : -1;
      const lead = leadIdx >= 0 ? leads[leadIdx] : null;
      const clientName = cleanStr(body.clientName || (lead && (lead.name || lead.business)) || 'Client', 120);
      const topic = cleanStr(body.topic || `Zoom Review - ${clientName}`, 160);

      const zoomMeeting = await createZoomMeetingViaApi(cfg, {
        topic,
        startIso,
        durationMin,
        agenda: `Lorraine CRM review with ${clientName}`,
      });

      const slotId = `slot_${Date.now().toString(36)}_${crypto.randomBytes(3).toString('hex')}`;
      await acquireAndBookSharedSlot(dateStr, {
        slotId,
        agentEmail: user.email,
        agentName: user.name || user.email.split('@')[0],
        clientName,
        startMs,
        endMs,
        startIso,
        endIso,
        meetingNumber: zoomMeeting.meetingNumber,
      });

      const calRes = await createCalendarEvent(user, req, {
        summary: topic,
        description: `Zoom Join URL: ${zoomMeeting.joinUrl}`,
        startIso,
        endIso,
        attendeeEmail: lead ? lead.email : '',
        location: zoomMeeting.joinUrl,
      });

      const now = Date.now();
      const meetingRecord = {
        id: `mtg_${now.toString(36)}_${crypto.randomBytes(3).toString('hex')}`,
        slotId,
        dateStr,
        leadId: lead ? lead.id : leadId,
        clientName,
        topic,
        startIso,
        endIso,
        durationMin,
        provider: 'zoom',
        meetingNumber: zoomMeeting.meetingNumber,
        joinUrl: zoomMeeting.joinUrl,
        password: zoomMeeting.password,
        googleEventId: calRes.eventId || '',
        googleHtmlLink: calRes.htmlLink || '',
        status: 'scheduled',
        createdAt: now,
      };

      user.meetings = [meetingRecord, ...(Array.isArray(user.meetings) ? user.meetings : [])].slice(0, 100);

      if (leadIdx >= 0) {
        const cur = { ...leads[leadIdx] };
        cur.status = 'booked';
        cur.followupDay = Math.max(1, Math.min(5, parseInt(cur.followupDay, 10) || 1));
        cur.lastContactedAt = now;
        cur.updatedAt = now;
        cur.last_topic = `Zoom booked: ${formatManilaTime(startMs)} (${dateStr})`;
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
        meeting: meetingRecord,
        user: sanitizeUserForClient(saved),
      });
    }

    if (action === 'sdk-signature') {
      const meetingNumber = cleanStr(body.meetingNumber, 40).replace(/\D/g, '');
      const role = parseInt(body.role, 10) === 1 ? 1 : 0;
      if (!meetingNumber) {
        return sendJson(res, 400, { ok: false, error: 'meetingNumber is required' });
      }
      if (!cfg.sdkConfigured) {
        return sendJson(res, 503, {
          ok: false,
          error: 'Zoom Meeting SDK credentials (ZOOM_SDK_KEY / ZOOM_SDK_SECRET) are not configured.',
        });
      }
      const signature = generateZoomSdkSignature({
        sdkKey: cfg.sdkKey,
        sdkSecret: cfg.sdkSecret,
        meetingNumber,
        role,
      });
      return sendJson(res, 200, {
        ok: true,
        signature,
        sdkKey: cfg.sdkKey,
        meetingNumber,
      });
    }

    if (action === 'release-slot') {
      const meetingId = cleanStr(body.meetingId, 80);
      const meetings = Array.isArray(user.meetings) ? [...user.meetings] : [];
      const idx = meetings.findIndex((m) => m && m.id === meetingId);
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, error: 'Meeting not found' });
      }
      const mtg = { ...meetings[idx] };
      if (mtg.dateStr && mtg.slotId) {
        await releaseSharedSlot(mtg.dateStr, mtg.slotId, user.email);
      }
      mtg.status = 'canceled';
      meetings[idx] = mtg;
      user.meetings = meetings;
      const saved = await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        user: sanitizeUserForClient(saved),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported zoom action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    return sendJson(res, status, {
      ok: false,
      error: cleanStr((err && err.message) || 'Zoom request failed', 240),
    });
  }
}

zoomHandler.hasSlotOverlap = hasSlotOverlap;
zoomHandler.generateZoomSdkSignature = generateZoomSdkSignature;
zoomHandler.listSharedHostSlots = listSharedHostSlots;
zoomHandler.acquireAndBookSharedSlot = acquireAndBookSharedSlot;
zoomHandler.releaseSharedSlot = releaseSharedSlot;

module.exports = zoomHandler;


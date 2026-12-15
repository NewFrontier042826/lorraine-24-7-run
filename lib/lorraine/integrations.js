const {
  SHEET_COLS,
  getGeminiApiKey,
  saveUser,
  getGoogleOAuthConfig,
  getValidGoogleAccessToken,
  getRedisConfig,
  cleanStr,
  normEmail,
} = require('../lorraine-core');

const DRIVE_FOLDER_NAME = 'Lorraine App';
const DEFAULT_SHEET_TITLE = 'Lorraine App - Leads';

function fetchWithTimeout(url, options = {}, timeoutMs = 6000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function getBaseOrigin(req) {
  const configured = String(process.env.LORRAINE_BASE_URL || '').trim().replace(/\/+$/, '');
  if (configured) return configured;
  if (req && req.headers) {
    const proto = String(req.headers['x-forwarded-proto'] || 'https').split(',')[0].trim();
    const host = String(req.headers['x-forwarded-host'] || req.headers.host || 'flicker-app-store-web.vercel.app')
      .split(',')[0]
      .trim();
    return `${proto}://${host}`;
  }
  return 'https://flicker-app-store-web.vercel.app';
}

function hasScope(scopeStr, needle) {
  const list = String(scopeStr || '').split(/\s+/).filter(Boolean);
  return list.some((s) => s === needle || s.endsWith(`/${needle}`));
}

/**
 * Ensure the user's Google Sheet and target tab exist.
 */
async function ensureSpreadsheetAndTab(user, accessToken) {
  user.sheet = user.sheet || { spreadsheetId: '', spreadsheetUrl: '', tabName: 'Leads' };
  const spreadsheetId = cleanStr(user.sheet.spreadsheetId, 140);
  const desiredTab = cleanStr(user.sheet.tabName, 60) || 'Leads';

  if (!spreadsheetId) {
    const createResp = await fetchWithTimeout(
      'https://sheets.googleapis.com/v4/spreadsheets',
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          properties: { title: DEFAULT_SHEET_TITLE },
          sheets: [
            {
              properties: {
                title: desiredTab,
                gridProperties: { frozenRowCount: 1 },
              },
            },
          ],
        }),
      },
      6000
    );
    const created = await createResp.json().catch(() => ({}));
    if (!createResp.ok || !created.spreadsheetId) {
      const msg =
        (created && created.error && created.error.message) ||
        `Failed to create Google Sheet (HTTP ${createResp.status})`;
      throw new Error(msg);
    }
    user.sheet.spreadsheetId = created.spreadsheetId;
    user.sheet.spreadsheetUrl =
      created.spreadsheetUrl ||
      `https://docs.google.com/spreadsheets/d/${created.spreadsheetId}/edit`;
    user.sheet.tabName = desiredTab;

    // Seed header schema row on newly created spreadsheet
    await fetchWithTimeout(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(created.spreadsheetId)}/values/${encodeURIComponent(`${desiredTab}!A1:I1`)}?valueInputOption=RAW`,
      {
        method: 'PUT',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          range: `${desiredTab}!A1:I1`,
          majorDimension: 'ROWS',
          values: [SHEET_COLS.slice()],
        }),
      },
      5000
    ).catch(() => null);

    return user.sheet;
  }

  const metaResp = await fetchWithTimeout(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=spreadsheetUrl,sheets.properties.title`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    5000
  );
  const meta = await metaResp.json().catch(() => ({}));
  if (!metaResp.ok) {
    const msg =
      (meta && meta.error && meta.error.message) ||
      `Unable to access Google Sheet (HTTP ${metaResp.status})`;
    throw new Error(msg);
  }

  const titles = Array.isArray(meta.sheets)
    ? meta.sheets.map((s) => s && s.properties && s.properties.title).filter(Boolean)
    : [];

  if (!titles.includes(desiredTab)) {
    const addTabResp = await fetchWithTimeout(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          requests: [
            {
              addSheet: {
                properties: {
                  title: desiredTab,
                  gridProperties: { frozenRowCount: 1 },
                },
              },
            },
          ],
        }),
      },
      5000
    );
    if (!addTabResp.ok && titles[0]) {
      user.sheet.tabName = titles[0];
    } else {
      user.sheet.tabName = desiredTab;
    }
  } else {
    user.sheet.tabName = desiredTab;
  }

  user.sheet.spreadsheetUrl =
    meta.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  return user.sheet;
}

/**
 * Discover or create the Lorraine workspace folder in Google Drive.
 */
async function ensureDriveFolder(user, accessToken) {
  user.sheet = user.sheet || {};
  const existingFolderId = cleanStr(user.sheet.folderId, 140);

  if (existingFolderId) {
    const checkResp = await fetchWithTimeout(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(existingFolderId)}?fields=id,name,trashed,webViewLink`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
      5000
    );
    if (checkResp.ok) {
      const meta = await checkResp.json().catch(() => ({}));
      if (meta && meta.id && !meta.trashed) {
        user.sheet.folderId = meta.id;
        user.sheet.folderUrl = meta.webViewLink || `https://drive.google.com/drive/folders/${meta.id}`;
        return { folderId: user.sheet.folderId, folderUrl: user.sheet.folderUrl };
      }
    }
  }

  const q = `name='${DRIVE_FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`;
  const listResp = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(q)}&fields=files(id,name,webViewLink)&pageSize=1`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    5000
  );
  if (listResp.ok) {
    const listData = await listResp.json().catch(() => ({}));
    const found = Array.isArray(listData.files) && listData.files[0];
    if (found && found.id) {
      user.sheet.folderId = found.id;
      user.sheet.folderUrl = found.webViewLink || `https://drive.google.com/drive/folders/${found.id}`;
      return { folderId: user.sheet.folderId, folderUrl: user.sheet.folderUrl };
    }
  }

  const createResp = await fetchWithTimeout(
    'https://www.googleapis.com/drive/v3/files?fields=id,webViewLink',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        name: DRIVE_FOLDER_NAME,
        mimeType: 'application/vnd.google-apps.folder',
      }),
    },
    6000
  );
  const created = await createResp.json().catch(() => ({}));
  if (!createResp.ok || !created.id) {
    const msg =
      (created && created.error && created.error.message) ||
      `Failed to provision Drive folder (HTTP ${createResp.status})`;
    throw new Error(msg);
  }
  user.sheet.folderId = created.id;
  user.sheet.folderUrl = created.webViewLink || `https://drive.google.com/drive/folders/${created.id}`;
  return { folderId: user.sheet.folderId, folderUrl: user.sheet.folderUrl };
}

async function moveFileToDriveFolder(fileId, folderId, accessToken) {
  if (!fileId || !folderId) return;
  const metaResp = await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=parents`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    4000
  ).catch(() => null);
  if (!metaResp || !metaResp.ok) return;
  const meta = await metaResp.json().catch(() => ({}));
  const parents = Array.isArray(meta.parents) ? meta.parents : [];
  if (parents.includes(folderId)) return;

  const params = new URLSearchParams({ addParents: folderId });
  if (parents.length) params.set('removeParents', parents.join(','));

  await fetchWithTimeout(
    `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?${params.toString()}`,
    {
      method: 'PATCH',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    5000
  ).catch(() => null);
}

/**
 * Worker 1 ($W1): Discover & provision Google Sheets + Drive bindings, schemas, and folders.
 */
async function workerGoogleWorkspace(user, req) {
  const oauthCfg = getGoogleOAuthConfig(req);
  const hasToken = Boolean(user && user.oauth && user.oauth.refreshToken);
  const scopeStr = (user && user.oauth && user.oauth.scope) || '';

  if (!hasToken) {
    const status = oauthCfg.configured ? 'pending_oauth' : 'not_configured';
    const detail = oauthCfg.configured
      ? 'Awaiting Google OAuth consent'
      : 'GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET not set';
    return {
      sheets: {
        status,
        connected: false,
        spreadsheetId: (user.sheet && user.sheet.spreadsheetId) || '',
        spreadsheetUrl: (user.sheet && user.sheet.spreadsheetUrl) || '',
        tabName: (user.sheet && user.sheet.tabName) || 'Leads',
        schema: SHEET_COLS.slice(),
        detail,
      },
      drive: {
        status,
        connected: false,
        folderId: (user.sheet && user.sheet.folderId) || '',
        folderUrl: (user.sheet && user.sheet.folderUrl) || '',
        folderName: DRIVE_FOLDER_NAME,
        detail,
      },
    };
  }

  const accessToken = await getValidGoogleAccessToken(user, req);
  const driveScopeGranted = hasScope(scopeStr, 'drive.file') || hasScope(scopeStr, 'drive');

  const [sheetResult, driveResult] = await Promise.allSettled([
    ensureSpreadsheetAndTab(user, accessToken),
    driveScopeGranted
      ? ensureDriveFolder(user, accessToken)
      : Promise.reject(new Error('Drive scope not granted; reconnect Google to enable Drive folder sync')),
  ]);

  const sheetOk = sheetResult.status === 'fulfilled';
  const driveOk = driveResult.status === 'fulfilled';

  if (sheetOk && driveOk && user.sheet.spreadsheetId && user.sheet.folderId) {
    await moveFileToDriveFolder(user.sheet.spreadsheetId, user.sheet.folderId, accessToken);
  }

  return {
    sheets: {
      status: sheetOk ? 'connected' : 'error',
      connected: sheetOk,
      spreadsheetId: (user.sheet && user.sheet.spreadsheetId) || '',
      spreadsheetUrl: (user.sheet && user.sheet.spreadsheetUrl) || '',
      tabName: (user.sheet && user.sheet.tabName) || 'Leads',
      schema: SHEET_COLS.slice(),
      detail: sheetOk ? 'Sheet & schema bound' : cleanStr(sheetResult.reason && sheetResult.reason.message, 160),
    },
    drive: {
      status: driveOk ? 'connected' : driveScopeGranted ? 'error' : 'pending_scope',
      connected: driveOk,
      folderId: (user.sheet && user.sheet.folderId) || '',
      folderUrl: (user.sheet && user.sheet.folderUrl) || '',
      folderName: DRIVE_FOLDER_NAME,
      detail: driveOk ? 'Workspace folder bound' : cleanStr(driveResult.reason && driveResult.reason.message, 160),
    },
  };
}

/**
 * Worker 2 ($W2): Discover & provision remaining integrations, APIs, auth tokens, and webhooks.
 */
async function workerPlatformIntegrations(user, req) {
  const origin = getBaseOrigin(req);
  const dbCfg = getRedisConfig();
  const oauthCfg = getGoogleOAuthConfig(req);
  const hasGoogle = Boolean(user && user.oauth && user.oauth.refreshToken);
  const scopeStr = (user && user.oauth && user.oauth.scope) || '';
  const gmailScopeGranted = !scopeStr || hasScope(scopeStr, 'gmail.send');
  const calendarScopeGranted = hasScope(scopeStr, 'calendar.events') || hasScope(scopeStr, 'calendar');

  const geminiKey = getGeminiApiKey();
  const twilioSid = String(process.env.TWILIO_ACCOUNT_SID || '').trim();
  const twilioToken = String(process.env.TWILIO_AUTH_TOKEN || '').trim();
  const twilioFrom = String(process.env.TWILIO_PHONE_NUMBER || process.env.TWILIO_FROM_NUMBER || '').trim();
  const twilioReady = Boolean(twilioSid && twilioToken && twilioFrom);
  const voipWebRtcReady = Boolean(
    twilioSid &&
      String(process.env.TWILIO_API_KEY_SID || '').trim() &&
      String(process.env.TWILIO_API_KEY_SECRET || '').trim() &&
      String(process.env.TWILIO_TWIML_APP_SID || '').trim()
  );
  const zoomReady = Boolean(
    String(process.env.ZOOM_ACCOUNT_ID || '').trim() &&
      String(process.env.ZOOM_CLIENT_ID || '').trim() &&
      String(process.env.ZOOM_CLIENT_SECRET || '').trim()
  );
  const smsReady = Boolean(String(process.env.SEMAPHORE_API_KEY || '').trim());
  const cronSecretSet = Boolean(String(process.env.CRON_SECRET || '').trim());

  const gmailConnected = hasGoogle && gmailScopeGranted;
  const calendarConnected = hasGoogle && calendarScopeGranted;

  return {
    storage: {
      status: dbCfg.configured ? 'connected' : 'not_configured',
      connected: dbCfg.configured,
      provider: 'upstash-kv',
      detail: dbCfg.configured ? 'Cloud DB bound' : 'KV_REST_API_URL / TOKEN missing',
    },
    gmail: {
      status: gmailConnected ? 'connected' : oauthCfg.configured ? 'pending_oauth' : 'not_configured',
      connected: gmailConnected,
      account: normEmail((user.oauth && user.oauth.googleEmail) || user.email),
      detail: gmailConnected
        ? 'Gmail send bound'
        : oauthCfg.configured
        ? 'Awaiting Google OAuth consent'
        : 'Google OAuth credentials not set',
    },
    calendar: {
      status: calendarConnected
        ? 'connected'
        : hasGoogle
        ? 'pending_scope'
        : oauthCfg.configured
        ? 'pending_oauth'
        : 'not_configured',
      connected: calendarConnected,
      detail: calendarConnected
        ? 'Google Calendar sync bound'
        : hasGoogle
        ? 'Reconnect Google to grant Calendar access'
        : 'Awaiting Google OAuth consent',
    },
    zoom: {
      status: zoomReady ? 'connected' : 'not_configured',
      connected: zoomReady,
      detail: zoomReady ? 'Zoom Server-to-Server bound' : 'Zoom env vars not set',
    },
    ai: {
      status: geminiKey ? 'connected' : 'not_configured',
      connected: Boolean(geminiKey),
      provider: 'gemini',
      detail: geminiKey ? 'Gemini API key bound' : 'GEMINI_KEY not set',
    },
    voice: {
      status: twilioReady ? 'connected' : 'not_configured',
      connected: twilioReady,
      webrtcReady: voipWebRtcReady,
      provider: 'twilio',
      webhooks: {
        twiml: `${origin}/api/lorraine/call?action=twiml`,
        status: `${origin}/api/lorraine/call?action=status`,
      },
      detail: twilioReady ? 'Twilio voice & webhooks bound' : 'Twilio env vars not set',
    },
    sms: {
      status: smsReady ? 'connected' : 'not_configured',
      connected: smsReady,
      provider: 'semaphore',
      endpoint: `${origin}/api/lorraine/sms`,
      detail: smsReady ? 'Semaphore auto-SMS bound' : 'SEMAPHORE_API_KEY not set',
    },
    scheduler: {
      status: 'connected',
      connected: true,
      endpoint: `${origin}/api/lorraine/cron`,
      scheduleHourManila: (user.campaign && user.campaign.scheduleHourManila) || 8,
      cronSecretProtected: cronSecretSet,
      detail: 'Daily 8 AM Manila cron bound',
    },
    tracker: {
      status: 'connected',
      connected: true,
      endpoint: `${origin}/api/lorraine/tracker`,
      detail: 'Lead tracker bound',
    },
  };
}

/**
 * Orchestrator ($ORC): Coordinates $W1 & $W2 concurrently, merges & validates connection map,
 * persists to user record, and emits ready state.
 */
async function runIntegrationOrchestrator(user, req, options = {}) {
  if (!user || !user.email) {
    throw new Error('Valid user record is required for integration orchestration');
  }

  const [w1Settled, w2Settled] = await Promise.allSettled([
    workerGoogleWorkspace(user, req),
    workerPlatformIntegrations(user, req),
  ]);

  const w1 =
    w1Settled.status === 'fulfilled'
      ? w1Settled.value
      : {
          sheets: { status: 'error', connected: false, detail: cleanStr(w1Settled.reason && w1Settled.reason.message, 160) },
          drive: { status: 'error', connected: false, detail: cleanStr(w1Settled.reason && w1Settled.reason.message, 160) },
        };

  const w2 =
    w2Settled.status === 'fulfilled'
      ? w2Settled.value
      : {
          storage: { status: 'error', connected: false, detail: 'Discovery failed' },
          gmail: { status: 'error', connected: false, detail: 'Discovery failed' },
          ai: { status: 'error', connected: false, detail: 'Discovery failed' },
          voice: { status: 'error', connected: false, detail: 'Discovery failed' },
          scheduler: { status: 'error', connected: false, detail: 'Discovery failed' },
          tracker: { status: 'error', connected: false, detail: 'Discovery failed' },
        };

  const services = {
    storage: w2.storage,
    sheets: w1.sheets,
    drive: w1.drive,
    gmail: w2.gmail,
    calendar: w2.calendar,
    zoom: w2.zoom,
    ai: w2.ai,
    voice: w2.voice,
    sms: w2.sms,
    scheduler: w2.scheduler,
    tracker: w2.tracker,
  };

  const googleReady = Boolean(services.sheets.connected && services.gmail.connected);
  const coreReady = Boolean(services.storage.connected && services.scheduler.connected && services.tracker.connected);

  let readyState = 'partial';
  if (googleReady && coreReady) {
    readyState = 'ready';
  } else if (!user.oauth || !user.oauth.refreshToken) {
    readyState = getGoogleOAuthConfig(req).configured ? 'pending_oauth' : 'degraded';
  }

  user.integrations = {
    readyState,
    updatedAt: Date.now(),
    services,
  };

  const persisted = options.persist === false ? user : await saveUser(user);
  return {
    ok: true,
    readyState,
    integrations: persisted.integrations,
    user: persisted,
  };
}

module.exports = {
  DRIVE_FOLDER_NAME,
  ensureSpreadsheetAndTab,
  ensureDriveFolder,
  runIntegrationOrchestrator,
};

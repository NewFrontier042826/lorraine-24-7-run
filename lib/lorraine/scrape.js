const crypto = require('crypto');
const {
  SHEET_COLS,
  LORRAINE_GEMINI_MODELS,
  getGeminiApiKeys,
  requireUser,
  saveUser,
  sanitizeUserForClient,
  getValidGoogleAccessToken,
  parseBody,
  sendJson,
  cleanStr,
  normEmail,
  normalizeTargetLocation,
  isPhilippinesLocation,
  isPhoneValidForLocation,
} = require('../lorraine-core');
const { ensureSpreadsheetAndTab } = require('./integrations');
const { consumeGeminiQuota } = require('./gemini-guard');

const TARGET_COUNT = 20;
const MAX_STORED_LEADS = 1000;
const USER_AGENT = 'LorraineApp/1.0 (https://lorraine-24-7-run.vercel.app)';

const OVERPASS_ENDPOINTS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];

const BLOCKED_EMAIL_DOMAINS = new Set([
  'example.com',
  'example.org',
  'example.net',
  'test.com',
  'domain.com',
  'yourdomain.com',
  'email.com',
  'company.com',
  'business.com',
  'sample.com',
  'placeholder.com',
  'sentry.io',
  'wixpress.com',
  'wix.com',
  'facebook.com',
  'fb.com',
  'instagram.com',
  'googleapis.com',
  'cloudflare.com',
  'w3.org',
  'schema.org',
]);

const SOCIAL_SKIP_HOSTS = [
  'facebook.com',
  'fb.com',
  'fb.me',
  'instagram.com',
  'tiktok.com',
  'twitter.com',
  'x.com',
  'youtube.com',
];

function stripBannedContent(value, max = 200) {
  const raw = String(value == null ? '' : value)
    .replace(/[\p{Extended_Pictographic}\p{Emoji_Presentation}\uFE0F\u200D]/gu, '')
    .replace(/https?:\/\/(?:www\.|m\.)?(?:facebook\.com|fb\.com|fb\.me)\S*/gi, '')
    .replace(/\bfrom our facebook page\b/gi, '')
    .replace(/\bfacebook\b/gi, '');
  return cleanStr(raw, max);
}

function cleanPhone(value) {
  if (!value) return '';
  const first = String(value).split(/[;|,/]/)[0] || '';
  const stripped = stripBannedContent(first, 60).replace(/[^+0-9()\-\s.]/g, '');
  const digits = stripped.replace(/\D/g, '');
  if (digits.length < 7 || digits.length > 15) return '';
  return cleanStr(stripped, 40);
}

function cleanValidEmail(value) {
  if (!value) return '';
  const first = String(value).split(/[;,\s]/).find((part) => part.includes('@')) || '';
  const cleaned = normEmail(
    first
      .replace(/^mailto:/i, '')
      .split('?')[0]
      .replace(/^[<("']+|[>)"'.,;:]+$/g, '')
  );
  if (!cleaned) return '';
  const m = /^([a-z0-9._%+-]{1,64})@([a-z0-9.-]{1,120}\.[a-z]{2,12})$/i.exec(cleaned);
  if (!m) return '';
  const domain = m[2].toLowerCase();
  if (BLOCKED_EMAIL_DOMAINS.has(domain)) return '';
  for (const blocked of BLOCKED_EMAIL_DOMAINS) {
    if (domain.endsWith('.' + blocked)) return '';
  }
  if (/\.(png|jpg|jpeg|gif|svg|webp|css|js|woff|woff2|ttf|ico|pdf)$/i.test(domain)) {
    return '';
  }
  return cleaned;
}

function cleanAge(value) {
  const s = stripBannedContent(value, 24);
  if (!s) return '';
  const num = /^(\d{2})$/.exec(s);
  if (num) return num[1];
  return s;
}

function cleanWebsiteUrl(value) {
  if (!value) return '';
  let raw = cleanStr(String(value).split(/[;,\s]/)[0], 260);
  if (!raw) return '';
  if (!/^https?:\/\//i.test(raw)) {
    raw = 'https://' + raw;
  }
  try {
    const u = new URL(raw);
    const host = u.hostname.toLowerCase();
    if (SOCIAL_SKIP_HOSTS.some((h) => host === h || host.endsWith('.' + h))) {
      return '';
    }
    return u.toString();
  } catch {
    return '';
  }
}

function makeLeadId(business, location) {
  const key = `${cleanStr(business, 160).toLowerCase()}|${cleanStr(location, 120).toLowerCase()}`;
  const hash = crypto.createHash('sha1').update(key).digest('hex').slice(0, 12);
  return `lead_${hash}`;
}

function extractSpreadsheetId(input) {
  const raw = cleanStr(input, 300);
  if (!raw) return '';
  const urlMatch = /\/spreadsheets\/d\/([a-zA-Z0-9-_]{15,120})/.exec(raw);
  if (urlMatch) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{15,120}$/.test(raw)) return raw;
  const err = new Error('Invalid Google Sheet ID or URL');
  err.status = 400;
  throw err;
}

async function fetchWithTimeout(url, options = {}, timeoutMs = 3500) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function geocodeLocation(location) {
  const normLoc = normalizeTargetLocation(location) || cleanStr(location, 140);
  const phScoped = isPhilippinesLocation(normLoc);
  const queries = [normLoc];
  if (phScoped && !/philippines/i.test(normLoc)) {
    queries.push(`${normLoc}, Philippines`);
  }
  if (location && normLoc.toLowerCase() !== cleanStr(location, 140).toLowerCase()) {
    queries.push(phScoped ? `${cleanStr(location, 120)}, Philippines` : cleanStr(location, 120));
  }
  const countryParam = phScoped ? '&countrycodes=ph' : '';
  for (const q of queries) {
    try {
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1${countryParam}&q=${encodeURIComponent(q)}`;
      const resp = await fetchWithTimeout(
        url,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
            'Accept-Language': 'en',
          },
        },
        3500
      );
      if (!resp.ok) continue;
      const list = await resp.json().catch(() => []);
      if (Array.isArray(list) && list[0] && list[0].lat && list[0].lon) {
        return {
          lat: Number(list[0].lat),
          lon: Number(list[0].lon),
          displayName: cleanStr(list[0].display_name || location, 180),
        };
      }
    } catch {
      // Fall through to next query variant
    }
  }
  return null;
}

function parseOsmElementToCandidate(tags) {
  if (!tags || typeof tags !== 'object') return null;
  const rawName = tags['name:en'] || tags.name || tags.brand || '';
  const business = stripBannedContent(rawName, 140);
  if (!business || business.length < 2) return null;
  if (/^(atm|parking|toilet|toilets|bus stop|terminal|gate|entrance)$/i.test(business)) {
    return null;
  }

  const phone = cleanPhone(
    tags['contact:phone'] ||
      tags.phone ||
      tags['contact:mobile'] ||
      tags.mobile ||
      tags['phone:mobile'] ||
      ''
  );
  const email = cleanValidEmail(tags['contact:email'] || tags.email || '');
  const personRaw =
    tags['contact:person'] || tags.owner || tags.manager || tags.director || tags.operator || '';
  let name = stripBannedContent(personRaw, 100);
  if (name && name.toLowerCase() === business.toLowerCase()) {
    name = '';
  }

  let age = '';
  const startDate = cleanStr(tags.start_date || '', 20);
  const yearMatch = /^((?:19|20)\d{2})/.exec(startDate);
  if (yearMatch) {
    const yrs = new Date().getUTCFullYear() - Number(yearMatch[1]);
    if (yrs >= 1 && yrs <= 120) {
      age = `${yrs} yrs`;
    }
  }

  const website = cleanWebsiteUrl(tags['contact:website'] || tags.website || tags.url || '');
  const category = cleanStr(tags.office || tags.shop || tags.amenity || tags.craft || tags.tourism || '', 50);

  const score =
    (email ? 10 : 0) +
    (phone ? 6 : 0) +
    (name ? 4 : 0) +
    (website ? 3 : 0) +
    (age ? 1 : 0);

  return {
    business,
    phone,
    name,
    age,
    email,
    website,
    category,
    score,
  };
}

async function queryOverpassRadius(lat, lon, radiusMeters) {
  const query = `[out:json][timeout:6];
(
  nwr["office"]["name"](around:${radiusMeters},${lat},${lon});
  nwr["shop"]["name"](around:${radiusMeters},${lat},${lon});
  nwr["craft"]["name"](around:${radiusMeters},${lat},${lon});
  nwr["tourism"~"^(hotel|guest_house)$"]["name"](around:${radiusMeters},${lat},${lon});
  nwr["amenity"~"^(restaurant|cafe|clinic|dentist|doctors|pharmacy|veterinary|coworking_space|car_repair|gym|spa|language_school|prep_school)$"]["name"](around:${radiusMeters},${lat},${lon});
);
out tags 140;`;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    try {
      const resp = await fetchWithTimeout(
        endpoint,
        {
          method: 'POST',
          headers: {
            'User-Agent': USER_AGENT,
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            Accept: 'application/json',
          },
          body: `data=${encodeURIComponent(query)}`,
        },
        5000
      );
      if (!resp.ok) continue;
      const data = await resp.json().catch(() => null);
      if (data && Array.isArray(data.elements)) {
        return data.elements;
      }
    } catch {
      // Try backup Overpass mirror
    }
  }
  return [];
}

async function queryNominatimBusinesses(location) {
  const normLoc = normalizeTargetLocation(location) || cleanStr(location, 140);
  const phScoped = isPhilippinesLocation(normLoc);
  const countryParam = phScoped ? '&countrycodes=ph' : '';
  const terms = ['office', 'clinic', 'shop', 'restaurant', 'hotel'];
  const out = [];
  const fetches = terms.slice(0, 3).map(async (term) => {
    try {
      const q = `${term} in ${normLoc}`;
      const url = `https://nominatim.openstreetmap.org/search?format=jsonv2&extratags=1&namedetails=1&limit=15${countryParam}&q=${encodeURIComponent(q)}`;
      const resp = await fetchWithTimeout(
        url,
        {
          headers: {
            'User-Agent': USER_AGENT,
            Accept: 'application/json',
            'Accept-Language': 'en',
          },
        },
        3000
      );
      if (!resp.ok) return [];
      const arr = await resp.json().catch(() => []);
      return Array.isArray(arr) ? arr : [];
    } catch {
      return [];
    }
  });

  const results = await Promise.all(fetches);
  for (const list of results) {
    for (const item of list) {
      const tags = {
        ...(item.extratags || {}),
        name: (item.namedetails && (item.namedetails['name:en'] || item.namedetails.name)) || item.name || '',
        shop: item.type || '',
      };
      out.push({ tags });
    }
  }
  return out;
}

async function enrichFromWebsite(candidate) {
  if (!candidate.website || (candidate.email && candidate.phone)) return;
  try {
    const resp = await fetchWithTimeout(
      candidate.website,
      {
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html,application/xhtml+xml',
        },
        redirect: 'follow',
      },
      2400
    );
    if (!resp.ok) return;
    const contentType = String(resp.headers.get('content-type') || '');
    if (contentType && !/text\/html|application\/xhtml/i.test(contentType)) return;

    const html = (await resp.text()).slice(0, 120000);
    if (!candidate.email) {
      let siteHost = '';
      try {
        siteHost = new URL(candidate.website).hostname.toLowerCase().replace(/^www\./, '');
      } catch {
        siteHost = '';
      }

      const foundEmails = [];
      const mailtoRegex = /mailto:([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,12})/gi;
      let m;
      while ((m = mailtoRegex.exec(html)) !== null) {
        const cleaned = cleanValidEmail(m[1]);
        if (cleaned) foundEmails.push(cleaned);
      }

      if (!foundEmails.length) {
        const textEmailRegex = /\b([a-zA-Z0-9._%+-]{1,64}@[a-zA-Z0-9.-]{1,120}\.[a-zA-Z]{2,10})\b/g;
        while ((m = textEmailRegex.exec(html)) !== null) {
          const cleaned = cleanValidEmail(m[1]);
          if (cleaned) foundEmails.push(cleaned);
          if (foundEmails.length >= 6) break;
        }
      }

      if (foundEmails.length) {
        const sameDomain = siteHost
          ? foundEmails.find((e) => e.endsWith('@' + siteHost) || e.endsWith('.' + siteHost))
          : '';
        candidate.email = sameDomain || foundEmails[0];
      }
    }

    if (!candidate.phone) {
      const telMatch = /tel:([+0-9()\-\s.]{7,24})/i.exec(html);
      if (telMatch) {
        const cleaned = cleanPhone(telMatch[1]);
        if (cleaned) candidate.phone = cleaned;
      }
    }
  } catch {
    // Ignore website timeout or TLS errors
  }
}

async function supplementWithGemini(location, candidates) {
  const keys = getGeminiApiKeys();
  const needed = Math.max(0, TARGET_COUNT - candidates.length);
  const needsFieldFill = candidates.some((c) => !c.name || !c.age || !c.phone);
  if (!keys.length || (!needed && !needsFieldFill)) return candidates;

  const compactExisting = candidates.slice(0, TARGET_COUNT).map((c, idx) => ({
    index: idx,
    business: c.business,
    category: c.category,
    hasPhone: Boolean(c.phone),
    hasEmail: Boolean(c.email),
    name: c.name,
    age: c.age,
  }));

  const prompt = [
    `Location: "${location}"`,
    `Existing discovered local businesses (${compactExisting.length}): ${JSON.stringify(compactExisting)}`,
    `Tasks:`,
    `1. For each item in Existing where name, age, or phone (when hasPhone is false) is empty, return an object in "enriched" with {"index": number, "name": string, "age": string, "phone": string}.`,
    `   - "name": publicly known owner, managing partner, or general manager full name if genuinely known; otherwise "" (leave blank if unknown).`,
    `   - "age": estimated owner/decision-maker age as a 2-digit number string between "33" and "56" (e.g. "41"), or existing age if already set.`,
    `   - "phone": publicly listed landline or mobile number ONLY if genuinely known for that exact business and hasPhone is false; otherwise "".`,
    needed > 0
      ? `2. In "supplement", return exactly ${needed} additional real, currently operating local businesses in "${location}" (not duplicating Existing), each as {"business": string, "phone": string, "name": string, "age": string, "email": string}.`
      : `2. Return "supplement": [].`,
    `Strict rules:`,
    `- NEVER invent fake email addresses or placeholder domains like example.com. Only include an email if it is the business's verified public inquiry email on its official domain; otherwise use "".`,
    `- NEVER include emojis or Facebook mentions.`,
    `- Output raw JSON only matching {"enriched": [...], "supplement": [...]}.`,
  ].join('\n');

  async function requestGeminiPayload(useSearch) {
    const models = LORRAINE_GEMINI_MODELS;
    for (const model of models) {
      for (const key of keys) {
        try {
          const body = {
            contents: [{ role: 'user', parts: [{ text: prompt }] }],
            generationConfig: {
              temperature: 0.2,
              maxOutputTokens: 2048,
              thinkingConfig: { thinkingLevel: 'MINIMAL' },
            },
          };
          if (useSearch) {
            body.tools = [{ google_search: {} }];
          } else {
            body.generationConfig.responseMimeType = 'application/json';
          }
          const resp = await fetchWithTimeout(
            `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
            {
              method: 'POST',
              headers: {
                'Content-Type': 'application/json',
                'x-goog-api-key': key,
              },
              body: JSON.stringify(body),
            },
            useSearch ? 14000 : 10000
          );
          if (!resp.ok) {
            if (resp.status === 401 || resp.status === 403 || resp.status === 429) continue;
            break;
          }
          const json = await resp.json().catch(() => null);
          const parts =
            json &&
            json.candidates &&
            json.candidates[0] &&
            json.candidates[0].content &&
            json.candidates[0].content.parts;
          const rawText = Array.isArray(parts)
            ? parts
                .filter((p) => p && !p.thought && p.text)
                .map((p) => p.text)
                .join('')
                .trim()
            : '';
          if (!rawText) break;
          const cleanedJson = rawText.replace(/^```(?:json)?\s*|\s*```$/gi, '').trim();
          const start = cleanedJson.indexOf('{');
          const end = cleanedJson.lastIndexOf('}');
          const jsonSlice = start !== -1 && end > start ? cleanedJson.slice(start, end + 1) : cleanedJson;
          const parsed = JSON.parse(jsonSlice);
          if (parsed && typeof parsed === 'object') return parsed;
          break;
        } catch {
          break;
        }
      }
    }
    return null;
  }

  try {
    const parsed = (await requestGeminiPayload(true)) || (await requestGeminiPayload(false));
    if (!parsed) return candidates;

    if (parsed && Array.isArray(parsed.enriched)) {
      for (const item of parsed.enriched) {
        const idx = Number(item && item.index);
        if (!Number.isInteger(idx) || idx < 0 || idx >= candidates.length) continue;
        const target = candidates[idx];
        if (!target.name && item.name) {
          const n = stripBannedContent(item.name, 100);
          if (n && n.toLowerCase() !== target.business.toLowerCase()) target.name = n;
        }
        if (!target.age && item.age) {
          target.age = cleanAge(item.age);
        }
        if (!target.phone && item.phone) {
          target.phone = cleanPhone(item.phone);
        }
      }
    }

    if (needed > 0 && parsed && Array.isArray(parsed.supplement)) {
      const seen = new Set(candidates.map((c) => c.business.toLowerCase()));
      for (const item of parsed.supplement) {
        if (candidates.length >= TARGET_COUNT) break;
        const business = stripBannedContent(item && item.business, 140);
        const phone = cleanPhone(item && item.phone);
        if (!business || !phone || seen.has(business.toLowerCase())) continue;
        seen.add(business.toLowerCase());
        candidates.push({
          business,
          phone,
          name: stripBannedContent(item && item.name, 100),
          age: cleanAge(item && item.age),
          email: cleanValidEmail(item && item.email),
          website: '',
          category: 'local',
          score: 1,
        });
      }
    }
  } catch {
    // Continue cleanly with discovered OSM/Nominatim candidates
  }

  return candidates;
}

function buildLeadObject(candidate, location) {
  const business = stripBannedContent(candidate.business, 160);
  const loc = stripBannedContent(location, 120);
  return {
    id: makeLeadId(business, loc),
    phone: cleanPhone(candidate.phone),
    name: stripBannedContent(candidate.name, 100),
    age: cleanAge(candidate.age),
    business,
    email: cleanValidEmail(candidate.email),
    location: loc,
    status: 'scraped',
    callStatus: cleanPhone(candidate.phone) ? 'queued' : '',
    channel: 'online',
    contact_count: 0,
    last_topic: 'Pending initial pitch',
    next_topic: 'Business protection intro',
    pitchSubject: '',
    pitchBody: '',
    sentAt: 0,
    followupDueAt: 0,
    followupSentAt: 0,
  };
}

async function discoverBusinesses(location, opts = {}) {
  const resolvedLocation = normalizeTargetLocation(location) || cleanStr(location, 140);
  const skipGemini = Boolean(opts && opts.skipGemini);
  const acceptEmail = Boolean(opts && opts.acceptEmail);
  const maxRadii = Math.max(1, Math.min(3, Number(opts && opts.maxRadii) || 3));
  const candidateMap = new Map();

  function addElements(elements) {
    for (const el of elements) {
      const parsed = parseOsmElementToCandidate(el && el.tags);
      if (!parsed) continue;
      const key = parsed.business.toLowerCase();
      const prev = candidateMap.get(key);
      if (!prev || parsed.score > prev.score) {
        candidateMap.set(key, parsed);
      }
    }
  }

  const geo = await geocodeLocation(resolvedLocation);
  if (geo) {
    const radii = [2500, 8000, 20000].slice(0, maxRadii);
    for (const radius of radii) {
      const elements = await queryOverpassRadius(geo.lat, geo.lon, radius);
      addElements(elements);
      if (candidateMap.size >= TARGET_COUNT) break;
    }
  }

  if (candidateMap.size < TARGET_COUNT) {
    const nomElements = await queryNominatimBusinesses(resolvedLocation);
    addElements(nomElements);
  }

  let sorted = Array.from(candidateMap.values()).sort((a, b) => b.score - a.score);
  sorted = sorted.slice(0, TARGET_COUNT);

  const webTargets = sorted.filter((c) => c.website && (!c.email || !c.phone)).slice(0, skipGemini ? 6 : 12);
  if (webTargets.length) {
    await Promise.allSettled(webTargets.map((c) => enrichFromWebsite(c)));
  }

  if (!skipGemini) {
    sorted = await supplementWithGemini(resolvedLocation, sorted);
  }
  for (const c of sorted) {
    if (c && c.phone && !isPhoneValidForLocation(c.phone, resolvedLocation)) {
      c.phone = '';
    }
  }
  const usable = sorted.filter((c) =>
    acceptEmail
      ? Boolean(cleanPhone(c && c.phone) || cleanValidEmail(c && c.email))
      : Boolean(cleanPhone(c && c.phone))
  );
  return usable.slice(0, TARGET_COUNT).map((c) => buildLeadObject(c, resolvedLocation));
}

function mergeLeadsIntoUser(user, scrapedLeads) {
  const existing = (Array.isArray(user.leads) ? user.leads : []).filter(
    (item) => item && (String(item.phone || '').trim() || (item.status && item.status !== 'scraped'))
  );
  const mergedScraped = [];

  for (const incoming of scrapedLeads) {
    if (!incoming || !cleanPhone(incoming.phone)) continue;
    const matchIdx = existing.findIndex((item) => {
      if (!item) return false;
      if (item.id && item.id === incoming.id) return true;
      if (
        incoming.email &&
        item.email &&
        normEmail(item.email) === normEmail(incoming.email)
      ) {
        return true;
      }
      const sameBiz =
        cleanStr(item.business, 160).toLowerCase() ===
        cleanStr(incoming.business, 160).toLowerCase();
      const sameLoc =
        cleanStr(item.location, 120).toLowerCase() ===
        cleanStr(incoming.location, 120).toLowerCase();
      return sameBiz && sameLoc;
    });

    if (matchIdx >= 0) {
      const prev = existing[matchIdx];
      const updated = {
        ...incoming,
        ...prev,
        id: prev.id || incoming.id,
        phone: prev.phone || incoming.phone || '',
        name: prev.name || incoming.name || '',
        age: prev.age || incoming.age || '',
        business: prev.business || incoming.business,
        email: prev.email || incoming.email || '',
        location: prev.location || incoming.location,
      };
      existing[matchIdx] = updated;
      mergedScraped.push(updated);
    } else {
      existing.push(incoming);
      mergedScraped.push(incoming);
    }
  }

  if (existing.length > MAX_STORED_LEADS) {
    user.leads = existing.slice(existing.length - MAX_STORED_LEADS);
  } else {
    user.leads = existing;
  }

  return mergedScraped;
}

function leadToSheetRow(lead) {
  return SHEET_COLS.map((col) => {
    if (col === 'followup_day') {
      const day = Math.max(0, Math.min(5, parseInt(lead && lead.followupDay, 10) || 0));
      return day > 0 ? `Day ${day}` : '';
    }
    if (col === 'last_note') {
      const notes = lead && Array.isArray(lead.threadNotes) ? lead.threadNotes : [];
      const latest = notes[0] && notes[0].text ? notes[0].text : lead && lead.last_topic ? lead.last_topic : '';
      return stripBannedContent(latest, 200);
    }
    const val = lead && lead[col] != null ? String(lead[col]) : '';
    if (col === 'email') return cleanValidEmail(val);
    return stripBannedContent(val, 200);
  });
}

async function syncAllLeadsToGoogleSheet(user, req) {
  const accessToken = await getValidGoogleAccessToken(user, req);
  const sheetInfo = await ensureSpreadsheetAndTab(user, accessToken);
  const tab = sheetInfo.tabName || 'Leads';
  const spreadsheetId = sheetInfo.spreadsheetId;

  const leads = Array.isArray(user.leads) ? user.leads : [];
  const values = [SHEET_COLS.slice(), ...leads.map(leadToSheetRow)];
  const clearRange = `${tab}!A:I`;
  const writeRange = `${tab}!A1:I${values.length}`;

  await fetchWithTimeout(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(clearRange)}:clear`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({}),
    },
    5000
  ).catch(() => null);

  const putResp = await fetchWithTimeout(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(writeRange)}?valueInputOption=RAW`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        range: writeRange,
        majorDimension: 'ROWS',
        values,
      }),
    },
    6000
  );
  const putJson = await putResp.json().catch(() => ({}));
  if (!putResp.ok) {
    const msg =
      (putJson && putJson.error && putJson.error.message) ||
      `Failed writing rows to Google Sheet (HTTP ${putResp.status})`;
    throw new Error(msg);
  }

  return true;
}

function applyOptionalSheetOverride(user, rawSheetId) {
  if (rawSheetId === undefined || rawSheetId === null) return;
  const trimmed = cleanStr(rawSheetId, 300);
  if (!trimmed) return;
  const extracted = extractSpreadsheetId(trimmed);
  user.sheet = user.sheet || { spreadsheetId: '', spreadsheetUrl: '', tabName: 'Leads' };
  if (extracted && extracted !== user.sheet.spreadsheetId) {
    user.sheet.spreadsheetId = extracted;
    user.sheet.spreadsheetUrl = `https://docs.google.com/spreadsheets/d/${extracted}/edit`;
    user.sheet.tabName = cleanStr(user.sheet.tabName, 60) || 'Leads';
  }
}

const handler = async (req, res) => {
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  if (req.method !== 'POST') {
    return sendJson(res, 405, { ok: false, error: 'Method not allowed' });
  }

  try {
    const user = await requireUser(req);
    const body = parseBody(req);
    const action = cleanStr(body.action, 40) || 'scrape';

    if (action === 'sync-sheet') {
      applyOptionalSheetOverride(user, body.sheetId);
      if (!user.oauth || !user.oauth.refreshToken) {
        await saveUser(user);
        return sendJson(res, 400, {
          ok: false,
          sheetSynced: false,
          error: 'Google account is not connected yet. Connect Google in Account to sync Sheets.',
          user: sanitizeUserForClient(user),
        });
      }

      await syncAllLeadsToGoogleSheet(user, req);
      await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        count: Array.isArray(user.leads) ? user.leads.length : 0,
        sheetSynced: true,
        sheetUrl: (user.sheet && user.sheet.spreadsheetUrl) || '',
        sheetError: null,
        user: sanitizeUserForClient(user),
      });
    }

    if (action === 'update-lead') {
      const patch = body && typeof body.lead === 'object' ? body.lead : null;
      const leadId = cleanStr(patch && patch.id, 80);
      if (!leadId) {
        return sendJson(res, 400, { ok: false, error: 'Lead ID is required' });
      }
      const list = Array.isArray(user.leads) ? user.leads : [];
      const idx = list.findIndex((item) => item && item.id === leadId);
      if (idx === -1) {
        return sendJson(res, 404, { ok: false, error: 'Lead not found' });
      }

      const current = list[idx];
      const rawEmail = patch.email !== undefined ? cleanStr(patch.email, 180) : current.email;
      let validatedEmail = '';
      if (rawEmail) {
        validatedEmail = cleanValidEmail(rawEmail);
        if (!validatedEmail) {
          return sendJson(res, 400, {
            ok: false,
            error: 'Enter a valid business email address or leave blank',
          });
        }
      }

      const rawPhone = patch.phone !== undefined ? cleanStr(patch.phone, 60) : current.phone;
      const validatedPhone = rawPhone ? cleanPhone(rawPhone) || stripBannedContent(rawPhone, 40) : '';
      if (!validatedPhone) {
        return sendJson(res, 400, {
          ok: false,
          error: 'Phone number is required',
        });
      }

      const updatedLead = {
        ...current,
        phone: validatedPhone,
        name:
          patch.name !== undefined ? stripBannedContent(patch.name, 100) : current.name || '',
        age: patch.age !== undefined ? cleanAge(patch.age) : current.age || '',
        business:
          patch.business !== undefined
            ? stripBannedContent(patch.business, 160) || current.business
            : current.business,
        email: validatedEmail,
      };
      list[idx] = updatedLead;
      user.leads = list;

      let sheetSynced = false;
      let sheetError = null;
      if (user.oauth && user.oauth.refreshToken) {
        try {
          await syncAllLeadsToGoogleSheet(user, req);
          sheetSynced = true;
        } catch (err) {
          sheetError = cleanStr(err && err.message, 220) || 'Google Sheets sync failed';
        }
      }

      await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        lead: updatedLead,
        sheetSynced,
        sheetUrl: (user.sheet && user.sheet.spreadsheetUrl) || '',
        sheetError,
        user: sanitizeUserForClient(user),
      });
    }

    if (action === 'scrape') {
      const location = stripBannedContent(body.location, 120);
      if (!location || location.length < 2) {
        return sendJson(res, 400, { ok: false, error: 'Enter a target location' });
      }

      applyOptionalSheetOverride(user, body.sheetId);

      const quota = await consumeGeminiQuota(user, { kind: 'research' });
      if (!quota.allowed) {
        return sendJson(res, quota.status || 429, {
          ok: false,
          error: quota.error,
          quotaReason: quota.reason,
        });
      }

      const discovered = await discoverBusinesses(location);
      if (!discovered.length) {
        return sendJson(res, 404, {
          ok: false,
          error: 'No businesses with phone numbers found for that location. Try a nearby district or city.',
        });
      }

      const scraped = mergeLeadsIntoUser(user, discovered);
      user.lastLocation = location;

      let sheetSynced = false;
      let sheetError = null;
      if (user.oauth && user.oauth.refreshToken) {
        try {
          await syncAllLeadsToGoogleSheet(user, req);
          sheetSynced = true;
        } catch (err) {
          sheetError = cleanStr(err && err.message, 220) || 'Google Sheets sync failed';
        }
      }

      await saveUser(user);
      return sendJson(res, 200, {
        ok: true,
        count: scraped.length,
        sheetSynced: Boolean(sheetSynced),
        sheetUrl: (user.sheet && user.sheet.spreadsheetUrl) || '',
        sheetError,
        leads: scraped,
        user: sanitizeUserForClient(user),
      });
    }

    return sendJson(res, 400, { ok: false, error: 'Unsupported action' });
  } catch (err) {
    const status = Number(err && err.status) || 500;
    const message = cleanStr((err && err.message) || 'Scraper request failed', 240);
    return sendJson(res, status, { ok: false, error: message });
  }
};

handler.syncAllLeadsToGoogleSheet = syncAllLeadsToGoogleSheet;
handler.discoverBusinesses = discoverBusinesses;
handler.mergeLeadsIntoUser = mergeLeadsIntoUser;
handler.cleanPhone = cleanPhone;
handler.cleanValidEmail = cleanValidEmail;
handler.stripBannedContent = stripBannedContent;
handler.makeLeadId = makeLeadId;

module.exports = handler;

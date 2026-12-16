const {
  getRedisConfig,
  redis,
  manilaDayKey,
  normEmail,
} = require('../lorraine-core');

const RPM_PREFIX = 'lorraine:gem:rpm:v1:';
const USER_DAY_PREFIX = 'lorraine:gem:day:v1:';
const USER_RES_DAY_PREFIX = 'lorraine:gem:res:day:v1:';
const USER_RES_TRIAL_PREFIX = 'lorraine:gem:res:trial:v1:';
const GLOBAL_DAY_PREFIX = 'lorraine:gem:global:day:v1:';

function parseIntEnv(name, fallback, min = 1, max = 100000) {
  const raw = Number(process.env[name]);
  if (!Number.isFinite(raw) || raw <= 0) return fallback;
  return Math.max(min, Math.min(max, Math.floor(raw)));
}

const DEFAULT_OWNER_EMAILS = ['kmnnt77@gmail.com', 'gc.creatorofficial@gmail.com'];

const SPECIAL_USER_OVERRIDES = {
  'artistonthejob@gmail.com': {
    dailyGeminiCalls: 25,
    dailyResearch: 20,
    trialResearch: 200,
    rpm: 6,
    dailyVoipCalls: 25,
  },
};

function getSpecialUserOverride(user) {
  const email = normEmail(user && user.email);
  if (email && SPECIAL_USER_OVERRIDES[email]) return SPECIAL_USER_OVERRIDES[email];
  const googleEmail = normEmail(user && user.oauth && user.oauth.googleEmail);
  if (googleEmail && SPECIAL_USER_OVERRIDES[googleEmail]) return SPECIAL_USER_OVERRIDES[googleEmail];
  return null;
}

function getOwnerEmails() {
  const fromEnv = String(process.env.LORRAINE_OWNER_EMAILS || '')
    .split(',')
    .map((s) => normEmail(s))
    .filter(Boolean);
  return Array.from(new Set([...DEFAULT_OWNER_EMAILS, ...fromEnv]));
}

function isOwnerUser(user) {
  if (user && user.isAdminAccount && normEmail(user.email) === 'admin@lorraine.local') return true;
  const owners = getOwnerEmails();
  const email = normEmail(user && user.email);
  if (email && owners.includes(email)) return true;
  const googleEmail = normEmail(user && user.oauth && user.oauth.googleEmail);
  return Boolean(googleEmail && owners.includes(googleEmail));
}

function getBetaLimits() {
  return {
    dailyResearch: parseIntEnv('LORRAINE_BETA_DAILY_RESEARCH_LIMIT', 5, 1, 500),
    trialResearch: parseIntEnv('LORRAINE_BETA_TRIAL_RESEARCH_LIMIT', 20, 1, 2000),
    dailyGeminiCalls: parseIntEnv('LORRAINE_BETA_DAILY_GEMINI_LIMIT', 6, 1, 1000),
    rpm: parseIntEnv('LORRAINE_BETA_RPM_LIMIT', 3, 1, 60),
    maxLeadsPerRun: parseIntEnv('LORRAINE_BETA_MAX_LEADS_PER_RUN', 5, 1, 15),
    maxModelAttempts: parseIntEnv('LORRAINE_BETA_MAX_MODEL_ATTEMPTS', 2, 1, 5),
    globalDailyGeminiCalls: parseIntEnv('LORRAINE_GEMINI_GLOBAL_DAILY_LIMIT', 150, 10, 10000),
  };
}

function getUserLimits(user) {
  const base = getBetaLimits();
  const override = getSpecialUserOverride(user);
  if (!override) return { ...base, dailyVoipCalls: 0, isSpecialUser: false };
  return {
    ...base,
    dailyResearch: Math.max(base.dailyResearch, Number(override.dailyResearch) || 0),
    trialResearch: Math.max(base.trialResearch, Number(override.trialResearch) || 0),
    dailyGeminiCalls: Math.max(base.dailyGeminiCalls, Number(override.dailyGeminiCalls) || 0),
    rpm: Math.max(base.rpm, Number(override.rpm) || 0),
    dailyVoipCalls: Math.max(0, Number(override.dailyVoipCalls) || 0),
    isSpecialUser: true,
  };
}

async function incrWithExpiry(key, ttlSec) {
  const next = Number(await redis(['INCR', key])) || 0;
  if (next === 1) {
    await redis(['EXPIRE', key, String(ttlSec)]).catch(() => null);
  }
  return next;
}

async function safeDecr(key) {
  await redis(['DECR', key]).catch(() => null);
}

async function getGeminiQuotaStatus(user) {
  const limits = getUserLimits(user);
  const owner = isOwnerUser(user);
  const email = normEmail(user && user.email);
  if (owner) {
    return {
      isOwner: true,
      dailyResearchLimit: null,
      dailyResearchUsed: 0,
      trialResearchLimit: null,
      trialResearchUsed: 0,
      dailyGeminiLimit: null,
      dailyGeminiUsed: 0,
      maxLeadsPerRun: 15,
      maxModelAttempts: 5,
    };
  }

  const dbCfg = getRedisConfig();
  if (!dbCfg.configured || !email) {
    return {
      isOwner: false,
      dailyResearchLimit: limits.dailyResearch,
      dailyResearchUsed: 0,
      trialResearchLimit: limits.trialResearch,
      trialResearchUsed: 0,
      dailyGeminiLimit: limits.dailyGeminiCalls,
      dailyGeminiUsed: 0,
      maxLeadsPerRun: limits.maxLeadsPerRun,
      maxModelAttempts: limits.maxModelAttempts,
    };
  }

  const dayKey = manilaDayKey();
  const [resDayRaw, resTrialRaw, gemDayRaw] = await Promise.all([
    redis(['GET', `${USER_RES_DAY_PREFIX}${email}:${dayKey}`]).catch(() => 0),
    redis(['GET', `${USER_RES_TRIAL_PREFIX}${email}`]).catch(() => 0),
    redis(['GET', `${USER_DAY_PREFIX}${email}:${dayKey}`]).catch(() => 0),
  ]);

  return {
    isOwner: false,
    dailyResearchLimit: limits.dailyResearch,
    dailyResearchUsed: Math.max(0, Number(resDayRaw) || 0),
    trialResearchLimit: limits.trialResearch,
    trialResearchUsed: Math.max(0, Number(resTrialRaw) || 0),
    dailyGeminiLimit: limits.dailyGeminiCalls,
    dailyGeminiUsed: Math.max(0, Number(gemDayRaw) || 0),
    maxLeadsPerRun: limits.maxLeadsPerRun,
    maxModelAttempts: limits.maxModelAttempts,
  };
}

/**
 * Atomically checks and consumes Gemini API quota for a user.
 * @param {object} user
 * @param {{ kind?: 'research' | 'pitches' | 'categorize' }} opts
 */
async function consumeGeminiQuota(user, opts = {}) {
  const kind = (opts && opts.kind) || 'research';
  const isResearch = kind === 'research';
  const limits = getUserLimits(user);

  if (isOwnerUser(user)) {
    return {
      allowed: true,
      isOwner: true,
      maxLeadsPerRun: 15,
      maxModelAttempts: 5,
    };
  }

  const email = normEmail(user && user.email);
  const dbCfg = getRedisConfig();
  if (!dbCfg.configured || !email) {
    return {
      allowed: true,
      isOwner: false,
      maxLeadsPerRun: limits.maxLeadsPerRun,
      maxModelAttempts: limits.maxModelAttempts,
    };
  }

  const now = Date.now();
  const dayKey = manilaDayKey(now);
  const minuteBucket = Math.floor(now / 60000);

  const rpmKey = `${RPM_PREFIX}${email}:${minuteBucket}`;
  const userDayKey = `${USER_DAY_PREFIX}${email}:${dayKey}`;
  const globalDayKey = `${GLOBAL_DAY_PREFIX}${dayKey}`;
  const resDayKey = `${USER_RES_DAY_PREFIX}${email}:${dayKey}`;
  const resTrialKey = `${USER_RES_TRIAL_PREFIX}${email}`;

  // 1. Per-minute burst guard
  const rpmCount = await incrWithExpiry(rpmKey, 90);
  if (rpmCount > limits.rpm) {
    await safeDecr(rpmKey);
    return {
      allowed: false,
      status: 429,
      reason: 'rpm',
      error: `Too many requests. Wait a minute before running again (max ${limits.rpm}/min).`,
      maxLeadsPerRun: limits.maxLeadsPerRun,
      maxModelAttempts: limits.maxModelAttempts,
    };
  }

  // 2. Global daily safety circuit breaker across all beta users
  const globalCount = await incrWithExpiry(globalDayKey, 48 * 3600);
  if (globalCount > limits.globalDailyGeminiCalls) {
    await safeDecr(globalDayKey);
    await safeDecr(rpmKey);
    return {
      allowed: false,
      status: 429,
      reason: 'global_daily',
      error: 'Daily beta capacity reached. Please try again tomorrow.',
      maxLeadsPerRun: limits.maxLeadsPerRun,
      maxModelAttempts: limits.maxModelAttempts,
    };
  }

  // 3. Per-user daily total Gemini calls
  const userDayCount = await incrWithExpiry(userDayKey, 48 * 3600);
  if (userDayCount > limits.dailyGeminiCalls) {
    await safeDecr(userDayKey);
    await safeDecr(globalDayKey);
    await safeDecr(rpmKey);
    return {
      allowed: false,
      status: 429,
      reason: 'user_daily_gemini',
      error: `Daily limit reached (${limits.dailyGeminiCalls}/${limits.dailyGeminiCalls} calls today). Resets tomorrow.`,
      maxLeadsPerRun: limits.maxLeadsPerRun,
      maxModelAttempts: limits.maxModelAttempts,
    };
  }

  // 4. Per-user research/discovery limits (daily + 7-day trial total)
  if (isResearch) {
    const resDayCount = await incrWithExpiry(resDayKey, 48 * 3600);
    if (resDayCount > limits.dailyResearch) {
      await safeDecr(resDayKey);
      await safeDecr(userDayKey);
      await safeDecr(globalDayKey);
      await safeDecr(rpmKey);
      return {
        allowed: false,
        status: 429,
        reason: 'user_daily_research',
        error: `Daily research limit reached (${limits.dailyResearch}/${limits.dailyResearch} runs today). Resets tomorrow.`,
        maxLeadsPerRun: limits.maxLeadsPerRun,
        maxModelAttempts: limits.maxModelAttempts,
      };
    }

    const resTrialCount = await incrWithExpiry(resTrialKey, 30 * 86400);
    if (resTrialCount > limits.trialResearch) {
      await safeDecr(resTrialKey);
      await safeDecr(resDayKey);
      await safeDecr(userDayKey);
      await safeDecr(globalDayKey);
      await safeDecr(rpmKey);
      return {
        allowed: false,
        status: 429,
        reason: 'user_trial_research',
        error: `Beta trial research limit reached (${limits.trialResearch}/${limits.trialResearch} runs). Contact Flicker App Store to upgrade.`,
        maxLeadsPerRun: limits.maxLeadsPerRun,
        maxModelAttempts: limits.maxModelAttempts,
      };
    }
  }

  return {
    allowed: true,
    isOwner: false,
    maxLeadsPerRun: limits.maxLeadsPerRun,
    maxModelAttempts: limits.maxModelAttempts,
  };
}

module.exports = {
  isOwnerUser,
  getBetaLimits,
  getUserLimits,
  getGeminiQuotaStatus,
  consumeGeminiQuota,
};

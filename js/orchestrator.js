(function (global) {
  'use strict';

  // Orchestrator ($ORC): all persistent state lives in cloud Redis KV and ephemeral memory.
  var state = {
    loading: true,
    trialUnlocked: false,
    forceInviteGate: false,
    trialExpired: false,
    trialRemainingMs: 0,
    trialBusy: false,
    dbConfigured: true,
    oauthConfigured: false,
    authenticated: false,
    user: null,
    activeView: 'chat', // 'chat' | 'filters' | 'the_leads' | 'for_follow_up' | 'ice_clients' | 'account'
    running: false,
    baking: false,
    radial: global.LorraineRadial ? global.LorraineRadial.createState() : null,
    filterGroups: [],
    focusedGroupId: '',
    stream: [],
    queue: [],
    queueIndex: 0,
    activeOutreach: null,
    callStartedAt: 0,
    transcriptText: '',
    micListening: false,
    clones: {},
    reminders: [],
    calReminders: [],
    searchQuery: '',
    expandedLeadId: '',
    batchBusy: false,
    requestedTier: '',
    requestedAdmin: false,
    isAdmin: false,
    slotPanel: null,
    voipBusy: false,
  };

  var TIER_LABELS = {
    t1_basic: 'tens',
    t2_pro: 'hundreds',
    t3_enterprise: 'thousands',
    t4_millions: 'millions · 2x',
  };

  function normalizeClientTier(raw) {
    var k = String(raw || '').trim().toLowerCase();
    if (k === 't2_pro' || k === 'pro' || k === 'hundreds' || k === 't2') return 't2_pro';
    if (k === 't3_enterprise' || k === 'enterprise' || k === 'thousands' || k === 't3') return 't3_enterprise';
    if (k === 't4_millions' || k === 'millions' || k === 't4') return 't4_millions';
    if (k === 't1_basic' || k === 'basic' || k === 'tens' || k === 't1') return 't1_basic';
    return '';
  }

  function getUserTierId(user) {
    return (user && user.entitlements && user.entitlements.id) || (user && user.tier) || 't1_basic';
  }

  function getTierLabel(tierId) {
    return TIER_LABELS[tierId] || 'tens';
  }

  function isProOrHigher(user) {
    var ent = (user && user.entitlements) || {};
    var tierId = getUserTierId(user);
    return Boolean(ent.autoCallOnRun || tierId === 't2_pro' || tierId === 't3_enterprise' || tierId === 't4_millions');
  }

  var noticeTimer = null;
  var reminderTimer = null;

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function el(id) {
    return document.getElementById(id);
  }

  function setNotice(msg, isError) {
    var bar = el('noticeBar');
    if (!bar) return;
    if (noticeTimer) {
      clearTimeout(noticeTimer);
      noticeTimer = null;
    }
    if (!msg) {
      bar.classList.add('hidden');
      bar.classList.remove('is-error');
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML =
      '<span>' + esc(msg) + '</span>' +
      '<button type="button" class="lor-notice-link" id="lorNoticeDismiss">Dismiss</button>';
    bar.classList.toggle('is-error', Boolean(isError));
    bar.classList.remove('hidden');
    var btn = el('lorNoticeDismiss');
    if (btn) btn.addEventListener('click', function () { setNotice('', false); });
    if (!isError) {
      noticeTimer = setTimeout(function () { setNotice('', false); }, 4000);
    }
  }

  function filterBucketLeads(bucket) {
    var leads = (state.user && Array.isArray(state.user.leads)) ? state.user.leads : [];
    if (bucket === 'the_leads') return leads;
    return leads.filter(function (l) {
      if (!l || typeof l !== 'object') return false;
      var b = String(l.bucket || '').toLowerCase();
      var cat = String(l.leadCategory || '').toLowerCase();
      if (bucket === 'for_follow_up') {
        if (b === 'follow_up') return true;
        return !b && (cat === 'hot' || cat === 'warm' || l.status === 'followup' || l.status === 'booked');
      }
      if (bucket === 'successful_appointments') {
        return b === 'appointments';
      }
      if (bucket === 'hot_clients') {
        if (b === 'hot') return true;
        return !b && cat === 'hot';
      }
      if (bucket === 'warm_clients') {
        if (b === 'warm') return true;
        return !b && cat === 'warm';
      }
      if (bucket === 'ice_clients') {
        if (b === 'ice') return true;
        return !b && (cat === 'ice' || cat === 'cold');
      }
      return false;
    });
  }

  function updateChrome() {
    var sidebar = el('leftNav');
    var composer = el('composerWrap');
    var openBtn = el('openSidebarBtn');
    var viewTitle = el('viewTitle');
    var liveBadge = el('liveRunBadge');
    var stopBtn = el('stopRunBtn');
    var tierPill = el('tierPillBtn');
    var accountDot = el('accountDot');
    var accountLabel = el('accountLabel');
    var reminderBar = el('dayReminderBar');

    var ready = Boolean(state.trialUnlocked && !state.forceInviteGate && state.authenticated && state.user);

    if (sidebar) sidebar.classList.toggle('hidden', !ready);
    if (openBtn) openBtn.classList.toggle('hidden', !ready);
    if (composer) composer.classList.toggle('hidden', !ready || state.activeView !== 'chat' || state.baking);

    var titles = {
      chat: 'Lorraine',
      filters: 'Leads',
      the_leads: 'The Leads',
      for_follow_up: 'Decision Board',
      successful_appointments: 'Successful Appointments',
      hot_clients: 'Hot Clients',
      warm_clients: 'Warm Clients',
      ice_clients: 'Cold Clients',
      sleep_mode: 'Work While You (Sleep Mode)',
      clones: 'Clones',
      account: 'Account',
    };
    if (viewTitle) viewTitle.textContent = titles[state.activeView] || 'Lorraine';

    if (liveBadge) liveBadge.classList.toggle('hidden', !state.running);
    if (stopBtn) stopBtn.classList.toggle('hidden', !state.running);

    if (ready) {
      var leadsCount = filterBucketLeads('the_leads').length;
      var followCount = filterBucketLeads('for_follow_up').length;
      var apptCount = filterBucketLeads('successful_appointments').length;
      var hotCount = filterBucketLeads('hot_clients').length;
      var warmCount = filterBucketLeads('warm_clients').length;
      var iceCount = filterBucketLeads('ice_clients').length;
      if (el('countFilters')) el('countFilters').textContent = String((state.filterGroups || []).length);
      if (el('countLeads')) el('countLeads').textContent = String(leadsCount);
      if (el('countFollowUp')) el('countFollowUp').textContent = String(followCount);
      if (el('countSuccessfulAppointments')) el('countSuccessfulAppointments').textContent = String(apptCount);
      if (el('countHot')) el('countHot').textContent = String(hotCount);
      if (el('countWarm')) el('countWarm').textContent = String(warmCount);
      if (el('countIce')) el('countIce').textContent = String(iceCount);

      document.querySelectorAll('.lor-nav-item').forEach(function (btn) {
        btn.classList.toggle('is-active', btn.getAttribute('data-nav') === state.activeView);
      });

      var tierId = getUserTierId(state.user);
      var isMillions = global.LorraineW5 && global.LorraineW5.isMillionsEnabled(state.user);
      if (tierPill) tierPill.textContent = getTierLabel(tierId);
      var clonesLockIcon = el('clonesLockIcon');
      if (clonesLockIcon) clonesLockIcon.classList.toggle('hidden', Boolean(isMillions));

      var oauthOk = Boolean(state.user && state.user.oauth && state.user.oauth.connected);
      if (accountDot) accountDot.classList.toggle('is-on', oauthOk);
      if (accountLabel) accountLabel.textContent = (state.user && state.user.name) || 'Account';
    }

    if (reminderBar) {
      var ent = (state.user && state.user.entitlements) || {};
      var dayOnly = Boolean(ent.dayOfReminderOnly);
      if (ready && state.reminders.length > 0) {
        var first = state.reminders[0];
        var extra = state.reminders.length > 1 ? ' (+' + (state.reminders.length - 1) + ' more today)' : '';
        reminderBar.innerHTML =
          '<span><strong>Today Video Call:</strong> ' + esc(first.clientName) + ' at ' + esc(first.timeLabel) + esc(extra) + '</span>' +
          (first.googleHtmlLink
            ? '<a class="lor-notice-link" href="' + esc(first.googleHtmlLink) + '" target="_blank" rel="noopener">Open Event</a>'
            : '');
        reminderBar.classList.remove('hidden');
      } else if (ready && !dayOnly && ent.calAi && state.calReminders.length > 0) {
        var nextAlert = state.calReminders[0];
        reminderBar.innerHTML =
          '<span><strong>Upcoming Meeting:</strong> ' + esc(nextAlert.clientName || 'Client') + ' at ' + esc(nextAlert.timeLabel || '') + '</span>' +
          '<button type="button" class="lor-notice-link" id="lorOpenPitchAlertBtn" data-pitch-lead="' + esc(nextAlert.leadId || '') + '">Open Pitch</button>';
        reminderBar.classList.remove('hidden');
        var pitchAlertBtn = el('lorOpenPitchAlertBtn');
        if (pitchAlertBtn) {
          pitchAlertBtn.addEventListener('click', function () {
            var lid = pitchAlertBtn.getAttribute('data-pitch-lead') || '';
            state.activeView = 'for_follow_up';
            if (lid) state.expandedLeadId = lid;
            render();
          });
        }
      } else {
        reminderBar.classList.add('hidden');
        reminderBar.innerHTML = '';
      }
    }
  }

  function closeMobileSidebar() {
    var sidebar = el('leftNav');
    var backdrop = el('sidebarBackdrop');
    if (sidebar) sidebar.classList.remove('is-open');
    if (backdrop) backdrop.classList.add('hidden');
  }

  function openMobileSidebar() {
    var sidebar = el('leftNav');
    var backdrop = el('sidebarBackdrop');
    if (sidebar) sidebar.classList.add('is-open');
    if (backdrop) backdrop.classList.remove('hidden');
  }

  function appendStreamItem(item) {
    state.stream.push(item);
    if (state.stream.length > 40) {
      state.stream = state.stream.slice(state.stream.length - 40);
    }
    if (state.activeView === 'chat') {
      render();
      var stage = el('mainStage');
      if (stage) stage.scrollTop = stage.scrollHeight;
    }
  }

  function updateTranscriptDom(text, listening) {
    state.transcriptText = text;
    state.micListening = listening;
    var log = el('lorTranscriptLog');
    if (log) {
      log.textContent = text || 'Waiting for speech or call notes...';
      log.scrollTop = log.scrollHeight;
    }
    var badge = el('lorMicBadge');
    if (badge) {
      badge.textContent = listening ? 'Listening' : 'Manual / Ready';
      badge.classList.toggle('is-live', Boolean(listening));
    }
  }

  function refreshReminders() {
    if (!state.authenticated || !global.LorraineW5) return;
    global.LorraineW5.checkDayOfReminders(function (list) {
      state.reminders = list || [];
      updateChrome();
    });
    var ent = (state.user && state.user.entitlements) || {};
    if (ent.calAi && !ent.dayOfReminderOnly) {
      fetch('/api/lorraine/calendar?op=reminders', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      })
        .then(function (r) { return r.json().catch(function () { return {}; }); })
        .then(function (data) {
          if (data && data.ok) {
            state.calReminders = Array.isArray(data.alerts) ? data.alerts : [];
            updateChrome();
          }
        })
        .catch(function () {});
    }
  }

  function isPhLocationClient(loc) {
    var s = String(loc || '').trim();
    if (!s) return false;
    if (/\b(?:portugal|spain|france|uk|usa|united states|canada|australia|singapore|malaysia|japan|india)\b/i.test(s)) {
      return false;
    }
    return /\b(?:philippines|metro\s+manila|manila|bgc|bonifacio\s+global\s+city|makati|ortigas|taguig|pasig|quezon\s+city|mandaluyong|pasay|alabang|muntinlupa|cebu|davao|iloilo|baguio)\b/i.test(s);
  }

  function isForeignNumberForPhLead(phone, loc) {
    if (!isPhLocationClient(loc)) return false;
    var p = String(phone || '').trim();
    return p.indexOf('+') === 0 && p.indexOf('+63') !== 0;
  }

  function triggerNativeDialer(phoneOrHref) {
    if (!phoneOrHref) return;
    var href = String(phoneOrHref).indexOf('tel:') === 0
      ? String(phoneOrHref)
      : 'tel:' + String(phoneOrHref).replace(/[^+\d]/g, '');
    if (!href || href === 'tel:') return;
    var a = document.createElement('a');
    a.href = href;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  }

  function startActiveLeadOutreach(index) {
    if (!state.running || index >= state.queue.length) {
      state.running = false;
      state.activeOutreach = null;
      if (global.LorraineW3) global.LorraineW3.stopAndFlush();
      updateChrome();
      render();
      return;
    }

    state.queueIndex = index;
    var lead = state.queue[index];
    state.callStartedAt = Date.now();
    state.transcriptText = '';
    state.slotPanel = null;
    state.voipBusy = false;
    state.activeOutreach = {
      lead: lead,
      script: lead.callScript || {},
      results: null,
    };

    if (global.LorraineW3) {
      global.LorraineW3.start(updateTranscriptDom);
    }
    render();

    var ent = (state.user && state.user.entitlements) || {};
    if (!ent.voip && ent.nativeDialer !== false && lead && lead.phone) {
      if (isForeignNumberForPhLead(lead.phone, lead.location)) {
        setNotice('Blocked native dialer: non-PH number (' + lead.phone + ') for PH location.', true);
      } else {
        triggerNativeDialer(lead.phone);
      }
    }

    // Step 2 ($W2): Auto Call + Auto Email + Auto SMS concurrently
    global.LorraineW2.fireConcurrentOutreach(lead, { channels: ['call', 'email', 'sms'] })
      .then(function (res) {
        if (res && res.user) {
          state.user = res.user;
          updateChrome();
        }
        if (state.queue[state.queueIndex] && state.queue[state.queueIndex].id === lead.id) {
          state.activeOutreach = {
            lead: (res && res.lead) || lead,
            script: (res && res.script) || lead.callScript || {},
            results: (res && res.results) || {},
          };
          render();
        }
      })
      .catch(function (err) {
        setNotice((err && err.message) || 'Outreach dispatch issue.', true);
      });
  }

  function advanceLeadAndRunPostCall(stopAfter) {
    var currentLead = state.queue[state.queueIndex];
    var transcript = global.LorraineW3 ? global.LorraineW3.stopAndFlush() : state.transcriptText;
    var durationSec = state.callStartedAt ? Math.max(1, Math.round((Date.now() - state.callStartedAt) / 1000)) : 0;

    if (currentLead) {
      // Parallel BG: Audio Script Seeker (next meeting, official appointment date, warm/hot client)
      if (state.autoCallMode && transcript) {
        var lowerTx = transcript.toLowerCase();
        var isWarmHot = /\b(yes|sure|interested|book|schedule|send|tomorrow|next week|oo|sige|pwede|appointment|meeting)\b/i.test(lowerTx);
        var dateMatch = transcript.match(/\b(\d{4}-\d{2}-\d{2}|(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?(?:\s*,?\s*\d{4})?|(?:monday|tuesday|wednesday|thursday|friday|saturday|sunday)(?:\s+at\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?)?)\b/i);
        var officialDate = dateMatch ? dateMatch[0] : '';
        if (officialDate) {
          currentLead.appointmentAt = officialDate;
          currentLead.bucket = 'follow_up';
        } else if (isWarmHot) {
          currentLead.bucket = 'follow_up';
        }
        state.stream.push({
          type: 'step',
          tag: 'BG Audio Script Seeker',
          text: (currentLead.business || currentLead.name || 'Lead') +
            ' · Temp: ' + (isWarmHot ? 'Warm/Hot -> Follow-ups' : 'Standard') +
            (officialDate ? ' · IMPORTANT Official Appointment: ' + officialDate : ' · Next meeting: pending'),
        });
      }

      // Step 3B ($W4): Fire post-call categorization + follow-up + appointment in background while dialing next
      global.LorraineW4.runPostCallAsync({
        lead: currentLead,
        transcript: transcript,
        callDurationSec: durationSec,
        onDone: function (res) {
          if (res && res.user) {
            state.user = res.user;
            updateChrome();
          }
          var parts = [
            (currentLead.business || currentLead.name || 'Lead'),
            (res.category || 'Warm') + ' -> ' + (res.bucket === 'ice' ? 'Cold Clients' : 'Follow-ups'),
            res.followupLabel ? 'Follow-up ' + res.followupLabel : '',
            res.appointment ? 'Appointment ' + res.appointment.dateKey + ' ' + res.appointment.timeLabel : '',
          ].filter(Boolean);

          appendStreamItem({
            type: 'postcall',
            category: res.category || 'Warm',
            text: parts.join(' · '),
          });
          refreshReminders();
        },
        onError: function (err) {
          setNotice((err && err.message) || 'Post-call routing failed.', true);
        },
      });
    }

    if (stopAfter || state.queueIndex + 1 >= state.queue.length) {
      state.running = false;
      state.activeOutreach = null;
      updateChrome();
      render();
      return;
    }

    startActiveLeadOutreach(state.queueIndex + 1);
  }

  function stopPipeline() {
    if (global.LorraineW3) global.LorraineW3.stopAndFlush();
    state.running = false;
    state.activeOutreach = null;
    updateChrome();
    render();
  }

  function getUserEmail() {
    return (state.user && state.user.email) || 'guest';
  }

  function syncFilterGroupsFromStorage() {
    if (!global.LorraineFiltersTab) return;
    state.filterGroups = global.LorraineFiltersTab.loadGroups(getUserEmail());
    if (state.focusedGroupId && !state.filterGroups.some(function (g) { return g.id === state.focusedGroupId; })) {
      state.focusedGroupId = '';
    }
  }

  async function handleRadialRun(rawExtraPrompt) {
    if (state.running || state.baking || !global.LorraineBaker) return;
    var extra = String(rawExtraPrompt || '').trim();
    var summary = global.LorraineRadial && state.radial
      ? global.LorraineRadial.buildSummary(state.radial)
      : { hasAny: false, prompt: '', label: '', filters: {} };

    if (!summary.hasAll && !extra) {
      setNotice('Complete all 6 filters or enter a target first.', true);
      return;
    }

    var input = el('promptInput');
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }

    state.activeView = 'chat';
    state.baking = true;
    render();

    try {
      var res = await global.LorraineBaker.runFilterPipeline(summary, extra);
      if (res && res.user) state.user = res.user;
      if (global.LorraineFiltersTab && res && res.group) {
        state.filterGroups = global.LorraineFiltersTab.addGroup(getUserEmail(), res.group);
        state.focusedGroupId = res.group.id;
      }
      state.baking = false;
      if (isProOrHigher(state.user)) {
        var dialQueue = ((res && res.group && res.group.leads) || []).filter(function (l) {
          return Boolean(l && (l.phone || l.email));
        });
        if (!dialQueue.length) {
          state.activeView = 'filters';
          setNotice('No dialable leads found in this run.', true);
          render();
          return;
        }
        state.activeView = 'chat';
        state.running = true;
        state.stream = [];
        state.clones = {};
        state.slotPanel = null;
        appendStreamItem({ type: 'user', text: (res.group && (res.group.label || res.group.prompt)) || extra || 'Run' });
        appendStreamItem({
          type: 'prep',
          tag: getTierLabel(getUserTierId(state.user)) + ' · Auto Call',
          text: 'Found ' + dialQueue.length + ' lead(s). Launching Auto Call immediately.',
        });
        if (global.LorraineW5 && global.LorraineW5.isMillionsEnabled(state.user)) {
          var clonePrompt = (res.group && res.group.prompt) || summary.prompt || extra;
          state.clones = {
            CLONE_1: { status: 'Starting...', detail: clonePrompt },
            CLONE_2: { status: 'Starting...', detail: clonePrompt },
          };
          global.LorraineW5.dispatchClones({
            prompt: clonePrompt,
            maxClones: 2,
            onLaneUpdate: function (cid, info) {
              state.clones[cid] = info;
              if (state.activeView === 'chat') render();
            },
            onUserUpdate: function (nextUser) {
              state.user = nextUser;
              updateChrome();
              refreshReminders();
            },
          });
        }
        state.queue = dialQueue.slice(0, 10);
        state.running = false;
        state.pendingRunBatch = {
          leads: state.queue,
          prompt: cleanPrompt,
          step: 'choose',
        };
        updateChrome();
        render();
        return;
      }
      state.activeView = 'filters';
      render();
    } catch (err) {
      state.baking = false;
      setNotice((err && err.message) || 'Filter run failed.', true);
      render();
    }
  }

  async function handleRun(rawPrompt) {
    var summary = global.LorraineRadial && state.radial
      ? global.LorraineRadial.buildSummary(state.radial)
      : { hasAny: false };
    if ((!state.stream.length && !state.running) || summary.hasAny) {
      return handleRadialRun(rawPrompt);
    }

    var prompt = String(rawPrompt || '').trim();
    if (!prompt || state.running) return;

    var input = el('promptInput');
    if (input) {
      input.value = '';
      input.style.height = 'auto';
    }

    state.activeView = 'chat';
    state.running = true;
    state.clones = {};
    appendStreamItem({ type: 'user', text: prompt });
    appendStreamItem({ type: 'status', tag: 'Step 1 · Worker 1', text: 'Researching leads and preparing scripts in parallel...' });
    updateChrome();

    var millionsActive = global.LorraineW5 && global.LorraineW5.isMillionsEnabled(state.user);
    if (millionsActive) {
      state.clones = {
        CLONE_1: { status: 'Starting...', detail: prompt },
        CLONE_2: { status: 'Starting...', detail: prompt },
      };
      global.LorraineW5.dispatchClones({
        prompt: prompt,
        maxClones: 2,
        onLaneUpdate: function (cid, info) {
          state.clones[cid] = info;
          if (state.activeView === 'chat') render();
        },
        onUserUpdate: function (nextUser) {
          state.user = nextUser;
          updateChrome();
          refreshReminders();
        },
      });
    }

    try {
      var res = await global.LorraineW1.runResearchAndPrep(prompt, { count: 6 });
      if (res.user) state.user = res.user;
      appendStreamItem({
        type: 'prep',
        text: 'Appended ' + res.count + ' leads with call, email, and SMS scripts to The Leads.',
      });

      var dialQueue = (res.leads || []).filter(function (l) {
        return Boolean(l && (l.phone || l.email));
      });

      if (!dialQueue.length) {
        state.running = false;
        updateChrome();
        render();
        return;
      }

      state.queue = dialQueue;
      startActiveLeadOutreach(0);
    } catch (err) {
      state.running = false;
      updateChrome();
      setNotice((err && err.message) || 'Pipeline failed.', true);
      render();
    }
  }

  function renderCloneStrip() {
    var keys = Object.keys(state.clones || {});
    if (!keys.length) return '';
    return (
      '<div class="lor-step-card">' +
        '<span class="lor-step-tag">millions Tier · 2x Parallel Clones</span>' +
        '<div class="lor-clone-grid">' +
          keys.map(function (cid) {
            var info = state.clones[cid] || {};
            return (
              '<div class="lor-clone-card">' +
                '<div class="lor-step-head">' +
                  '<span class="lor-step-tag">' + esc(cid) + '</span>' +
                  '<span class="lor-chip ' + (info.done ? 'is-ok' : 'is-live') + '">' + esc(info.status || 'Running') + '</span>' +
                '</div>' +
                '<div class="lor-muted">' + esc(info.detail || '') + '</div>' +
              '</div>'
            );
          }).join('') +
        '</div>' +
      '</div>'
    );
  }

  function renderChatView(stage) {
    if (state.baking && global.LorraineBaker) {
      global.LorraineBaker.renderLoader(stage);
      return;
    }

    if (!state.stream.length && !state.running) {
      if (global.LorraineRadial && state.radial) {
        stage.innerHTML = '<div class="lor-home-radial" id="lorHomeRadial"></div>';
        var radialHost = el('lorHomeRadial');
        global.LorraineRadial.render(radialHost, state.radial, {
          onChange: function (nextRadial) {
            state.radial = nextRadial;
          },
          onRun: function () {
            var inp = el('promptInput');
            handleRadialRun(inp ? inp.value : '');
          },
        });
        return;
      }
      stage.innerHTML =
        '<div class="lor-hero-empty">' +
          '<span class="lor-step-tag">Lorraine Workspace</span>' +
          '<h1 class="lor-hero-title">Describe who you want to reach.</h1>' +
          '<p class="lor-hero-sub">Enter a target audience, niche, or city below and click Run to research leads, prepare scripts, launch outreach, and transcribe live.</p>' +
        '</div>';
      return;
    }

    var streamHtml = state.stream.map(function (item) {
      if (item.type === 'user') {
        return '<div class="lor-user-msg">' + esc(item.text) + '</div>';
      }
      if (item.type === 'postcall') {
        var cat = String(item.category || '').toLowerCase();
        var cls = cat === 'hot' ? 'is-hot' : cat === 'ice' ? 'is-ice' : 'is-warm';
        return (
          '<div class="lor-step-card">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Step 3B · Background Routing</span>' +
              '<span class="lor-chip ' + cls + '">' + esc(item.category || 'Warm') + '</span>' +
            '</div>' +
            '<div class="lor-muted">' + esc(item.text) + '</div>' +
          '</div>'
        );
      }
      return (
        '<div class="lor-step-card">' +
          '<span class="lor-step-tag">' + esc(item.tag || 'Step 1 · Complete') + '</span>' +
          '<div class="lor-muted">' + esc(item.text) + '</div>' +
        '</div>'
      );
    }).join('');

    var pendingHtml = '';
    if (!state.running && state.pendingRunBatch && state.pendingRunBatch.leads && state.pendingRunBatch.leads.length) {
      var pb = state.pendingRunBatch;
      var leadCount = pb.leads.length;
      if (pb.step === 'choose') {
        pendingHtml =
          '<div class="lor-step-card" style="margin-top:12px">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Run Ready · ' + leadCount + ' Client Calls</span>' +
            '</div>' +
            '<div class="lor-muted" style="margin-bottom:10px">Choose how to launch this batch:</div>' +
            '<div class="lor-action-bar" style="flex-wrap:wrap;gap:8px">' +
              '<button type="button" class="lor-btn lor-btn-primary lor-btn-sm" id="lorChoiceBatchCall">Batch Call</button>' +
              '<button type="button" class="lor-btn lor-btn-sm" id="lorChoiceBatchSms">Batch SMS</button>' +
              '<button type="button" class="lor-btn lor-btn-sm" id="lorChoiceBatchEmail">Batch Email</button>' +
            '</div>' +
          '</div>';
      } else if (pb.step === 'call_mode') {
        pendingHtml =
          '<div class="lor-step-card" style="margin-top:12px">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Batch Call · ' + leadCount + ' Leads</span>' +
            '</div>' +
            '<div class="lor-muted" style="margin-bottom:10px">Select call mode. Auto Call runs background transcription (Transcribe Usapan) and parallel Audio Script Seeker (next meeting, official appointment date, warm/hot client -> Follow-ups).</div>' +
            '<div class="lor-action-bar" style="flex-wrap:wrap;gap:8px">' +
              '<button type="button" class="lor-btn lor-btn-sm" id="lorCallModeManual">Manual Call</button>' +
              '<button type="button" class="lor-btn lor-btn-primary lor-btn-sm" id="lorCallModeAuto">Auto Call (' + leadCount + ' Client Calls)</button>' +
              '<button type="button" class="lor-btn lor-btn-sm" id="lorChoiceBack">Back</button>' +
            '</div>' +
          '</div>';
      } else if (pb.step === 'sms_prep') {
        var defaultSms = pb.smsText || ('Hi {{name}}, reaching out regarding ' + (pb.prompt || 'our offer') + '. Would love to connect for a quick 5-minute chat.');
        pendingHtml =
          '<div class="lor-step-card" style="margin-top:12px">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Prepared Batch SMS · ' + leadCount + ' Leads</span>' +
            '</div>' +
            '<textarea id="lorPreparedSms" class="lor-input" rows="3" style="width:100%;margin-bottom:10px">' + esc(defaultSms) + '</textarea>' +
            '<div class="lor-action-bar" style="gap:8px">' +
              '<button type="button" class="lor-btn lor-btn-primary lor-btn-sm" id="lorSendBatchSms">Send Batch SMS</button>' +
              '<button type="button" class="lor-btn lor-btn-sm" id="lorChoiceBack">Back</button>' +
            '</div>' +
          '</div>';
      } else if (pb.step === 'email_prep') {
        var defaultSubj = pb.emailSubj || ('Quick question for {{business}} — ' + (pb.prompt || 'Partnership'));
        var defaultBody = pb.emailBody || ('Hi {{name}},\n\nI came across {{business}} and wanted to share a quick idea around ' + (pb.prompt || 'your growth') + '.\n\nAre you open to a brief 10-minute call this week?\n\nBest regards,');
        pendingHtml =
          '<div class="lor-step-card" style="margin-top:12px">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Prepared Batch Email · ' + leadCount + ' Leads</span>' +
            '</div>' +
            '<input id="lorPreparedEmailSubj" class="lor-input" type="text" style="width:100%;margin-bottom:8px" value="' + esc(defaultSubj) + '" placeholder="Email subject" />' +
            '<textarea id="lorPreparedEmailBody" class="lor-input" rows="5" style="width:100%;margin-bottom:10px">' + esc(defaultBody) + '</textarea>' +
            '<div class="lor-action-bar" style="gap:8px">' +
              '<button type="button" class="lor-btn lor-btn-primary lor-btn-sm" id="lorSendBatchEmail">Send Batch Email</button>' +
              '<button type="button" class="lor-btn lor-btn-sm" id="lorChoiceBack">Back</button>' +
            '</div>' +
          '</div>';
      }
    }

    var activeHtml = '';
    if (state.running && state.activeOutreach) {
      activeHtml = global.LorraineW2.renderActiveCallCard({
        lead: state.activeOutreach.lead,
        index: state.queueIndex,
        total: state.queue.length,
        script: state.activeOutreach.script,
        results: state.activeOutreach.results,
        transcript: state.transcriptText,
        listening: state.micListening,
        entitlements: (state.user && state.user.entitlements) || {},
        slotPanel: state.slotPanel,
        voipBusy: state.voipBusy,
      });
    }

    stage.innerHTML =
      '<div class="lor-canvas">' +
        streamHtml +
        renderCloneStrip() +
        pendingHtml +
        activeHtml +
      '</div>';

    var cCallBtn = el('lorChoiceBatchCall');
    if (cCallBtn) {
      cCallBtn.addEventListener('click', function () {
        state.pendingRunBatch.step = 'call_mode';
        render();
      });
    }
    var cSmsBtn = el('lorChoiceBatchSms');
    if (cSmsBtn) {
      cSmsBtn.addEventListener('click', function () {
        state.pendingRunBatch.step = 'sms_prep';
        render();
      });
    }
    var cEmailBtn = el('lorChoiceBatchEmail');
    if (cEmailBtn) {
      cEmailBtn.addEventListener('click', function () {
        state.pendingRunBatch.step = 'email_prep';
        render();
      });
    }
    var cBackBtn = el('lorChoiceBack');
    if (cBackBtn) {
      cBackBtn.addEventListener('click', function () {
        state.pendingRunBatch.step = 'choose';
        render();
      });
    }
    var cManualBtn = el('lorCallModeManual');
    if (cManualBtn) {
      cManualBtn.addEventListener('click', function () {
        state.autoCallMode = false;
        state.queue = state.pendingRunBatch.leads.slice(0, 10);
        state.pendingRunBatch = null;
        state.running = true;
        updateChrome();
        startActiveLeadOutreach(0);
      });
    }
    var cAutoBtn = el('lorCallModeAuto');
    if (cAutoBtn) {
      cAutoBtn.addEventListener('click', function () {
        state.autoCallMode = true;
        state.queue = state.pendingRunBatch.leads.slice(0, 10);
        state.pendingRunBatch = null;
        state.running = true;
        updateChrome();
        startActiveLeadOutreach(0);
      });
    }
    var sendSmsBtn = el('lorSendBatchSms');
    if (sendSmsBtn) {
      sendSmsBtn.addEventListener('click', async function () {
        var smsEl = el('lorPreparedSms');
        var msgText = smsEl ? smsEl.value.trim() : '';
        if (!msgText) {
          setNotice('Please enter an SMS message first.', true);
          return;
        }
        var leads = state.pendingRunBatch.leads.slice(0, 10);
        state.pendingRunBatch = null;
        state.stream.push({ type: 'step', tag: 'Batch SMS · Dispatched', text: 'Prepared SMS sent to ' + leads.length + ' leads.' });
        render();
        for (var i = 0; i < leads.length; i++) {
          var l = leads[i];
          var personalized = msgText.replace(/\{\{name\}\}/gi, l.name || l.business || 'there').replace(/\{\{business\}\}/gi, l.business || 'your team');
          await global.LorraineW2.fireConcurrentOutreach(l, { channels: ['sms'], customSms: personalized }).catch(function () {});
        }
        setNotice('Batch SMS completed for ' + leads.length + ' leads.');
      });
    }
    var sendEmailBtn = el('lorSendBatchEmail');
    if (sendEmailBtn) {
      sendEmailBtn.addEventListener('click', async function () {
        var subjEl = el('lorPreparedEmailSubj');
        var bodyEl = el('lorPreparedEmailBody');
        var subj = subjEl ? subjEl.value.trim() : '';
        var body = bodyEl ? bodyEl.value.trim() : '';
        if (!subj || !body) {
          setNotice('Please enter both email subject and body.', true);
          return;
        }
        var leads = state.pendingRunBatch.leads.slice(0, 10);
        state.pendingRunBatch = null;
        state.stream.push({ type: 'step', tag: 'Batch Email · Dispatched', text: 'Prepared Email ("' + subj + '") sent to ' + leads.length + ' leads.' });
        render();
        for (var i = 0; i < leads.length; i++) {
          var l = leads[i];
          var pSubj = subj.replace(/\{\{name\}\}/gi, l.name || l.business || 'there').replace(/\{\{business\}\}/gi, l.business || 'your team');
          var pBody = body.replace(/\{\{name\}\}/gi, l.name || l.business || 'there').replace(/\{\{business\}\}/gi, l.business || 'your team');
          await global.LorraineW2.fireConcurrentOutreach(l, { channels: ['email'], customEmailSubject: pSubj, customEmailBody: pBody }).catch(function () {});
        }
        setNotice('Batch Email completed for ' + leads.length + ' leads.');
      });
    }

    var voipBtn = el('lorVoipDialBtn');
    if (voipBtn && state.activeOutreach) {
      voipBtn.addEventListener('click', async function () {
        if (state.voipBusy) return;
        state.voipBusy = true;
        render();
        try {
          var resp = await fetch('/api/lorraine/call', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'dial', leadId: state.activeOutreach.lead.id }),
          });
          var data = await resp.json().catch(function () { return {}; });
          state.voipBusy = false;
          if (!resp.ok || !data.ok) {
            throw new Error((data && data.error) || 'In-app call unavailable.');
          }
          setNotice('In-app call initiated.', false);
          render();
        } catch (err) {
          state.voipBusy = false;
          setNotice((err && err.message) || 'In-app call failed.', true);
          render();
        }
      });
    }

    async function openSlotPicker(mode) {
      if (state.slotPanel && state.slotPanel.mode === mode && !state.slotPanel.booked) {
        state.slotPanel = null;
        render();
        return;
      }
      state.slotPanel = { mode: mode, loading: true, slots: [] };
      render();
      try {
        var url = mode === 'zoom'
          ? '/api/lorraine/zoom?op=slots&duration=30'
          : '/api/lorraine/calendar?op=availability&duration=30';
        var resp = await fetch(url, { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } });
        var data = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !data.ok) {
          throw new Error((data && data.error) || 'Unable to load available slots.');
        }
        var slots = mode === 'zoom' ? (data.availableSlots || []) : (data.slots || []);
        state.slotPanel = { mode: mode, loading: false, slots: slots };
        render();
      } catch (err) {
        state.slotPanel = null;
        setNotice((err && err.message) || 'Failed to check slots.', true);
        render();
      }
    }

    var calBtn = el('lorCalSlotsBtn');
    if (calBtn) calBtn.addEventListener('click', function () { openSlotPicker('calendar'); });

    var zoomBtn = el('lorZoomSlotsBtn');
    if (zoomBtn) zoomBtn.addEventListener('click', function () { openSlotPicker('zoom'); });

    var closeSlotBtn = el('lorCloseSlotPanel');
    if (closeSlotBtn) {
      closeSlotBtn.addEventListener('click', function () {
        state.slotPanel = null;
        render();
      });
    }

    stage.querySelectorAll('[data-book-slot-iso]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (!state.activeOutreach) return;
        var iso = btn.getAttribute('data-book-slot-iso');
        var mode = btn.getAttribute('data-book-slot-mode');
        state.slotPanel = { mode: mode, loading: true, slots: [] };
        render();
        try {
          var endpoint = mode === 'zoom' ? '/api/lorraine/zoom' : '/api/lorraine/calendar';
          var payload = {
            action: mode === 'zoom' ? 'book-meeting' : 'book-event',
            leadId: state.activeOutreach.lead.id,
            startIso: iso,
            durationMin: 30,
          };
          var resp = await fetch(endpoint, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          var data = await resp.json().catch(function () { return {}; });
          if (!resp.ok || !data.ok) {
            throw new Error((data && data.error) || 'Booking failed.');
          }
          if (data.user) state.user = data.user;
          state.slotPanel = {
            mode: mode,
            loading: false,
            booked: data.meeting || data.event || { clientName: state.activeOutreach.lead.business || 'Lead', timeLabel: iso },
          };
          refreshReminders();
          render();
        } catch (err) {
          state.slotPanel = null;
          setNotice((err && err.message) || 'Could not book slot.', true);
          render();
        }
      });
    });

    var nextBtn = el('lorNextLeadBtn');
    if (nextBtn) {
      nextBtn.addEventListener('click', function () {
        advanceLeadAndRunPostCall(false);
      });
    }

    var endBtn = el('lorEndQueueBtn');
    if (endBtn) {
      endBtn.addEventListener('click', function () {
        advanceLeadAndRunPostCall(true);
      });
    }

    var transForm = el('lorTranscriptForm');
    if (transForm) {
      transForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var inp = el('lorTranscriptInput');
        if (!inp || !inp.value.trim()) return;
        if (global.LorraineW3) global.LorraineW3.appendManualLine(inp.value.trim());
        inp.value = '';
      });
    }
  }

  function categoryBadgeHtml(lead) {
    var cat = String(lead.leadCategory || 'New');
    var lower = cat.toLowerCase();
    var cls = lower === 'hot' ? 'is-hot' : lower === 'ice' ? 'is-ice' : lower === 'warm' ? 'is-warm' : '';
    return '<span class="lor-chip ' + cls + '">' + esc(cat) + '</span>';
  }

  function getLeadSortTime(lead) {
    var raw = lead.appointmentAt || lead.followupLabel || lead.updatedAt || lead.createdAt || '';
    var t = raw ? Date.parse(raw) : NaN;
    return isNaN(t) ? 0 : t;
  }

  function renderContainerView(stage, viewKey) {
    var all = filterBucketLeads(viewKey);
    var sortOrder = state.followupSortOrder || 'asc';
    var list = viewKey === 'for_follow_up'
      ? all.slice().sort(function (a, b) {
          var diff = getLeadSortTime(a) - getLeadSortTime(b);
          return sortOrder === 'desc' ? -diff : diff;
        })
      : all;

    var hasChannelActions = viewKey === 'ice_clients';
    var isFollowUp = viewKey === 'for_follow_up';
    var containerApiKey = isFollowUp ? 'follow_up' : 'ice';
    var headingMap = {
      the_leads: 'The Leads (' + all.length + ')',
      for_follow_up: 'Decision Board (' + all.length + ')',
      successful_appointments: 'Successful Appointments (' + all.length + ')',
      hot_clients: 'Hot Clients (' + all.length + ')',
      warm_clients: 'Warm Clients (' + all.length + ')',
      ice_clients: 'Cold Clients (' + all.length + ')',
    };

    function formatMmDdYy(raw) {
      var s = String(raw || '').trim();
      if (!s) return '';
      var m = s.match(/^(\d{4})-(\d{2})-(\d{2})(.*)$/);
      if (m) return m[2] + '/' + m[3] + '/' + m[1].slice(2) + (m[4] || '');
      return s;
    }

    var rowsHtml = list.length
      ? list.map(function (lead) {
          var expanded = state.expandedLeadId === lead.id;
          var meta = [lead.name, lead.phone, lead.email, lead.location].filter(Boolean).join(' · ');
          var script = lead.callScript || {};
          var recentDate = formatMmDdYy(lead.lastContactAt || lead.appointmentAt || lead.followupLabel || '');
          var recentTopic = lead.last_topic || '';
          var recentNotes = lead.importantNotes || lead.transcript || '';
          var recentParts = [recentDate, recentTopic, recentNotes].filter(Boolean);
          var recentText = recentParts.length ? recentParts.join(' · ') : 'No conversation yet';
          var callCount = Number(lead.callCount || 0);
          var smsCount = Number(lead.smsCount || 0);
          var emailCount = Number(lead.emailCount || 0);
          var freqText = callCount + ' calls, ' + smsCount + ' sms, ' + emailCount + ' emails';
          return (
            '<div class="lor-lead-row" data-lead-id="' + esc(lead.id) + '">' +
              '<div class="lor-lead-top">' +
                '<div style="min-width:0;cursor:pointer" data-toggle-lead="' + esc(lead.id) + '">' +
                  '<div class="lor-lead-name">' + esc(lead.business || lead.name || 'Prospect') + '</div>' +
                  '<div class="lor-lead-sub">' + esc(meta || 'No contact details') + '</div>' +
                  (isFollowUp
                    ? '<div class="lor-lead-sub" style="margin-top:6px"><strong>Most Recent Conversation:</strong> ' + esc(recentText) + '</div>' +
                      '<div class="lor-lead-sub" style="margin-top:2px"><strong>Tracker:</strong> ' + esc(freqText) + '</div>'
                    : '') +
                '</div>' +
                (isFollowUp
                  ? '<div style="display:flex;flex-direction:column;gap:8px;align-items:flex-end">' +
                      '<div class="lor-action-bar">' +
                        '<span class="lor-muted" style="font-size:12px;margin-right:2px">Decide:</span>' +
                        '<button type="button" class="lor-btn lor-btn-sm" data-decide-lead="cold" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Cold</button>' +
                        '<button type="button" class="lor-btn lor-btn-sm" data-decide-lead="warm" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Warm</button>' +
                        '<button type="button" class="lor-btn lor-btn-sm" data-decide-lead="hot" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Hot</button>' +
                        '<button type="button" class="lor-btn lor-btn-primary lor-btn-sm" data-move-appt="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Move to Successful Appointments</button>' +
                      '</div>' +
                      '<div class="lor-action-bar">' +
                        '<span class="lor-muted" style="font-size:12px;margin-right:2px">Follow-up:</span>' +
                        '<button type="button" class="lor-btn lor-btn-sm" data-lead-act="call" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Call</button>' +
                        '<button type="button" class="lor-btn lor-btn-sm" data-lead-act="sms" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>SMS</button>' +
                        '<button type="button" class="lor-btn lor-btn-sm" data-lead-act="email" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Email</button>' +
                      '</div>' +
                    '</div>'
                  : '<div class="lor-action-bar">' +
                      categoryBadgeHtml(lead) +
                      (hasChannelActions
                        ? '<button type="button" class="lor-btn lor-btn-sm" data-lead-act="call" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Auto Call</button>' +
                          '<button type="button" class="lor-btn lor-btn-sm" data-lead-act="sms" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Auto SMS</button>' +
                          '<button type="button" class="lor-btn lor-btn-sm" data-lead-act="email" data-id="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Auto Email</button>'
                        : '') +
                      '<button type="button" class="lor-btn lor-btn-sm" data-remove-lead="' + esc(lead.id) + '"' + (state.batchBusy ? ' disabled' : '') + '>Remove</button>' +
                    '</div>') +
              '</div>' +
              (expanded
                ? '<div class="lor-lead-detail">' +
                    (script.opening ? '<div><strong>Pitch:</strong> ' + esc(script.opening + ' ' + (script.hook || '')) + '</div>' : '') +
                    (lead.last_topic ? '<div><strong>Note:</strong> ' + esc(lead.last_topic) + '</div>' : '') +
                    (lead.followupLabel ? '<div><strong>Follow-Up Call:</strong> ' + esc(lead.followupLabel) + '</div>' : '') +
                    (lead.appointmentAt ? '<div><strong>Video Appointment:</strong> ' + esc(lead.appointmentAt) + '</div>' : '') +
                    (lead.transcript ? '<div><strong>Transcript:</strong> ' + esc(lead.transcript) + '</div>' : '') +
                  '</div>'
                : '') +
            '</div>'
          );
        }).join('')
      : '<div class="lor-lead-row"><div class="lor-muted">No leads here yet. Run a prompt from the main screen to populate leads.</div></div>';

    stage.innerHTML =
      '<div class="lor-canvas">' +
        '<div class="lor-container-head">' +
          '<h1 class="lor-title">' + esc(headingMap[viewKey]) + '</h1>' +
          (hasChannelActions
            ? '<div class="lor-action-bar">' +
                '<button type="button" class="lor-btn lor-btn-primary lor-btn-sm" data-batch-ch="call"' + (!all.length || state.batchBusy ? ' disabled' : '') + '>Auto Call</button>' +
                '<button type="button" class="lor-btn lor-btn-sm" data-batch-ch="sms"' + (!all.length || state.batchBusy ? ' disabled' : '') + '>Auto SMS</button>' +
                '<button type="button" class="lor-btn lor-btn-sm" data-batch-ch="email"' + (!all.length || state.batchBusy ? ' disabled' : '') + '>Auto Email</button>' +
              '</div>'
            : '') +
        '</div>' +
        (isFollowUp
          ? '<div class="lor-muted" style="margin:-4px 0 12px">This is our Decision Board. Categorize them. Our goal is to put all our clients in Successful Appointments</div>'
          : '') +
        '<div class="lor-list">' + rowsHtml + '</div>' +
      '</div>';

    async function postPipeline(payload) {
      var resp = await fetch('/api/lorraine/pipeline', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload || {}),
      });
      var data = await resp.json().catch(function () { return {}; });
      if (!resp.ok || data.error) {
        throw new Error(data.error || ('Request failed (' + resp.status + ')'));
      }
      return data;
    }

    stage.querySelectorAll('[data-decide-lead]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (state.batchBusy) return;
        var decision = btn.getAttribute('data-decide-lead');
        var leadId = btn.getAttribute('data-id');
        if (!leadId || !decision) return;
        state.batchBusy = true;
        renderContainerView(stage, viewKey);
        try {
          var res = await postPipeline({
            action: 'decide-lead',
            leadId: leadId,
            decision: decision,
          });
          state.batchBusy = false;
          if (res && res.user) state.user = res.user;
          updateChrome();
          setNotice('Categorized as ' + decision.charAt(0).toUpperCase() + decision.slice(1) + '.', false);
          renderContainerView(stage, viewKey);
        } catch (err) {
          state.batchBusy = false;
          setNotice((err && err.message) || 'Failed to categorize lead.', true);
          renderContainerView(stage, viewKey);
        }
      });
    });

    stage.querySelectorAll('[data-move-appt]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (state.batchBusy) return;
        var leadId = btn.getAttribute('data-move-appt');
        if (!leadId) return;
        state.batchBusy = true;
        renderContainerView(stage, viewKey);
        try {
          var res = await postPipeline({
            action: 'move-to-appointments',
            leadId: leadId,
          });
          state.batchBusy = false;
          if (res && res.user) state.user = res.user;
          updateChrome();
          setNotice('Moved to Successful Appointments.', false);
          renderContainerView(stage, viewKey);
        } catch (err) {
          state.batchBusy = false;
          setNotice((err && err.message) || 'Failed to move lead.', true);
          renderContainerView(stage, viewKey);
        }
      });
    });

    stage.querySelectorAll('[data-toggle-lead]').forEach(function (node) {
      node.addEventListener('click', function () {
        var id = node.getAttribute('data-toggle-lead');
        state.expandedLeadId = state.expandedLeadId === id ? '' : id;
        renderContainerView(stage, viewKey);
      });
    });

    async function triggerContainerChannel(channel, leadIds) {
      if (state.batchBusy) return;
      state.batchBusy = true;
      renderContainerView(stage, viewKey);
      try {
        var res = await global.LorraineW2.runContainerAction(containerApiKey, channel, leadIds);
        state.batchBusy = false;
        if (channel === 'call') {
          var queue = res.queue || [];
          if (!queue.length) {
            setNotice('No dialable phone numbers found.', true);
            renderContainerView(stage, viewKey);
            return;
          }
          state.activeView = 'chat';
          state.running = true;
          state.queue = queue;
          appendStreamItem({
            type: 'prep',
            tag: 'Container · Auto Call',
            text: 'Starting Auto Call sequence for ' + queue.length + ' lead(s).',
          });
          updateChrome();
          startActiveLeadOutreach(0);
          return;
        }
        if (res.user) state.user = res.user;
        updateChrome();
        setNotice(
          channel.toUpperCase() + ': ' + (res.sent || 0) + ' sent, ' + (res.skipped || 0) + ' skipped.',
          false
        );
        renderContainerView(stage, viewKey);
      } catch (err) {
        state.batchBusy = false;
        setNotice((err && err.message) || 'Batch action failed.', true);
        renderContainerView(stage, viewKey);
      }
    }

    stage.querySelectorAll('[data-batch-ch]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        triggerContainerChannel(btn.getAttribute('data-batch-ch'));
      });
    });

    stage.querySelectorAll('[data-lead-act]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        triggerContainerChannel(btn.getAttribute('data-lead-act'), [btn.getAttribute('data-id')]);
      });
    });

    stage.querySelectorAll('[data-remove-lead]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        if (state.batchBusy) return;
        var leadId = btn.getAttribute('data-remove-lead');
        if (!leadId) return;
        state.batchBusy = true;
        renderContainerView(stage, viewKey);
        try {
          var res = await postPipeline({
            action: 'remove-lead',
            leadId: leadId,
          });
          state.batchBusy = false;
          if (res && res.user) {
            state.user = res.user;
          } else if (state.user && Array.isArray(state.user.leads)) {
            state.user.leads = state.user.leads.filter(function (l) {
              return l && l.id !== leadId;
            });
          }
          if (state.expandedLeadId === leadId) state.expandedLeadId = '';
          updateChrome();
          renderContainerView(stage, viewKey);
          setNotice('Lead removed.', false);
        } catch (err) {
          state.batchBusy = false;
          setNotice((err && err.message) || 'Failed to remove lead.', true);
          renderContainerView(stage, viewKey);
        }
      });
    });
  }

  async function runBatchChannelAction(channel, leadIds, tagPrefix, groupId) {
    if (state.batchBusy || !global.LorraineW2) return;
    if (!Array.isArray(leadIds) || !leadIds.length) {
      setNotice('No leads in this batch.', true);
      return;
    }
    state.batchBusy = true;
    render();
    try {
      var res = await global.LorraineW2.runContainerAction('leads', channel, leadIds);
      state.batchBusy = false;
      if (channel === 'call') {
        var queue = (res && res.queue) || [];
        if (!queue.length) {
          setNotice('No dialable phone numbers found.', true);
          render();
          return;
        }
        state.activeView = 'chat';
        state.running = true;
        state.queue = queue;
        appendStreamItem({
          type: 'prep',
          tag: (tagPrefix || 'Batches') + ' · Auto Call',
          text: 'Starting Auto Call sequence for ' + queue.length + ' lead(s).',
        });
        updateChrome();
        startActiveLeadOutreach(0);
        return;
      }
      if (res && res.user) state.user = res.user;
      if (groupId) {
        if (!state.sleepBatchStatus) state.sleepBatchStatus = {};
        var chLabel = channel === 'sms' ? 'Auto Msg' : 'Auto Email';
        state.sleepBatchStatus[groupId] = chLabel + ': ' + ((res && res.sent) || 0) + ' sent';
      }
      updateChrome();
      setNotice(
        channel.toUpperCase() + ': ' + ((res && res.sent) || 0) + ' sent, ' + ((res && res.skipped) || 0) + ' skipped.',
        false
      );
      render();
    } catch (err) {
      state.batchBusy = false;
      setNotice((err && err.message) || 'Action failed.', true);
      render();
    }
  }

  function renderFiltersView(stage) {
    if (!global.LorraineFiltersTab) {
      stage.innerHTML = '<div class="lor-canvas"><p class="lor-muted">Batches unavailable.</p></div>';
      return;
    }
    global.LorraineFiltersTab.render(stage, {
      groups: state.filterGroups || [],
      focusedGroupId: state.focusedGroupId || '',
      batchBusy: state.batchBusy,
      onFocus: function (groupId) {
        state.focusedGroupId = state.focusedGroupId === groupId ? '' : groupId;
        render();
      },
      onLeave: function (groupId) {
        state.filterGroups = global.LorraineFiltersTab.removeGroup(getUserEmail(), groupId);
        if (state.focusedGroupId === groupId) state.focusedGroupId = '';
        updateChrome();
        render();
      },
      onRunAction: function (channel, leadIds, groupId) {
        runBatchChannelAction(channel, leadIds, 'Batches', groupId);
      },
    });
  }

  function buildCtx() {
    return {
      state: state,
      setNotice: setNotice,
      refreshState: refreshState,
      applyUser: function (nextUser) {
        state.user = nextUser;
        state.authenticated = Boolean(nextUser);
        syncFilterGroupsFromStorage();
        updateChrome();
        render();
      },
    };
  }

  function renderSleepModeView(stage) {
    var autoMsgOn = Boolean(state.sleepAutoMsg);
    var autoEmailOn = Boolean(state.sleepAutoEmail);
    var groups = Array.isArray(state.filterGroups) ? state.filterGroups : [];
    var statusMap = state.sleepBatchStatus || {};
    var extractProfiling = global.LorraineFiltersTab && global.LorraineFiltersTab.extractProfilingItems;
    var formatTime = global.LorraineFiltersTab && global.LorraineFiltersTab.formatBatchTime;

    var batchesHtml = groups.length
      ? '<div class="lor-batch-grid">' +
          groups.map(function (group) {
            var gid = String((group && group.id) || '');
            var leads = Array.isArray(group && group.leads) ? group.leads : [];
            var leadCount = typeof (group && group.count) === 'number' ? group.count : leads.length;
            var countText = leadCount + (leadCount === 1 ? ' lead' : ' leads');
            var timeText = formatTime ? formatTime(group && group.createdAt) : '';
            var subText = [countText, timeText].filter(Boolean).join(' · ');
            var items = extractProfiling ? extractProfiling(group) : [];
            var disabledAttr = state.batchBusy || !leads.length ? ' disabled' : '';
            var statusNote = statusMap[gid] || '';

            var chipsHtml = items.length
              ? '<div class="lor-chips">' +
                  items.map(function (item) {
                    var text = item.label ? item.label + ': ' + item.value : item.value;
                    return '<span class="lor-chip">' + esc(text) + '</span>';
                  }).join('') +
                '</div>'
              : '';

            return (
              '<div class="lor-batch-card" data-sleep-group-id="' + esc(gid) + '">' +
                '<div class="lor-lead-top">' +
                  '<div style="min-width:0">' +
                    '<div class="lor-lead-name">' + esc((group && group.label) || 'Batch') + '</div>' +
                    '<div class="lor-lead-sub">' + esc(subText) + '</div>' +
                  '</div>' +
                  (statusNote ? '<span class="lor-chip is-ok">' + esc(statusNote) + '</span>' : '') +
                '</div>' +
                chipsHtml +
                '<div class="lor-batch-actions">' +
                  '<button type="button" class="lor-btn lor-btn-sm' + (autoMsgOn ? ' lor-btn-primary' : '') + '" data-sleep-batch-act="sms" data-group-id="' + esc(gid) + '"' + disabledAttr + '>Run Auto Msg</button>' +
                  '<button type="button" class="lor-btn lor-btn-sm' + (autoEmailOn ? ' lor-btn-primary' : '') + '" data-sleep-batch-act="email" data-group-id="' + esc(gid) + '"' + disabledAttr + '>Run Auto Email</button>' +
                  '<button type="button" class="lor-btn lor-btn-sm" data-sleep-batch-act="call" data-group-id="' + esc(gid) + '"' + disabledAttr + '>Run Auto Call</button>' +
                '</div>' +
              '</div>'
            );
          }).join('') +
        '</div>'
      : '<div class="lor-list"><div class="lor-lead-row"><div class="lor-muted">No batches yet. Run a profiling filter on Home to organize batches here.</div></div></div>';

    stage.innerHTML =
      '<div class="lor-sleep-wrap">' +
        '<div class="lor-sleep-grid">' +
          '<button type="button" class="lor-sleep-card' + (autoMsgOn ? ' is-on' : '') + '" id="sleepAutoMsgCard">' +
            '<span class="lor-sleep-card-head">' +
              '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>' +
              '<span class="lor-sleep-card-title">Run Auto Msg</span>' +
            '</span>' +
            '<span class="lor-sleep-card-state">' + (autoMsgOn ? 'Active' : 'Idle') + '</span>' +
          '</button>' +
          '<button type="button" class="lor-sleep-card' + (autoEmailOn ? ' is-on' : '') + '" id="sleepAutoEmailCard">' +
            '<span class="lor-sleep-card-head">' +
              '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z"/><polyline points="22,6 12,13 2,6"/></svg>' +
              '<span class="lor-sleep-card-title">Run Auto Email</span>' +
            '</span>' +
            '<span class="lor-sleep-card-state">' + (autoEmailOn ? 'Active' : 'Idle') + '</span>' +
          '</button>' +
        '</div>' +
        '<div class="lor-sleep-batches">' +
          '<div class="lor-row-between">' +
            '<h2 class="lor-sleep-section-title">Batches (' + groups.length + ')</h2>' +
          '</div>' +
          batchesHtml +
        '</div>' +
      '</div>';

    var msgBtn = el('sleepAutoMsgCard');
    if (msgBtn) {
      msgBtn.addEventListener('click', function () {
        state.sleepAutoMsg = !state.sleepAutoMsg;
        render();
      });
    }

    var emailBtn = el('sleepAutoEmailCard');
    if (emailBtn) {
      emailBtn.addEventListener('click', function () {
        state.sleepAutoEmail = !state.sleepAutoEmail;
        render();
      });
    }

    stage.querySelectorAll('[data-sleep-batch-act]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var channel = btn.getAttribute('data-sleep-batch-act');
        var gid = btn.getAttribute('data-group-id');
        var group = groups.find(function (g) { return String(g && g.id) === String(gid); });
        var leadIds = group && Array.isArray(group.leads)
          ? group.leads.map(function (l) { return l && l.id; }).filter(Boolean)
          : [];
        runBatchChannelAction(channel, leadIds, 'Sleep Mode', gid);
      });
    });
  }

  function renderAppointmentsView(stage) {
    var allLeads = (state.user && Array.isArray(state.user.leads)) ? state.user.leads : [];
    var appts = allLeads.filter(function (l) {
      return Boolean(l && (l.appointmentAt || l.followupLabel));
    });

    var rowsHtml = appts.length
      ? appts.map(function (l) {
          var meta = [l.name, l.phone, l.email, l.location].filter(Boolean).join(' · ');
          return (
            '<div class="lor-lead-row">' +
              '<div class="lor-lead-top">' +
                '<div style="min-width:0">' +
                  '<div class="lor-lead-name">' + esc(l.business || l.name || 'Client') + '</div>' +
                  '<div class="lor-lead-sub">' + esc(meta || 'No contact details') + '</div>' +
                '</div>' +
                '<div class="lor-action-bar">' +
                  categoryBadgeHtml(l) +
                '</div>' +
              '</div>' +
              '<div class="lor-lead-detail" style="margin-top:8px">' +
                (l.appointmentAt ? '<div><strong>IMPORTANT · Official Date of Appointment:</strong> ' + esc(l.appointmentAt) + '</div>' : '') +
                (l.followupLabel ? '<div><strong>Next Meeting Schedule:</strong> ' + esc(l.followupLabel) + '</div>' : '') +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="lor-lead-row"><div class="lor-muted">No official appointments yet. Run Auto Call to detect appointment dates and next meeting schedules.</div></div>';

    stage.innerHTML =
      '<div class="lor-canvas">' +
        '<div class="lor-container-head">' +
          '<h1 class="lor-title">Appointments (' + appts.length + ')</h1>' +
        '</div>' +
        '<div class="lor-list">' + rowsHtml + '</div>' +
      '</div>';
  }

  function renderMaterialsView(stage) {
    var tier = (state.user && state.user.tier) || 't1_tens';
    var isHigherTier = tier !== 't1_tens' || state.isAdmin;
    if (!isHigherTier) {
      stage.innerHTML =
        '<div class="lor-canvas">' +
          '<div class="lor-step-card">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Higher Tier Feature</span>' +
              '<span class="lor-chip">Pro / Enterprise / Millions</span>' +
            '</div>' +
            '<h1 class="lor-title">Presentation Materials</h1>' +
            '<p class="lor-muted">Upgrade to Pro, Enterprise, or Millions to store and attach pitch decks, brochures, and presentation materials to your outreach runs.</p>' +
          '</div>' +
        '</div>';
      return;
    }

    var stored = [];
    try {
      stored = JSON.parse(localStorage.getItem('lorraine_materials_v1') || '[]');
      if (!Array.isArray(stored)) stored = [];
    } catch (_e) {
      stored = [];
    }

    var listHtml = stored.length
      ? stored.map(function (m, idx) {
          return (
            '<div class="lor-lead-row">' +
              '<div class="lor-lead-top">' +
                '<div style="min-width:0">' +
                  '<div class="lor-lead-name">' + esc(m.title || 'Untitled Material') + '</div>' +
                  '<div class="lor-lead-sub">' + esc(m.url || 'No link') + (m.notes ? ' · ' + esc(m.notes) : '') + '</div>' +
                '</div>' +
                '<div class="lor-action-bar">' +
                  (m.url ? '<a href="' + esc(m.url) + '" target="_blank" rel="noopener" class="lor-btn lor-btn-sm">Open</a>' : '') +
                  '<button type="button" class="lor-btn lor-btn-sm" data-del-mat="' + idx + '">Remove</button>' +
                '</div>' +
              '</div>' +
            '</div>'
          );
        }).join('')
      : '<div class="lor-lead-row"><div class="lor-muted">No presentation materials added yet.</div></div>';

    stage.innerHTML =
      '<div class="lor-canvas">' +
        '<div class="lor-container-head">' +
          '<h1 class="lor-title">Presentation Materials (' + stored.length + ')</h1>' +
        '</div>' +
        '<div class="lor-step-card" style="margin-bottom:14px">' +
          '<div class="lor-step-head"><span class="lor-step-tag">Add Material</span></div>' +
          '<div style="display:flex;flex-wrap:wrap;gap:8px;margin-top:8px">' +
            '<input id="lorMatTitle" class="lor-input" type="text" placeholder="Deck / Material Title" style="flex:1;min-width:180px" />' +
            '<input id="lorMatUrl" class="lor-input" type="url" placeholder="https://..." style="flex:1;min-width:180px" />' +
            '<input id="lorMatNotes" class="lor-input" type="text" placeholder="Short pitch note" style="flex:1;min-width:180px" />' +
            '<button type="button" id="lorAddMatBtn" class="lor-btn lor-btn-primary lor-btn-sm">Add</button>' +
          '</div>' +
        '</div>' +
        '<div class="lor-list">' + listHtml + '</div>' +
      '</div>';

    var addBtn = el('lorAddMatBtn');
    if (addBtn) {
      addBtn.addEventListener('click', function () {
        var t = (el('lorMatTitle') && el('lorMatTitle').value.trim()) || '';
        var u = (el('lorMatUrl') && el('lorMatUrl').value.trim()) || '';
        var n = (el('lorMatNotes') && el('lorMatNotes').value.trim()) || '';
        if (!t) {
          setNotice('Enter a material title.', true);
          return;
        }
        stored.unshift({ title: t, url: u, notes: n, createdAt: new Date().toISOString() });
        localStorage.setItem('lorraine_materials_v1', JSON.stringify(stored));
        renderMaterialsView(stage);
      });
    }
    stage.querySelectorAll('[data-del-mat]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-del-mat'));
        stored.splice(idx, 1);
        localStorage.setItem('lorraine_materials_v1', JSON.stringify(stored));
        renderMaterialsView(stage);
      });
    });
  }

  function renderClonesView(stage) {
    var isMillions = global.LorraineW5 && global.LorraineW5.isMillionsEnabled(state.user);
    if (!isMillions) {
      stage.innerHTML =
        '<div class="lor-canvas">' +
          '<div class="lor-step-card">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">Millions Tier</span>' +
              '<span class="lor-chip">2x Clones</span>' +
            '</div>' +
            '<h1 class="lor-title">Parallel Self-Clones (CLONE_1 &amp; CLONE_2)</h1>' +
            '<p class="lor-muted">Activate Millions to spawn two autonomous clones running research, concurrent outreach, and live routing in parallel with day-of video reminders.</p>' +
            (state.isAdmin
              ? '<div class="lor-action-bar">' +
                  '<button type="button" id="lorUnlockMillionsBtn" class="lor-btn lor-btn-primary">Activate Millions (2x Clones)</button>' +
                '</div>'
              : '<form id="lorUnlockMillionsForm" class="lor-stack" style="margin-top:4px;" novalidate>' +
                  '<input id="lorMillionsAdminPass" class="lor-input" type="password" placeholder="Enter admin passcode" autocomplete="off" required />' +
                  '<div class="lor-action-bar">' +
                    '<button type="submit" id="lorUnlockMillionsBtn" class="lor-btn lor-btn-primary">Unlock Millions</button>' +
                  '</div>' +
                '</form>') +
          '</div>' +
        '</div>';

      var unlockBtn = el('lorUnlockMillionsBtn');
      if (state.isAdmin && unlockBtn) {
        unlockBtn.addEventListener('click', async function () {
          unlockBtn.disabled = true;
          try {
            var resp = await fetch('/api/lorraine/auth', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'set-tier', tier: 't4_millions' }),
            });
            var data = await resp.json().catch(function () { return {}; });
            if (!resp.ok || !data.ok) throw new Error((data && data.error) || 'Unable to activate Millions.');
            if (data.user) state.user = data.user;
            updateChrome();
            setNotice('Millions · 2x Clones active.', false);
            render();
          } catch (err) {
            unlockBtn.disabled = false;
            setNotice((err && err.message) || 'Activation failed.', true);
          }
        });
      }

      var unlockForm = el('lorUnlockMillionsForm');
      if (unlockForm) {
        unlockForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          var passEl = el('lorMillionsAdminPass');
          var pw = passEl ? passEl.value : '';
          if (!pw) {
            setNotice('Enter admin passcode.', true);
            if (passEl) passEl.focus();
            return;
          }
          if (unlockBtn) unlockBtn.disabled = true;
          try {
            var resp = await fetch('/api/lorraine/auth', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'set-tier', tier: 't4_millions', adminPasscode: pw }),
            });
            var data = await resp.json().catch(function () { return {}; });
            if (!resp.ok || !data.ok) throw new Error((data && data.error) || 'Invalid admin passcode.');
            state.isAdmin = true;
            if (data.user) state.user = data.user;
            updateChrome();
            setNotice('Millions · 2x Clones active.', false);
            render();
          } catch (err) {
            if (unlockBtn) unlockBtn.disabled = false;
            setNotice((err && err.message) || 'Invalid admin passcode.', true);
          }
        });
      }
      return;
    }

    var latestGroup = (state.filterGroups && state.filterGroups[0]) || null;
    var defaultPrompt = (latestGroup && latestGroup.prompt) || '';
    var c1 = state.clones.CLONE_1 || { status: 'Ready', detail: 'Idle' };
    var c2 = state.clones.CLONE_2 || { status: 'Ready', detail: 'Idle' };
    var subtab = state.clonesSubtab || 'profiles';

    var subtabBar =
      '<div class="lor-action-bar" style="margin-bottom:12px;gap:8px">' +
        '<button type="button" class="lor-btn lor-btn-sm' + (subtab === 'profiles' ? ' lor-btn-primary' : '') + '" id="lorClonesTabProfiles">Clone Profiles</button>' +
        '<button type="button" class="lor-btn lor-btn-sm' + (subtab === 'voice_logs' ? ' lor-btn-primary' : '') + '" id="lorClonesTabVoiceLogs">Recorded Voice Logs of Clones</button>' +
      '</div>';

    if (subtab === 'voice_logs') {
      var allLeads = (state.user && Array.isArray(state.user.leads)) ? state.user.leads : [];
      var voiceLogs = allLeads.filter(function (l) { return Boolean(l && l.transcript); });
      var logsHtml = voiceLogs.length
        ? voiceLogs.map(function (l) {
            return (
              '<div class="lor-lead-row">' +
                '<div class="lor-lead-top">' +
                  '<div style="min-width:0">' +
                    '<div class="lor-lead-name">' + esc(l.business || l.name || 'Client') + ' · ' + esc(l.cloneId || 'CLONE_1') + '</div>' +
                    '<div class="lor-lead-sub">' + esc(l.phone || l.email || 'Voice Call') + '</div>' +
                  '</div>' +
                  '<div class="lor-action-bar">' + categoryBadgeHtml(l) + '</div>' +
                '</div>' +
                '<div class="lor-lead-detail" style="margin-top:8px">' +
                  '<div><strong>Recorded Voice Log:</strong> ' + esc(l.transcript) + '</div>' +
                '</div>' +
              '</div>'
            );
          }).join('')
        : '<div class="lor-lead-row"><div class="lor-muted">No recorded voice logs of clones yet. Launch 2x Clones or Auto Call to record voice logs.</div></div>';

      stage.innerHTML =
        '<div class="lor-canvas">' +
          subtabBar +
          '<div class="lor-container-head"><h1 class="lor-title">Recorded Voice Logs of Clones (' + voiceLogs.length + ')</h1></div>' +
          '<div class="lor-list">' + logsHtml + '</div>' +
        '</div>';

      var tProf = el('lorClonesTabProfiles');
      if (tProf) tProf.addEventListener('click', function () { state.clonesSubtab = 'profiles'; renderClonesView(stage); });
      var tLogs = el('lorClonesTabVoiceLogs');
      if (tLogs) tLogs.addEventListener('click', function () { state.clonesSubtab = 'voice_logs'; renderClonesView(stage); });
      return;
    }

    stage.innerHTML =
      '<div class="lor-canvas">' +
        subtabBar +
        '<div class="lor-step-card">' +
          '<div class="lor-step-head">' +
            '<span class="lor-step-tag">millions · 2x Parallel Clones</span>' +
            '<span class="lor-chip is-live">Unlocked</span>' +
          '</div>' +
          '<form id="lorClonesForm" class="lor-inline-form">' +
            '<input id="lorClonesPrompt" class="lor-input" type="text" placeholder="Target audience or city for 2x clones..." value="' + esc(defaultPrompt) + '" />' +
            '<button type="submit" class="lor-btn lor-btn-primary" id="lorLaunchClonesBtn">Launch 2x Clones</button>' +
          '</form>' +
        '</div>' +
        '<div class="lor-clone-grid">' +
          '<div class="lor-clone-card">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">CLONE_1</span>' +
              '<span class="lor-chip ' + (c1.done ? 'is-ok' : (state.running ? 'is-live' : '')) + '">' + esc(c1.status) + '</span>' +
            '</div>' +
            '<div class="lor-muted">' + esc(c1.detail) + '</div>' +
          '</div>' +
          '<div class="lor-clone-card">' +
            '<div class="lor-step-head">' +
              '<span class="lor-step-tag">CLONE_2</span>' +
              '<span class="lor-chip ' + (c2.done ? 'is-ok' : (state.running ? 'is-live' : '')) + '">' + esc(c2.status) + '</span>' +
            '</div>' +
            '<div class="lor-muted">' + esc(c2.detail) + '</div>' +
          '</div>' +
        '</div>' +
      '</div>';

    var tProf2 = el('lorClonesTabProfiles');
    if (tProf2) tProf2.addEventListener('click', function () { state.clonesSubtab = 'profiles'; renderClonesView(stage); });
    var tLogs2 = el('lorClonesTabVoiceLogs');
    if (tLogs2) tLogs2.addEventListener('click', function () { state.clonesSubtab = 'voice_logs'; renderClonesView(stage); });

    var clonesForm = el('lorClonesForm');
    if (clonesForm) {
      clonesForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var inp = el('lorClonesPrompt');
        var prompt = inp ? inp.value.trim() : '';
        if (!prompt) {
          setNotice('Enter a target prompt to launch 2x clones.', true);
          return;
        }
        state.clones = {
          CLONE_1: { status: 'Starting...', detail: prompt },
          CLONE_2: { status: 'Starting...', detail: prompt },
        };
        render();
        global.LorraineW5.dispatchClones({
          prompt: prompt,
          maxClones: 2,
          onLaneUpdate: function (cid, info) {
            state.clones[cid] = info;
            if (state.activeView === 'clones' || state.activeView === 'chat') render();
          },
          onUserUpdate: function (nextUser) {
            state.user = nextUser;
            updateChrome();
            refreshReminders();
          },
        });
      });
    }
  }

  function render() {
    var stage = el('mainStage');
    if (!stage) return;
    updateChrome();

    if (state.loading) {
      stage.innerHTML =
        '<div class="lor-center-box">' +
          '<div class="lor-pulse-line"></div>' +
          '<p class="lor-muted">Loading...</p>' +
        '</div>';
      return;
    }

    var ctx = buildCtx();

    if (!state.trialUnlocked || state.forceInviteGate) {
      global.LorraineAuth.renderTrialGate(stage, ctx);
      return;
    }

    if (!state.authenticated) {
      if (state.requestedAdmin && global.LorraineAuth && typeof global.LorraineAuth.setGateView === 'function') {
        state.requestedAdmin = false;
        global.LorraineAuth.setGateView('admin-login');
        global.LorraineAuth.renderTrialGate(stage, ctx);
        return;
      }
      global.LorraineAuth.renderGuest(stage, ctx);
      return;
    }

    if (state.activeView === 'account') {
      global.LorraineAuth.renderAccount(stage, ctx);
      return;
    }

    if (state.activeView === 'filters') {
      renderFiltersView(stage);
      return;
    }

    if (state.activeView === 'sleep_mode') {
      renderSleepModeView(stage);
      return;
    }

    if (state.activeView === 'appointments') {
      renderAppointmentsView(stage);
      return;
    }

    if (state.activeView === 'materials') {
      renderMaterialsView(stage);
      return;
    }

    if (state.activeView === 'clones') {
      renderClonesView(stage);
      return;
    }

    if (state.activeView === 'the_leads' || state.activeView === 'for_follow_up' || state.activeView === 'successful_appointments' || state.activeView === 'hot_clients' || state.activeView === 'warm_clients' || state.activeView === 'ice_clients') {
      renderContainerView(stage, state.activeView);
      return;
    }

    renderChatView(stage);
  }

  async function refreshState() {
    try {
      var results = await Promise.all([
        fetch('/api/lorraine/trial', { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } }),
        fetch('/api/lorraine/auth', { method: 'GET', credentials: 'same-origin', headers: { Accept: 'application/json' } }),
      ]);
      var trialData = await results[0].json().catch(function () { return {}; });
      var authData = await results[1].json().catch(function () { return {}; });

      state.loading = false;
      state.trialUnlocked = Boolean(results[0].ok && trialData && trialData.valid && !trialData.expired);
      state.trialExpired = Boolean(trialData && trialData.expired);
      state.trialRemainingMs = Number(trialData && trialData.remainingMs) || 0;
      state.earlyAccessJoined = Number(trialData && trialData.earlyAccessJoined) || 0;
      state.dbConfigured = authData.dbConfigured !== false;
      state.oauthConfigured = Boolean(authData.oauthConfigured);
      state.authenticated = Boolean(authData.authenticated && authData.user);
      state.user = authData.user || null;
      state.isAdmin = Boolean((trialData && trialData.isAdmin) || (authData && authData.isAdmin));

      if (!state.trialUnlocked && state.requestedAdmin && global.LorraineAuth && typeof global.LorraineAuth.setGateView === 'function') {
        global.LorraineAuth.setGateView('admin-login');
        state.requestedAdmin = false;
      }

      if (state.trialUnlocked && state.authenticated && state.user && state.requestedTier) {
        var targetTier = state.requestedTier;
        state.requestedTier = '';
        if (getUserTierId(state.user) !== targetTier) {
          if (targetTier !== 't1_basic' && !state.isAdmin) {
            state.activeView = 'account';
            if (global.LorraineAuth && typeof global.LorraineAuth.promptTierPasscode === 'function') {
              global.LorraineAuth.promptTierPasscode(targetTier);
            }
          } else {
            try {
              var tierResp = await fetch('/api/lorraine/auth', {
                method: 'POST',
                credentials: 'same-origin',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'set-tier', tier: targetTier }),
              });
              var tierData = await tierResp.json().catch(function () { return {}; });
              if (tierResp.ok && tierData && tierData.user) {
                state.user = tierData.user;
                setNotice(getTierLabel(targetTier) + ' plan active.', false);
              }
            } catch (_tierErr) {
              // Keep current tier if switch fails silently
            }
          }
        }
      }

      syncFilterGroupsFromStorage();

      render();
      refreshReminders();
    } catch (_err) {
      state.loading = false;
      setNotice('Connection failed.', true);
      render();
    }
  }

  function checkQueryFeedback() {
    try {
      var params = new URLSearchParams(window.location.search);
      var oauth = params.get('oauth');
      var tierParam = params.get('tier') || params.get('plan');
      var adminParam = params.get('admin');
      var inviteParam = params.get('invite');
      var changed = false;

      if (inviteParam === '1' || inviteParam === 'true') {
        state.forceInviteGate = true;
        changed = true;
      }

      if (tierParam) {
        var norm = normalizeClientTier(tierParam);
        if (norm) state.requestedTier = norm;
        changed = true;
      }
      if (adminParam === '1' || adminParam === 'true') {
        state.requestedAdmin = true;
        changed = true;
      }
      if (oauth === 'connected') {
        setNotice('Google connected.', false);
        changed = true;
      } else if (oauth === 'error') {
        setNotice('Google sign-in failed: ' + (params.get('reason') || 'Cancelled'), true);
        changed = true;
      }
      if (changed) {
        window.history.replaceState({}, '', window.location.pathname);
      }
    } catch (_e) {
      // Ignore query parse issues
    }
  }

  function bindEvents() {
    document.querySelectorAll('[data-nav]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var target = btn.getAttribute('data-nav');
        if (!target) return;
        state.activeView = target;
        state.searchQuery = '';
        closeMobileSidebar();
        render();
      });
    });

    var newRunBtn = el('newRunBtn');
    if (newRunBtn) {
      newRunBtn.addEventListener('click', function () {
        if (state.running) stopPipeline();
        state.stream = [];
        state.clones = {};
        state.activeView = 'chat';
        closeMobileSidebar();
        render();
        var inp = el('promptInput');
        if (inp) inp.focus();
      });
    }

    var openBtn = el('openSidebarBtn');
    if (openBtn) openBtn.addEventListener('click', openMobileSidebar);

    var closeBtn = el('closeSidebarBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeMobileSidebar);

    var backdrop = el('sidebarBackdrop');
    if (backdrop) backdrop.addEventListener('click', closeMobileSidebar);

    var stopBtn = el('stopRunBtn');
    if (stopBtn) stopBtn.addEventListener('click', stopPipeline);

    var themeBtn = el('themeToggleBtn');
    function applyTheme(t) {
      var isDark = t === 'dark';
      document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
      if (themeBtn) {
        themeBtn.setAttribute('aria-pressed', isDark ? 'true' : 'false');
        themeBtn.innerHTML = isDark
          ? '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="1" x2="12" y2="3"/><line x1="12" y1="21" x2="12" y2="23"/><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"/><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"/><line x1="1" y1="12" x2="3" y2="12"/><line x1="21" y1="12" x2="23" y2="12"/><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"/><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"/></svg>'
          : '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z"/></svg>';
      }
    }
    var savedTheme = 'light';
    try { savedTheme = localStorage.getItem('lorraine_theme') || 'light'; } catch (_) {}
    applyTheme(savedTheme);
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        var next = document.documentElement.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
        try { localStorage.setItem('lorraine_theme', next); } catch (_) {}
        applyTheme(next);
      });
    }

    var runBtn = el('runBtn');
    var promptInput = el('promptInput');

    if (runBtn && promptInput) {
      runBtn.addEventListener('click', function () {
        handleRun(promptInput.value);
      });
      promptInput.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' && !e.shiftKey) {
          e.preventDefault();
          handleRun(promptInput.value);
        }
      });
      promptInput.addEventListener('input', function () {
        promptInput.style.height = 'auto';
        promptInput.style.height = Math.min(140, promptInput.scrollHeight) + 'px';
      });
    }
  }

  document.addEventListener('DOMContentLoaded', function () {
    checkQueryFeedback();
    bindEvents();
    refreshState();
    reminderTimer = setInterval(refreshReminders, 5 * 60 * 1000);
  });
})(window);

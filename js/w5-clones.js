(function (global) {
  'use strict';

  // Worker 5 ($W5 - Millions Tier): Spawn up to 2x clones running Steps 1-3 in parallel + day-of video call reminders
  function isMillionsEnabled(user) {
    if (!user) return false;
    var ent = user.entitlements || {};
    return user.tier === 't4_millions' || Number(ent.clonesMax) >= 2;
  }

  async function runSingleClone(cloneId, prompt, callbacks) {
    var onUpdate = callbacks.onLaneUpdate || function () {};
    var onUser = callbacks.onUserUpdate || function () {};

    try {
      onUpdate(cloneId, { status: 'Step 1: Researching...', detail: prompt });
      var prep = await global.LorraineW1.runResearchAndPrep(prompt, { count: 4, cloneId: cloneId });
      if (prep.user) onUser(prep.user);

      var leads = prep.leads || [];
      onUpdate(cloneId, {
        status: 'Step 2: Concurrent Outreach',
        detail: leads.length + ' leads appended',
      });

      for (var i = 0; i < leads.length; i += 1) {
        var lead = leads[i];
        onUpdate(cloneId, {
          status: 'Step 2: Outreach (' + (i + 1) + '/' + leads.length + ')',
          detail: lead.business || lead.name || 'Lead',
        });

        var outreach = await global.LorraineW2.fireConcurrentOutreach(lead, {
          channels: ['call', 'email', 'sms'],
          cloneId: cloneId,
        }).catch(function () { return null; });
        if (outreach && outreach.user) onUser(outreach.user);

        onUpdate(cloneId, {
          status: 'Step 3: Categorizing (' + (i + 1) + '/' + leads.length + ')',
          detail: lead.business || 'Routing',
        });

        var post = await global.LorraineW4.runPostCallAsync({
          lead: lead,
          transcript: 'Autonomous clone outreach completed for ' + (lead.business || 'prospect'),
          callDurationSec: 25,
          cloneId: cloneId,
        });
        if (post && post.user) onUser(post.user);
      }

      onUpdate(cloneId, {
        status: 'Complete',
        detail: leads.length + ' leads processed',
        done: true,
      });
    } catch (err) {
      onUpdate(cloneId, {
        status: 'Stopped',
        detail: (err && err.message) || 'Clone halted',
        done: true,
      });
    }
  }

  async function dispatchClones(opts) {
    var options = opts || {};
    var maxClones = Math.min(2, Math.max(1, Number(options.maxClones) || 2));
    var cloneIds = maxClones >= 2 ? ['CLONE_1', 'CLONE_2'] : ['CLONE_1'];

    await Promise.all(
      cloneIds.map(function (cid) {
        return runSingleClone(cid, options.prompt, {
          onLaneUpdate: options.onLaneUpdate,
          onUserUpdate: options.onUserUpdate,
        });
      })
    );
  }

  async function checkDayOfReminders(onReminders) {
    try {
      var resp = await fetch('/api/lorraine/pipeline?op=day-reminders', {
        method: 'GET',
        credentials: 'same-origin',
        headers: { Accept: 'application/json' },
      });
      var data = await resp.json().catch(function () { return {}; });
      if (resp.ok && data && data.ok && typeof onReminders === 'function') {
        onReminders(Array.isArray(data.reminders) ? data.reminders : [], data.todayKey || '');
      }
    } catch (_err) {
      // Ignore silent reminder poll failure
    }
  }

  global.LorraineW5 = {
    isMillionsEnabled: isMillionsEnabled,
    dispatchClones: dispatchClones,
    checkDayOfReminders: checkDayOfReminders,
  };
})(window);

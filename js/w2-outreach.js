(function (global) {
  'use strict';

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  // Worker 2 ($W2): Auto Call (on-screen Pitch Script) + Auto Email + Auto SMS simultaneously
  async function fireConcurrentOutreach(lead, opts) {
    var options = opts || {};
    var resp = await fetch('/api/lorraine/pipeline', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'outreach-concurrent',
        leadId: lead && lead.id,
        channels: options.channels || ['call', 'email', 'sms'],
        cloneId: options.cloneId || '',
      }),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || 'Outreach dispatch failed');
    }
    return data;
  }

  async function runContainerAction(container, channel, leadIds) {
    var resp = await fetch('/api/lorraine/pipeline', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'batch-container-action',
        container: container,
        channel: channel,
        leadIds: Array.isArray(leadIds) ? leadIds : undefined,
      }),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || 'Action failed');
    }
    return data;
  }

  function statusChip(label, res) {
    if (!res) return '<span class="lor-chip">' + esc(label) + ': Pending</span>';
    if (res.ok) return '<span class="lor-chip is-ok">' + esc(label) + ': Active</span>';
    if (res.skipped) return '<span class="lor-chip">' + esc(label) + ': ' + esc(res.reason || 'Skipped') + '</span>';
    return '<span class="lor-chip is-hot">' + esc(label) + ': ' + esc(res.reason || 'Failed') + '</span>';
  }

  function renderSlotPanel(slotPanel) {
    if (!slotPanel) return '';
    if (slotPanel.loading) {
      return '<div class="lor-slot-panel"><span class="lor-muted">Checking availability...</span></div>';
    }
    if (slotPanel.booked) {
      var b = slotPanel.booked;
      return (
        '<div class="lor-slot-panel">' +
          '<div class="lor-step-head">' +
            '<span class="lor-step-tag">' + esc(slotPanel.mode === 'zoom' ? 'Video Call Booked' : 'Calendar Slot Booked') + '</span>' +
            '<span class="lor-chip is-ok">Confirmed</span>' +
          '</div>' +
          '<div class="lor-muted">' + esc((b.clientName || 'Lead') + (b.timeLabel ? ' · ' + b.timeLabel : '')) + '</div>' +
          '<div class="lor-action-bar">' +
            (b.joinUrl ? '<a href="' + esc(b.joinUrl) + '" target="_blank" rel="noopener" class="lor-btn lor-btn-sm lor-btn-primary">Join Video</a>' : '') +
            (b.googleHtmlLink ? '<a href="' + esc(b.googleHtmlLink) + '" target="_blank" rel="noopener" class="lor-btn lor-btn-sm">Open Event</a>' : '') +
          '</div>' +
        '</div>'
      );
    }
    var slots = Array.isArray(slotPanel.slots) ? slotPanel.slots : [];
    return (
      '<div class="lor-slot-panel">' +
        '<div class="lor-step-head">' +
          '<span class="lor-step-tag">' + esc(slotPanel.mode === 'zoom' ? 'Shared Host Video Slots' : 'Conflict-Free Calendar Slots') + '</span>' +
          '<button type="button" id="lorCloseSlotPanel" class="lor-drawer-clear">Close</button>' +
        '</div>' +
        (slots.length
          ? '<div class="lor-slot-grid">' +
              slots.slice(0, 8).map(function (s) {
                return '<button type="button" class="lor-btn lor-btn-sm" data-book-slot-iso="' + esc(s.startIso) + '" data-book-slot-mode="' + esc(slotPanel.mode) + '">' + esc(s.label || s.timeLabel || s.startIso) + '</button>';
              }).join('') +
            '</div>'
          : '<div class="lor-muted">No open slots left today.</div>') +
      '</div>'
    );
  }

  function renderActiveCallCard(opts) {
    var lead = opts.lead || {};
    var idx = opts.index || 0;
    var total = opts.total || 1;
    var script = opts.script || lead.callScript || {};
    var results = opts.results || {};
    var callInfo = results.call || {};
    var telHref = callInfo.telHref || (lead.phone ? 'tel:' + String(lead.phone).replace(/[^+\d]/g, '') : '');
    var smsHref = lead.phone
      ? 'sms:' + String(lead.phone).replace(/[^+\d]/g, '') + (lead.smsPitch ? '?body=' + encodeURIComponent(lead.smsPitch) : '')
      : '';
    var transcriptText = opts.transcript || '';
    var listening = Boolean(opts.listening);
    var ent = opts.entitlements || {};
    var voipBusy = Boolean(opts.voipBusy);
    var slotPanelHtml = renderSlotPanel(opts.slotPanel);

    return (
      '<div class="lor-call-card" id="lorActiveCallCard">' +
        '<div class="lor-call-head">' +
          '<div>' +
            '<span class="lor-step-tag">Step 2 + 3A · Lead ' + (idx + 1) + ' of ' + total + '</span>' +
            '<div class="lor-call-biz">' + esc(lead.business || lead.name || 'Prospect') + '</div>' +
            '<div class="lor-call-meta">' +
              esc([lead.name, lead.phone, lead.email, lead.location].filter(Boolean).join(' · ')) +
            '</div>' +
          '</div>' +
          '<div class="lor-chips">' +
            statusChip('Auto Call', results.call) +
            statusChip('Auto Email', results.email) +
            statusChip('Auto SMS', results.sms) +
          '</div>' +
        '</div>' +

        '<div class="lor-script-box">' +
          '<div class="lor-step-tag">Auto Pitch Script</div>' +
          '<div class="lor-script-line"><span class="lor-script-k">Open</span>' + esc(script.opening || 'Hi, calling to share tailored financial protection options.') + '</div>' +
          '<div class="lor-script-line"><span class="lor-script-k">Hook</span>' + esc(script.hook || 'We help local owners protect key income and family goals.') + '</div>' +
          '<div class="lor-script-line"><span class="lor-script-k">Ask</span>' + esc(script.discovery || 'How are you currently handling business or personal coverage?') + '</div>' +
          '<div class="lor-script-line"><span class="lor-script-k">Close</span>' + esc(script.close || 'Can we schedule a brief 10-minute video review this week?') + '</div>' +
        '</div>' +

        '<div class="lor-transcribe-box">' +
          '<div class="lor-step-head">' +
            '<span class="lor-step-tag">Live Auto Transcription</span>' +
            '<span class="lor-chip ' + (listening ? 'is-live' : '') + '" id="lorMicBadge">' + (listening ? 'Listening' : 'Manual / Ready') + '</span>' +
          '</div>' +
          '<div class="lor-transcribe-log" id="lorTranscriptLog">' +
            esc(transcriptText || 'Waiting for speech or call notes...') +
          '</div>' +
          '<form id="lorTranscriptForm" class="lor-inline-form">' +
            '<input id="lorTranscriptInput" class="lor-input" type="text" placeholder="Type live call note or outcome and press Enter..." autocomplete="off" />' +
            '<button type="submit" class="lor-btn lor-btn-sm">Add</button>' +
          '</form>' +
        '</div>' +

        slotPanelHtml +

        '<div class="lor-action-bar">' +
          (telHref ? '<a href="' + esc(telHref) + '" class="lor-btn">Dial Phone</a>' : '') +
          (smsHref ? '<a href="' + esc(smsHref) + '" class="lor-btn">Native SMS</a>' : '') +
          (ent.voip ? '<button type="button" id="lorVoipDialBtn" class="lor-btn"' + (voipBusy ? ' disabled' : '') + '>' + (voipBusy ? 'Dialing...' : 'In-App Call') + '</button>' : '') +
          (ent.calAi ? '<button type="button" id="lorCalSlotsBtn" class="lor-btn">Calendar Slot</button>' : '') +
          (ent.zoom ? '<button type="button" id="lorZoomSlotsBtn" class="lor-btn">Book Video Call</button>' : '') +
          '<button type="button" id="lorNextLeadBtn" class="lor-btn lor-btn-primary">' +
            (idx + 1 < total ? 'Next Lead (Run Post-Call)' : 'Finish &amp; Categorize') +
          '</button>' +
          '<button type="button" id="lorEndQueueBtn" class="lor-btn">End Call</button>' +
        '</div>' +
      '</div>'
    );
  }

  global.LorraineW2 = {
    fireConcurrentOutreach: fireConcurrentOutreach,
    runContainerAction: runContainerAction,
    renderActiveCallCard: renderActiveCallCard,
  };
})(window);

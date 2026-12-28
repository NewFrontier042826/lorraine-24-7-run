(function (global) {
  'use strict';

  var PALETTE = {
    bg: '#ffffff',
    surface: '#faf9fd',
    muted: '#f5f3ff',
    ink: '#14121a',
    ink2: '#575266',
    ink3: '#8e889e',
    line: '#e7e3f0',
    lineStrong: '#d4cce6',
    purple: '#6d28d9',
    purpleDark: '#5b21b6',
    purpleSoft: '#ede9fe',
    green: '#047857',
    greenBg: '#ecfdf5',
    amber: '#b45309',
    amberBg: '#fffbeb',
  };

  var ICON_CLOSE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  var ICON_PLAY = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4l14 8-14 8z"/></svg>';
  var ICON_PAUSE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
  var ICON_SOUND_ON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  var ICON_SOUND_OFF = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

  var ICON_EXPAND = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>';

  var REELS = {
    t1_basic: {
      tag: 'Tier 1 · Tens · from $15/mo',
      ctaTitle: 'Start with clean, structured outreach.',
      ctaSub: 'Radial filter discovery, ready pitch scripts, and 5-day follow-up tracking in one workspace.',
      ctaLabel: 'Join for an early access',
      ctaHref: '/beta/?tier=t1_basic&invite=1',
      scenes: [
        {
          step: 'Step 01 · Navigation',
          title: 'Select 6 targets. Tap Run.',
          sub: 'Minimal left rail and radial filter wheel keep every search effortless.',
          nav: 'New Run',
          kind: 'radial',
          duration: 4500,
        },
        {
          step: 'Step 02 · Filters Container',
          title: 'Verified leads populate cleanly.',
          sub: 'Tens organizes matches into Filters with phone, email, and city ready.',
          nav: 'Filters',
          kind: 'filters',
          duration: 4500,
        },
        {
          step: 'Step 03 · 1-Tap Channels',
          title: 'Pitch scripts beside every lead.',
          sub: 'Open, Hook, Ask, and Close scripts sit right next to Call, SMS, and Email.',
          nav: 'Filters',
          kind: 'script',
          duration: 4500,
        },
        {
          step: 'Step 04 · Follow-Up',
          title: '5-day follow-ups tracked automatically.',
          sub: 'Glide into Follow-ups to review notes, status, and queued next touches.',
          nav: 'Follow-ups',
          kind: 'followup',
          duration: 4500,
        },
      ],
    },
    t2_pro: {
      tag: 'Tier 2 · Hundreds · from $39/mo',
      ctaTitle: 'Tap Run and start calling instantly.',
      ctaSub: 'Hundreds skips the manual list, auto-dials on Run, syncs calendar availability, and alerts before meetings.',
      ctaLabel: 'Admin Access',
      ctaHref: '/beta/?tier=t2_pro&admin=1',
      scenes: [
        {
          step: 'Step 01 · Zero Friction',
          title: 'Tap Run. Skip the manual list.',
          sub: 'Hundreds launches outreach immediately instead of stopping at static filters.',
          nav: 'New Run',
          kind: 'radial_pro',
          duration: 4500,
        },
        {
          step: 'Step 02 · Concurrent Outreach',
          title: 'Auto Call, SMS, and Email fire together.',
          sub: 'Live voice waveform, active channel chips, and real-time transcription stream inline.',
          nav: 'New Run',
          kind: 'autocall',
          duration: 4500,
        },
        {
          step: 'Step 03 · Calendar Sync',
          title: 'Busy hours skipped automatically.',
          sub: 'Google Calendar conflicts are detected and bypassed before any slot is offered.',
          nav: 'Follow-ups',
          kind: 'calendar',
          duration: 4500,
        },
        {
          step: 'Step 04 · Smart Alerts',
          title: 'Pre-meeting reminder to pitch in 1 tap.',
          sub: 'Voice and screen alert surfaces your exact client pitch the moment you tap.',
          nav: 'Follow-ups',
          kind: 'reminder_pitch',
          duration: 4500,
        },
      ],
    },
    t3_enterprise: {
      tag: 'Tier 3 · Thousands · from $99/mo',
      ctaTitle: 'Book and host video calls with zero collisions.',
      ctaSub: 'Auto-call qualification, instant Zoom links, and one shared host safely locked across your team.',
      ctaLabel: 'Admin Access',
      ctaHref: '/beta/?tier=t3_enterprise&admin=1',
      scenes: [
        {
          step: 'Step 01 · Auto-Call Intent',
          title: 'Live call captures booking intent.',
          sub: 'Auto Call transcribes prospect agreement and prepares a video slot on screen.',
          nav: 'New Run',
          kind: 'autocall_intent',
          duration: 4500,
        },
        {
          step: 'Step 02 · Inline Booking',
          title: 'Auto-booked video call & join link.',
          sub: 'Generate the meeting room and calendar invite inside the call card — zero app-switching.',
          nav: 'New Run',
          kind: 'zoom_book',
          duration: 4500,
        },
        {
          step: 'Step 03 · Shared Host Lock',
          title: 'One paid video host, shared cleanly.',
          sub: 'Agent A locks 2:00 PM; Agent B is auto-routed to 3:00 PM with zero overlap.',
          nav: 'Follow-ups',
          kind: 'shared_host',
          duration: 4500,
        },
        {
          step: 'Step 04 · Conflict-Free Close',
          title: 'Zero double-booked meetings.',
          sub: 'Team availability and embedded join links stay synchronized in real time.',
          nav: 'Follow-ups',
          kind: 'zoom_ready',
          duration: 4500,
        },
      ],
    },
    t4_millions: {
      tag: 'Tier 4 · Millions · from $299/mo',
      ctaTitle: 'Multiply your output with 2x self-clones.',
      ctaSub: 'Run two autonomous pipelines in parallel with live routing and calm day-of appointment alerts.',
      ctaLabel: 'Admin Access',
      ctaHref: '/beta/?tier=t4_millions&admin=1',
      scenes: [
        {
          step: 'Step 01 · Unlocked Navigation',
          title: 'Clones unlocked. Single Run launches all.',
          sub: 'Select your target once and activate autonomous 2x parallel execution.',
          nav: 'Clones',
          kind: 'clones_nav',
          duration: 4500,
        },
        {
          step: 'Step 02 · 2x Self-Clones',
          title: 'CLONE_1 and CLONE_2 run in parallel.',
          sub: 'Both lanes execute Research, Concurrent Outreach, and Routing independently.',
          nav: 'Clones',
          kind: 'clones_split',
          duration: 4500,
        },
        {
          step: 'Step 03 · Auto Routing',
          title: 'Hot leads follow up. Cold leads sort.',
          sub: 'Live transcription categorizes outcomes into Follow-ups and Cold Clients automatically.',
          nav: 'Follow-ups',
          kind: 'routing',
          duration: 4500,
        },
        {
          step: 'Step 04 · Calm Focus',
          title: 'Alerted only on video call day.',
          sub: 'A quiet top bar surfaces today\'s scheduled video appointment — zero noise.',
          nav: 'Follow-ups',
          kind: 'dayof',
          duration: 4500,
        },
      ],
    },
  };

  function easeOutCubic(t) {
    var k = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - k, 3);
  }

  function easeInOutCubic(t) {
    var k = Math.max(0, Math.min(1, t));
    return k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2;
  }

  function roundRect(ctx, x, y, w, h, r) {
    var radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function formatTime(ms) {
    var sec = Math.max(0, Math.floor(ms / 1000));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function createSfx() {
    var ctx = null;
    var muted = false;

    function getCtx() {
      if (muted) return null;
      if (!ctx) {
        var AudioCtx = global.AudioContext || global.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
      }
      if (ctx.state === 'suspended') ctx.resume().catch(function () {});
      return ctx;
    }

    function unlock() {
      getCtx();
    }

    function tone(freq, dur, vol, type, endFreq) {
      var c = getCtx();
      if (!c) return;
      var now = c.currentTime;
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + (dur || 0.22));
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(vol || 0.035, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (dur || 0.22));
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + (dur || 0.22) + 0.03);
    }

    function stepChange(idx) {
      var notes = [392.0, 440.0, 523.25, 587.33];
      var base = notes[idx % notes.length];
      tone(base * 0.75, 0.16, 0.025, 'sine', base);
      setTimeout(function () {
        tone(base, 0.24, 0.032, 'triangle');
      }, 45);
    }

    function tap() {
      tone(760, 0.065, 0.035, 'triangle', 420);
    }

    function pop(idx) {
      var scale = [523.25, 587.33, 659.25, 783.99];
      tone(scale[(idx || 0) % scale.length], 0.12, 0.024, 'sine');
    }

    function ring() {
      tone(659.25, 0.14, 0.026, 'sine');
      setTimeout(function () {
        tone(880.0, 0.18, 0.026, 'sine');
      }, 130);
    }

    function success() {
      tone(523.25, 0.16, 0.028, 'triangle');
      setTimeout(function () {
        tone(659.25, 0.28, 0.03, 'sine');
      }, 90);
    }

    function finishChord() {
      [392.0, 493.88, 587.33, 783.99].forEach(function (f, i) {
        setTimeout(function () {
          tone(f, 0.55, 0.022, 'sine');
        }, i * 50);
      });
    }

    return {
      unlock: unlock,
      stepChange: stepChange,
      tap: tap,
      pop: pop,
      ring: ring,
      success: success,
      finishChord: finishChord,
      setMuted: function (m) {
        muted = Boolean(m);
        if (!muted) unlock();
      },
      isMuted: function () { return muted; },
      dispose: function () {
        if (ctx && ctx.state !== 'closed') {
          ctx.close().catch(function () {});
        }
        ctx = null;
      },
    };
  }

  function drawPointer(ctx, x, y, tapProgress) {
    ctx.save();
    if (tapProgress > 0 && tapProgress < 1) {
      ctx.strokeStyle = 'rgba(109, 40, 217, ' + (0.45 * (1 - tapProgress)).toFixed(3) + ')';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 5 + tapProgress * 18, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.translate(x, y);
    ctx.fillStyle = PALETTE.ink;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(0, 15);
    ctx.lineTo(4.2, 11.4);
    ctx.lineTo(7.4, 17);
    ctx.lineTo(9.8, 15.8);
    ctx.lineTo(6.6, 10.2);
    ctx.lineTo(11.6, 10.2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  function drawChip(ctx, x, y, text, fg, bg, border) {
    ctx.save();
    ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    var tw = ctx.measureText(text).width;
    var w = tw + 14;
    var h = 19;
    roundRect(ctx, x, y, w, h, 9.5);
    ctx.fillStyle = bg || PALETTE.muted;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = fg || PALETTE.purpleDark;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + w / 2, y + h / 2 + 0.5);
    ctx.restore();
    return w;
  }

  function drawUiShell(ctx, box, activeNav, clonesUnlocked) {
    var x = box.x;
    var y = box.y;
    var w = box.w;
    var h = box.h;
    var sideW = Math.max(96, Math.min(138, w * 0.25));

    // Outer card shadow & frame
    ctx.save();
    ctx.shadowColor = 'rgba(20, 18, 26, 0.08)';
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 10;
    roundRect(ctx, x, y, w, h, 14);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.restore();

    roundRect(ctx, x, y, w, h, 14);
    ctx.strokeStyle = PALETTE.lineStrong;
    ctx.lineWidth = 1;
    ctx.stroke();

    // Left sidebar
    ctx.save();
    ctx.beginPath();
    roundRect(ctx, x, y, w, h, 14);
    ctx.clip();

    ctx.fillStyle = PALETTE.surface;
    ctx.fillRect(x, y, sideW, h);
    ctx.strokeStyle = PALETTE.line;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + sideW, y);
    ctx.lineTo(x + sideW, y + h);
    ctx.stroke();

    // Brand dot + Lorraine
    ctx.fillStyle = PALETTE.purple;
    ctx.beginPath();
    ctx.arc(x + 16, y + 20, 3.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('Lorraine', x + 25, y + 20);

    // + New Run pill
    roundRect(ctx, x + 10, y + 36, sideW - 20, 22, 11);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.strokeStyle = activeNav === 'New Run' ? PALETTE.purple : PALETTE.lineStrong;
    ctx.stroke();
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('+ New Run', x + 20, y + 47.5);

    var navItems = [
      { label: 'Filters', count: '1' },
      { label: 'Follow-ups', count: '3' },
      { label: 'Cold Clients', count: '1' },
      { label: 'Sleep Mode', count: '' },
      { label: 'Clones', count: clonesUnlocked ? '2x' : '' },
    ];

    navItems.forEach(function (item, idx) {
      var iy = y + 68 + idx * 24;
      var isAct = activeNav === item.label;
      if (isAct) {
        roundRect(ctx, x + 8, iy, sideW - 16, 20, 6);
        ctx.fillStyle = PALETTE.purpleSoft;
        ctx.fill();
      }
      ctx.fillStyle = isAct ? PALETTE.purpleDark : (item.label === 'Clones' && !clonesUnlocked ? PALETTE.ink3 : PALETTE.ink2);
      ctx.font = (isAct ? '600 ' : '500 ') + '9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(item.label, x + 15, iy + 10.5);
      if (item.count) {
        ctx.fillStyle = isAct ? PALETTE.purpleDark : PALETTE.ink3;
        ctx.textAlign = 'right';
        ctx.fillText(item.count, x + sideW - 14, iy + 10.5);
      }
    });

    // Top bar of stage
    var sx = x + sideW;
    var sw = w - sideW;
    ctx.strokeStyle = PALETTE.line;
    ctx.beginPath();
    ctx.moveTo(sx, y + 34);
    ctx.lineTo(x + w, y + 34);
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink;
    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText(activeNav || 'Lorraine', sx + 14, y + 18);

    ctx.restore();

    return {
      x: sx + 14,
      y: y + 42,
      w: sw - 28,
      h: h - 52,
      sideX: x,
      sideW: sideW,
    };
  }

  function drawRadialScene(ctx, stage, progress, isPro) {
    var cx = stage.x + stage.w * 0.5;
    var cy = stage.y + stage.h * 0.52;
    var outerR = Math.min(stage.w, stage.h) * 0.39;
    var innerR = outerR * 0.34;
    var labels = ['Age', 'Location', 'Role', 'Industry', 'Signal', 'Contact'];
    var litCount = Math.min(6, Math.floor(progress * 8));

    for (var i = 0; i < 6; i++) {
      var a0 = -Math.PI / 2 + (i * Math.PI * 2) / 6 + 0.03;
      var a1 = -Math.PI / 2 + ((i + 1) * Math.PI * 2) / 6 - 0.03;
      var amid = (a0 + a1) / 2;
      var isLit = i < litCount;
      var push = isLit && i === litCount - 1 ? 3 : 0;
      ctx.save();
      ctx.translate(Math.cos(amid) * push, Math.sin(amid) * push);
      ctx.beginPath();
      ctx.arc(cx, cy, outerR, a0, a1);
      ctx.arc(cx, cy, innerR, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = isLit ? PALETTE.purpleSoft : PALETTE.surface;
      ctx.fill();
      ctx.strokeStyle = isLit ? PALETTE.purple : PALETTE.lineStrong;
      ctx.lineWidth = isLit ? 1.5 : 1;
      ctx.stroke();

      var lr = (innerR + outerR) / 2;
      ctx.fillStyle = isLit ? PALETTE.purpleDark : PALETTE.ink2;
      ctx.font = '600 9px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], cx + Math.cos(amid) * lr, cy + Math.sin(amid) * lr);
      ctx.restore();
    }

    var ready = progress > 0.65;
    var tap = ready ? Math.max(0, (progress - 0.72) / 0.22) : 0;
    var btnScale = tap > 0 && tap < 0.35 ? 0.93 : 1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(btnScale, btnScale);
    ctx.beginPath();
    ctx.arc(0, 0, innerR - 3, 0, Math.PI * 2);
    ctx.fillStyle = ready ? PALETTE.purple : PALETTE.bg;
    ctx.fill();
    ctx.strokeStyle = ready ? PALETTE.purple : PALETTE.lineStrong;
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.fillStyle = ready ? '#ffffff' : PALETTE.ink3;
    ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Run', 0, 0);
    ctx.restore();

    if (isPro && progress > 0.78) {
      drawChip(ctx, stage.x + stage.w - 134, stage.y + 4, 'Auto Call Triggered', PALETTE.purpleDark, PALETTE.purpleSoft, PALETTE.purple);
    }

    var px = cx + Math.cos(-0.6 + progress * 2.2) * (ready ? 4 : outerR * 0.65);
    var py = cy + Math.sin(-0.6 + progress * 2.2) * (ready ? 4 : outerR * 0.65);
    if (ready) {
      var pMove = easeInOutCubic((progress - 0.65) / 0.14);
      px = cx + (1 - pMove) * 42;
      py = cy + (1 - pMove) * 28;
    }
    drawPointer(ctx, px, py, tap);
  }

  function drawFiltersScene(ctx, stage, progress, showScript) {
    var rows = [
      { biz: 'Kape Heneral', meta: '+63447942811 · Malolos', badge: 'New' },
      { biz: 'Barista Loft', meta: '+639175551234 · Malolos', badge: 'New' },
      { biz: 'Casa San Pablo Cafe', meta: '+63448123456 · Ortigas', badge: 'New' },
    ];
    var rowH = 38;
    rows.forEach(function (r, idx) {
      var enter = easeOutCubic(Math.max(0, Math.min(1, (progress - idx * 0.1) / 0.25)));
      var ry = stage.y + 6 + idx * (rowH + 7);
      ctx.save();
      ctx.globalAlpha = enter;
      ctx.translate(0, (1 - enter) * 10);
      roundRect(ctx, stage.x, ry, stage.w, rowH, 8);
      ctx.fillStyle = idx === 0 && showScript ? PALETTE.surface : PALETTE.bg;
      ctx.fill();
      ctx.strokeStyle = idx === 0 && showScript ? PALETTE.purple : PALETTE.line;
      ctx.lineWidth = 1;
      ctx.stroke();

      ctx.fillStyle = PALETTE.ink;
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(r.biz, stage.x + 10, ry + 14);
      ctx.fillStyle = PALETTE.ink2;
      ctx.font = '400 8.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(r.meta, stage.x + 10, ry + 27);

      if (stage.w > 240) {
        drawChip(ctx, stage.x + stage.w - 168, ry + 9.5, 'Auto Call', PALETTE.ink, PALETTE.bg, PALETTE.lineStrong);
        drawChip(ctx, stage.x + stage.w - 110, ry + 9.5, 'Auto SMS', PALETTE.ink, PALETTE.bg, PALETTE.lineStrong);
        drawChip(ctx, stage.x + stage.w - 54, ry + 9.5, 'Email', PALETTE.ink, PALETTE.bg, PALETTE.lineStrong);
      }
      ctx.restore();
    });

    if (showScript) {
      var sy = stage.y + 144;
      var sEnter = easeOutCubic(Math.min(1, progress / 0.35));
      ctx.save();
      ctx.globalAlpha = sEnter;
      roundRect(ctx, stage.x, sy, stage.w, Math.max(46, stage.h - 148), 9);
      ctx.fillStyle = PALETTE.muted;
      ctx.fill();
      ctx.strokeStyle = PALETTE.purpleSoft;
      ctx.stroke();
      ctx.fillStyle = PALETTE.purpleDark;
      ctx.font = '700 8.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('READY PITCH SCRIPT', stage.x + 10, sy + 14);
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '400 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('Open: Hi Kape Heneral, sharing a quick income & staff coverage brief.', stage.x + 10, sy + 30);
      ctx.restore();
    }
  }

  function drawFollowupScene(ctx, stage, progress) {
    var items = [
      { name: 'Kape Heneral', day: 'Day 2 of 5', status: 'Warm', fg: PALETTE.amber, bg: PALETTE.amberBg },
      { name: 'Ortigas Bistro', day: 'Day 1 of 5', status: 'Hot', fg: PALETTE.green, bg: PALETTE.greenBg },
      { name: 'The Yard Cafe', day: 'Day 4 of 5', status: 'Queued', fg: PALETTE.purpleDark, bg: PALETTE.purpleSoft },
    ];
    items.forEach(function (it, idx) {
      var enter = easeOutCubic(Math.max(0, Math.min(1, (progress - idx * 0.12) / 0.25)));
      var ry = stage.y + 8 + idx * 52;
      ctx.save();
      ctx.globalAlpha = enter;
      roundRect(ctx, stage.x, ry, stage.w, 44, 9);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.strokeStyle = PALETTE.line;
      ctx.stroke();
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(it.name, stage.x + 12, ry + 16);
      ctx.fillStyle = PALETTE.ink2;
      ctx.font = '400 9px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(it.day + ' · Auto email & SMS synced', stage.x + 12, ry + 31);
      drawChip(ctx, stage.x + stage.w - 64, ry + 12, it.status, it.fg, it.bg, null);
      ctx.restore();
    });
  }

  function drawAutoCallScene(ctx, stage, progress, nowSec, intentMode) {
    roundRect(ctx, stage.x, stage.y + 4, stage.w, stage.h - 10, 10);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.strokeStyle = PALETTE.lineStrong;
    ctx.stroke();

    ctx.fillStyle = PALETTE.purple;
    ctx.font = '700 8.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('ACTIVE AUTO CALL · LIVE', stage.x + 12, stage.y + 18);

    ctx.fillStyle = PALETTE.ink;
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('Kape Heneral · +63 44 794 2811', stage.x + 12, stage.y + 36);

    var cx = stage.x + 12;
    cx += drawChip(ctx, cx, stage.y + 46, 'Auto Call: Active', PALETTE.green, PALETTE.greenBg, null) + 6;
    cx += drawChip(ctx, cx, stage.y + 46, 'Auto Email: Sent', PALETTE.green, PALETTE.greenBg, null) + 6;
    drawChip(ctx, cx, stage.y + 46, 'Auto SMS: Sent', PALETTE.green, PALETTE.greenBg, null);

    // Voice waveform
    var wy = stage.y + 84;
    for (var b = 0; b < 24; b++) {
      var bh = 4 + Math.abs(Math.sin(nowSec * 5 + b * 0.55)) * 16;
      roundRect(ctx, stage.x + 12 + b * 7, wy - bh / 2, 3.5, bh, 1.75);
      ctx.fillStyle = PALETTE.purple;
      ctx.fill();
    }

    // Live transcript box
    var ty = stage.y + 106;
    roundRect(ctx, stage.x + 12, ty, stage.w - 24, 58, 8);
    ctx.fillStyle = PALETTE.surface;
    ctx.fill();
    ctx.strokeStyle = PALETTE.line;
    ctx.stroke();

    ctx.fillStyle = PALETTE.ink2;
    ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    var line1 = intentMode
      ? 'Prospect: "Yes, let us book a quick video call tomorrow."'
      : 'Transcript: "Sharing the 1-page coverage plan now..."';
    var line2 = intentMode && progress > 0.55
      ? 'Intent detected: Hot -> Ready to generate video link'
      : 'Sentiment: Interested · Follow-up sequence armed';
    ctx.fillText(line1, stage.x + 22, ty + 20);
    if (progress > 0.35) {
      ctx.fillStyle = PALETTE.purpleDark;
      ctx.fillText(line2, stage.x + 22, ty + 40);
    }
  }

  function drawCalendarScene(ctx, stage, progress) {
    var slots = [
      { time: '10:00 AM', label: 'Team Standup (Busy — Skipped)', busy: true },
      { time: '11:30 AM', label: 'Client Review (Busy — Skipped)', busy: true },
      { time: '02:00 PM', label: 'Open Slot — Auto-Selected', busy: false },
      { time: '03:30 PM', label: 'Open Slot — Available', busy: false },
    ];
    slots.forEach(function (s, idx) {
      var enter = easeOutCubic(Math.max(0, Math.min(1, (progress - idx * 0.1) / 0.25)));
      var sy = stage.y + 6 + idx * 41;
      var selected = !s.busy && idx === 2 && progress > 0.52;
      ctx.save();
      ctx.globalAlpha = enter;
      roundRect(ctx, stage.x, sy, stage.w, 34, 8);
      ctx.fillStyle = selected ? PALETTE.purpleSoft : (s.busy ? PALETTE.surface : PALETTE.bg);
      ctx.fill();
      ctx.strokeStyle = selected ? PALETTE.purple : PALETTE.line;
      ctx.lineWidth = selected ? 1.5 : 1;
      ctx.stroke();

      ctx.fillStyle = s.busy ? PALETTE.ink3 : PALETTE.ink;
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(s.time, stage.x + 12, sy + 17);
      ctx.fillStyle = selected ? PALETTE.purpleDark : (s.busy ? PALETTE.ink3 : PALETTE.ink2);
      ctx.font = '500 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(s.label, stage.x + 76, sy + 17);
      ctx.restore();
    });
  }

  function drawReminderPitchScene(ctx, stage, progress) {
    var tap = progress > 0.45 && progress < 0.65 ? (progress - 0.45) / 0.2 : 0;
    roundRect(ctx, stage.x, stage.y + 6, stage.w, 46, 10);
    ctx.fillStyle = PALETTE.purpleSoft;
    ctx.fill();
    ctx.strokeStyle = PALETTE.purple;
    ctx.stroke();

    ctx.fillStyle = PALETTE.purpleDark;
    ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('Meeting in 15 min · Kape Heneral', stage.x + 12, stage.y + 23);
    ctx.fillStyle = PALETTE.ink2;
    ctx.font = '400 9px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('Voice & screen reminder active', stage.x + 12, stage.y + 39);
    drawChip(ctx, stage.x + stage.w - 86, stage.y + 19, 'Open Pitch', '#ffffff', PALETTE.purple, null);

    if (progress > 0.5) {
      var pEnter = easeOutCubic((progress - 0.5) / 0.28);
      var py = stage.y + 64 + (1 - pEnter) * 12;
      ctx.save();
      ctx.globalAlpha = pEnter;
      roundRect(ctx, stage.x, py, stage.w, Math.max(82, stage.h - 72), 10);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.strokeStyle = PALETTE.lineStrong;
      ctx.stroke();
      ctx.fillStyle = PALETTE.purple;
      ctx.font = '700 8.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('1-TAP CLIENT PITCH OPENED', stage.x + 12, py + 18);
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('1-Page Protection Overview · Kape Heneral', stage.x + 12, py + 36);
      ctx.fillStyle = PALETTE.ink2;
      ctx.font = '400 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('1. Coverage check  2. Key-owner protection  3. 10-min review', stage.x + 12, py + 56);
      ctx.restore();
    }

    drawPointer(ctx, stage.x + stage.w - 50, stage.y + 28, tap);
  }

  function drawZoomScene(ctx, stage, progress, isSharedHost) {
    if (isSharedHost) {
      var lanes = [
        { agent: 'Agent A (You)', slot: '2:00 PM · Locked Host', ok: true },
        { agent: 'Agent B (Team)', slot: '2:00 PM Blocked -> Routed 3:00 PM', ok: false },
      ];
      lanes.forEach(function (ln, idx) {
        var enter = easeOutCubic(Math.max(0, Math.min(1, (progress - idx * 0.16) / 0.3)));
        var ly = stage.y + 10 + idx * 72;
        ctx.save();
        ctx.globalAlpha = enter;
        roundRect(ctx, stage.x, ly, stage.w, 60, 10);
        ctx.fillStyle = PALETTE.bg;
        ctx.fill();
        ctx.strokeStyle = ln.ok ? PALETTE.purple : PALETTE.lineStrong;
        ctx.stroke();
        ctx.fillStyle = PALETTE.ink;
        ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
        ctx.fillText(ln.agent, stage.x + 12, ly + 22);
        ctx.fillStyle = PALETTE.ink2;
        ctx.font = '400 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
        ctx.fillText(ln.slot, stage.x + 12, ly + 42);
        drawChip(ctx, stage.x + stage.w - 92, ly + 19, ln.ok ? 'Host Locked' : 'Zero Conflict', PALETTE.green, PALETTE.greenBg, null);
        ctx.restore();
      });
      return;
    }

    roundRect(ctx, stage.x, stage.y + 8, stage.w, stage.h - 16, 10);
    ctx.fillStyle = PALETTE.bg;
    ctx.fill();
    ctx.strokeStyle = PALETTE.purple;
    ctx.stroke();
    ctx.fillStyle = PALETTE.purple;
    ctx.font = '700 8.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('AUTO-BOOKED VIDEO CALL', stage.x + 14, stage.y + 26);
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '700 13px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('Kape Heneral · 2:00 PM', stage.x + 14, stage.y + 46);
    ctx.fillStyle = PALETTE.ink2;
    ctx.font = '400 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('zoom.us/j/948-201-883 · Shared Host Slot Locked', stage.x + 14, stage.y + 66);
    if (progress > 0.4) {
      drawChip(ctx, stage.x + 14, stage.y + 84, 'Join Video Call', '#ffffff', PALETTE.purple, null);
      drawChip(ctx, stage.x + 114, stage.y + 84, 'Calendar Synced', PALETTE.green, PALETTE.greenBg, null);
    }
  }

  function drawClonesScene(ctx, stage, progress, mode) {
    if (mode === 'clones_split') {
      var half = (stage.w - 10) / 2;
      ['CLONE_1', 'CLONE_2'].forEach(function (cid, idx) {
        var cx = stage.x + idx * (half + 10);
        roundRect(ctx, cx, stage.y + 8, half, stage.h - 16, 10);
        ctx.fillStyle = PALETTE.surface;
        ctx.fill();
        ctx.strokeStyle = PALETTE.purple;
        ctx.stroke();
        ctx.fillStyle = PALETTE.purpleDark;
        ctx.font = '700 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
        ctx.fillText(cid, cx + 12, stage.y + 26);

        var steps = ['1. Research leads', '2. Call + SMS + Email', '3. Live routing'];
        steps.forEach(function (st, sIdx) {
          var active = progress > sIdx * 0.28;
          roundRect(ctx, cx + 10, stage.y + 42 + sIdx * 34, half - 20, 26, 6);
          ctx.fillStyle = active ? PALETTE.bg : PALETTE.muted;
          ctx.fill();
          ctx.strokeStyle = active ? PALETTE.purpleSoft : PALETTE.line;
          ctx.stroke();
          ctx.fillStyle = active ? PALETTE.ink : PALETTE.ink3;
          ctx.font = '500 9px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
          ctx.fillText(st, cx + 18, stage.y + 56 + sIdx * 34);
        });
      });
      return;
    }

    if (mode === 'dayof') {
      roundRect(ctx, stage.x, stage.y + 8, stage.w, 34, 8);
      ctx.fillStyle = PALETTE.purpleSoft;
      ctx.fill();
      ctx.strokeStyle = PALETTE.purple;
      ctx.stroke();
      ctx.fillStyle = PALETTE.purpleDark;
      ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('Today Video Call: Kape Heneral at 2:00 PM', stage.x + 12, stage.y + 25.5);
      drawChip(ctx, stage.x + stage.w - 82, stage.y + 15.5, 'Open Event', '#ffffff', PALETTE.purple, null);

      roundRect(ctx, stage.x, stage.y + 54, stage.w, stage.h - 64, 10);
      ctx.fillStyle = PALETTE.bg;
      ctx.fill();
      ctx.strokeStyle = PALETTE.line;
      ctx.stroke();
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '600 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('Zero noise between appointments.', stage.x + 14, stage.y + 80);
      ctx.fillStyle = PALETTE.ink2;
      ctx.font = '400 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText('Clones handle outreach in parallel; you show up only to close.', stage.x + 14, stage.y + 100);
      return;
    }

    drawFollowupScene(ctx, stage, progress);
  }

  function mountPlayer(hostEl, initialTierId, opts) {
    opts = opts || {};
    var isInline = opts.mode === 'inline';
    var activeTierId = REELS[initialTierId] ? initialTierId : 't1_basic';
    var reel = REELS[activeTierId];

    hostEl.innerHTML =
      '<canvas class="lor-pv-canvas"></canvas>' +
      '<div class="lor-pv-top">' +
        '<div class="lor-pv-bars"></div>' +
        '<div class="lor-pv-head-row">' +
          '<span class="lor-pv-pill"><span class="lor-pv-pill-dot" aria-hidden="true"></span><span class="lor-pv-pill-text"></span></span>' +
          (isInline
            ? '<button type="button" class="lor-pv-close lor-pv-expand" aria-label="Expand preview" title="Fullscreen preview">' + ICON_EXPAND + '</button>'
            : '<button type="button" class="lor-pv-close" aria-label="Close preview">' + ICON_CLOSE + '</button>') +
        '</div>' +
      '</div>' +
      '<div class="lor-pv-cta">' +
        '<span class="lor-pv-cta-tag"></span>' +
        '<div class="lor-pv-cta-title"></div>' +
        '<div class="lor-pv-cta-sub"></div>' +
        '<div class="lor-pv-cta-actions">' +
          '<a class="btn-primary lor-pv-cta-link" href="#"></a>' +
          '<button type="button" class="btn-ghost lor-pv-replay">Replay</button>' +
        '</div>' +
      '</div>' +
      '<div class="lor-pv-controls">' +
        '<div class="lor-pv-scrubber" role="slider" aria-label="Preview timeline" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
          '<div class="lor-pv-track"><div class="lor-pv-fill"></div></div>' +
        '</div>' +
        '<div class="lor-pv-ctrl-row">' +
          '<div class="lor-pv-ctrl-group">' +
            '<button type="button" class="lor-pv-icon-btn lor-pv-play" aria-label="Pause">' + ICON_PAUSE + '</button>' +
            '<span class="lor-pv-time">0:00 / 0:18</span>' +
          '</div>' +
          '<button type="button" class="lor-pv-icon-btn lor-pv-mute" aria-label="' + (isInline ? 'Unmute' : 'Mute') + '">' + (isInline ? ICON_SOUND_OFF : ICON_SOUND_ON) + '</button>' +
        '</div>' +
      '</div>';

    var canvas = hostEl.querySelector('.lor-pv-canvas');
    var ctx = canvas.getContext('2d');
    var barsWrap = hostEl.querySelector('.lor-pv-bars');
    var pillText = hostEl.querySelector('.lor-pv-pill-text');
    var actionBtn = hostEl.querySelector('.lor-pv-close');
    var ctaEl = hostEl.querySelector('.lor-pv-cta');
    var ctaTag = hostEl.querySelector('.lor-pv-cta-tag');
    var ctaTitle = hostEl.querySelector('.lor-pv-cta-title');
    var ctaSub = hostEl.querySelector('.lor-pv-cta-sub');
    var ctaLink = hostEl.querySelector('.lor-pv-cta-link');
    var controlsEl = hostEl.querySelector('.lor-pv-controls');
    var scrubberEl = hostEl.querySelector('.lor-pv-scrubber');
    var fillEl = hostEl.querySelector('.lor-pv-fill');
    var playBtn = hostEl.querySelector('.lor-pv-play');
    var muteBtn = hostEl.querySelector('.lor-pv-mute');
    var replayBtn = hostEl.querySelector('.lor-pv-replay');
    var timeEl = hostEl.querySelector('.lor-pv-time');

    var sfx = createSfx();
    if (isInline) {
      sfx.setMuted(true);
    } else {
      sfx.unlock();
    }

    var timeline = [];
    var totalDuration = 1;
    var barFills = [];
    var barBtns = [];

    var currentTime = 0;
    var playing = true;
    var userPaused = false;
    var inView = true;
    var finished = false;
    var closed = false;
    var lastTs = performance.now();
    var lastSceneIdx = -1;
    var rafId = null;
    var cueState = { sceneIdx: -1, tap: false, mid: false, end: false };

    function rebuildReel(nextTierId) {
      activeTierId = REELS[nextTierId] ? nextTierId : 't1_basic';
      reel = REELS[activeTierId];

      pillText.textContent = reel.tag;
      ctaTag.textContent = reel.tag;
      ctaTitle.textContent = reel.ctaTitle;
      ctaSub.textContent = reel.ctaSub;
      ctaLink.textContent = reel.ctaLabel;
      ctaLink.setAttribute('href', reel.ctaHref);

      barsWrap.innerHTML = reel.scenes.map(function (_, i) {
        return '<button type="button" class="lor-pv-bar-btn" data-pv-scene="' + i + '" aria-label="Jump to step ' + (i + 1) + '"><span class="lor-pv-bar-fill"></span></button>';
      }).join('');
      barsWrap.style.gridTemplateColumns = 'repeat(' + reel.scenes.length + ', 1fr)';

      barFills = barsWrap.querySelectorAll('.lor-pv-bar-fill');
      barBtns = barsWrap.querySelectorAll('.lor-pv-bar-btn');
      barBtns.forEach(function (btn) {
        btn.addEventListener('click', function () {
          var idx = Number(btn.getAttribute('data-pv-scene')) || 0;
          jumpToScene(idx);
        });
      });

      timeline = [];
      var cursor = 0;
      reel.scenes.forEach(function (sc) {
        var dur = sc.duration || 4500;
        timeline.push({ start: cursor, end: cursor + dur, duration: dur, scene: sc });
        cursor += dur;
      });
      totalDuration = Math.max(1, cursor);
      currentTime = 0;
      lastSceneIdx = -1;
      cueState = { sceneIdx: -1, tap: false, mid: false, end: false };
      setFinished(false);
    }

    function resize() {
      var rect = hostEl.getBoundingClientRect();
      var dpr = Math.min(global.devicePixelRatio || 1, 2);
      canvas.width = Math.max(1, Math.floor(rect.width * dpr));
      canvas.height = Math.max(1, Math.floor(rect.height * dpr));
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }

    function syncPlayBtn() {
      playBtn.innerHTML = playing ? ICON_PAUSE : ICON_PLAY;
      playBtn.setAttribute('aria-label', playing ? 'Pause' : 'Play');
    }

    function setFinished(done) {
      finished = Boolean(done);
      ctaEl.classList.toggle('is-visible', finished);
      controlsEl.classList.toggle('is-hidden', finished);
      if (finished && !isInline) sfx.finishChord();
    }

    function renderFrame(ts) {
      if (closed) return;
      var dt = Math.min(80, Math.max(0, ts - lastTs));
      lastTs = ts;

      if (playing && !finished && inView) {
        currentTime += dt;
        if (currentTime >= totalDuration) {
          if (opts.loop) {
            currentTime = 0;
            lastSceneIdx = -1;
            cueState = { sceneIdx: -1, tap: false, mid: false, end: false };
          } else {
            currentTime = totalDuration;
            playing = false;
            syncPlayBtn();
            setFinished(true);
          }
        }
      }

      var rect = hostEl.getBoundingClientRect();
      var w = rect.width || 800;
      var h = rect.height || 450;
      var nowSec = ts / 1000;

      // Find active scene
      var sceneIdx = timeline.length - 1;
      for (var i = 0; i < timeline.length; i++) {
        if (currentTime < timeline[i].end) {
          sceneIdx = i;
          break;
        }
      }
      if (sceneIdx !== lastSceneIdx) {
        lastSceneIdx = sceneIdx;
        if (playing && inView) sfx.stepChange(sceneIdx);
        if (typeof opts.onSceneChange === 'function') {
          opts.onSceneChange(sceneIdx, timeline[sceneIdx].scene, activeTierId);
        }
      }

      var item = timeline[sceneIdx];
      var sc = item.scene;
      var progress = Math.max(0, Math.min(1, (currentTime - item.start) / item.duration));

      // Synced per-scene sound cues
      if (cueState.sceneIdx !== sceneIdx) {
        cueState = { sceneIdx: sceneIdx, tap: false, mid: false, end: false };
      }
      if (playing && !finished && inView) {
        if (!cueState.tap && progress >= 0.24) {
          cueState.tap = true;
          if (sc.kind === 'autocall' || sc.kind === 'autocall_intent' || sc.kind === 'reminder_pitch') {
            sfx.ring();
          } else {
            sfx.tap();
          }
        }
        if (!cueState.mid && progress >= 0.52) {
          cueState.mid = true;
          sfx.pop(sceneIdx);
        }
        if (!cueState.end && progress >= 0.80) {
          cueState.end = true;
          if (sc.kind === 'zoom_book' || sc.kind === 'zoom_ready' || sc.kind === 'shared_host' || sc.kind === 'routing' || sc.kind === 'dayof') {
            sfx.success();
          } else {
            sfx.pop(sceneIdx + 2);
          }
        }
      }

      // Update top chapter bars & scrubber
      for (var b = 0; b < barFills.length; b++) {
        if (b < sceneIdx) barFills[b].style.width = '100%';
        else if (b > sceneIdx) barFills[b].style.width = '0%';
        else barFills[b].style.width = (progress * 100).toFixed(2) + '%';
      }
      var pct = Math.max(0, Math.min(100, (currentTime / totalDuration) * 100));
      fillEl.style.width = pct.toFixed(2) + '%';
      scrubberEl.setAttribute('aria-valuenow', String(Math.round(pct)));
      timeEl.textContent = formatTime(currentTime) + ' / ' + formatTime(totalDuration);

      // Clear background
      ctx.fillStyle = PALETTE.bg;
      ctx.fillRect(0, 0, w, h);

      // Dynamic orbiting radial glow
      var gx = w * (0.5 + Math.cos(nowSec * 0.55) * 0.14);
      var gy = h * (0.36 + Math.sin(nowSec * 0.45) * 0.08);
      var grad = ctx.createRadialGradient(gx, gy, 10, w * 0.5, h * 0.5, w * 0.72);
      grad.addColorStop(0, 'rgba(109, 40, 217, 0.085)');
      grad.addColorStop(0.55, 'rgba(139, 92, 246, 0.03)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);

      // Subtle floating ambient particles
      ctx.save();
      for (var p = 0; p < 6; p++) {
        var px = w * (0.12 + p * 0.15) + Math.sin(nowSec * (0.4 + p * 0.07) + p) * 14;
        var py = h * (0.18 + (p % 3) * 0.28) + Math.cos(nowSec * (0.35 + p * 0.06) + p * 2) * 10;
        ctx.fillStyle = p % 2 === 0 ? 'rgba(109, 40, 217, 0.08)' : 'rgba(167, 139, 250, 0.1)';
        ctx.beginPath();
        ctx.arc(px, py, 2.2 + (p % 2), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();

      // Headline + subtitle block
      var titleEnter = easeOutCubic(Math.min(1, progress / 0.2));
      var titleExit = progress > 0.92 ? Math.max(0, 1 - (progress - 0.92) / 0.08) : 1;
      ctx.save();
      ctx.globalAlpha = titleEnter * titleExit;
      ctx.translate(0, (1 - titleEnter) * 10);
      ctx.fillStyle = PALETTE.purple;
      ctx.font = '700 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(sc.step.toUpperCase(), w * 0.5, 62);

      ctx.fillStyle = PALETTE.ink;
      ctx.font = '700 ' + Math.max(16, Math.min(24, Math.round(w * 0.028))) + 'px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(sc.title, w * 0.5, 86);

      ctx.fillStyle = PALETTE.ink2;
      ctx.font = '400 ' + Math.max(10.5, Math.min(13, Math.round(w * 0.0155))) + 'px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(sc.sub, w * 0.5, 106);
      ctx.restore();

      // App mockup frame with kinetic enter/exit + subtle float
      var boxEnter = easeOutCubic(Math.min(1, progress / 0.16));
      var boxExit = progress > 0.93 ? Math.max(0, 1 - (progress - 0.93) / 0.07) : 1;
      var boxScale = 0.965 + 0.035 * boxEnter;
      var floatY = Math.sin(nowSec * 1.5) * 1.6;
      var boxW = Math.min(w - 40, 640);
      var boxH = Math.max(195, h - 182);
      var box = {
        x: (w - boxW) / 2,
        y: 122 + (1 - boxEnter) * 12 + floatY,
        w: boxW,
        h: boxH,
      };
      ctx.save();
      ctx.globalAlpha = boxEnter * boxExit;
      ctx.translate(w * 0.5, box.y + box.h * 0.5);
      ctx.scale(boxScale, boxScale);
      ctx.translate(-w * 0.5, -(box.y + box.h * 0.5));
      var stage = drawUiShell(ctx, box, sc.nav, activeTierId === 't4_millions');

      if (sc.kind === 'radial' || sc.kind === 'radial_pro') {
        drawRadialScene(ctx, stage, progress, sc.kind === 'radial_pro');
      } else if (sc.kind === 'filters' || sc.kind === 'script') {
        drawFiltersScene(ctx, stage, progress, sc.kind === 'script');
      } else if (sc.kind === 'followup') {
        drawFollowupScene(ctx, stage, progress);
      } else if (sc.kind === 'autocall' || sc.kind === 'autocall_intent') {
        drawAutoCallScene(ctx, stage, progress, nowSec, sc.kind === 'autocall_intent');
      } else if (sc.kind === 'calendar') {
        drawCalendarScene(ctx, stage, progress);
      } else if (sc.kind === 'reminder_pitch') {
        drawReminderPitchScene(ctx, stage, progress);
      } else if (sc.kind === 'zoom_book' || sc.kind === 'zoom_ready') {
        drawZoomScene(ctx, stage, progress, false);
      } else if (sc.kind === 'shared_host') {
        drawZoomScene(ctx, stage, progress, true);
      } else if (sc.kind === 'clones_nav') {
        drawRadialScene(ctx, stage, progress, true);
      } else if (sc.kind === 'clones_split' || sc.kind === 'routing' || sc.kind === 'dayof') {
        drawClonesScene(ctx, stage, progress, sc.kind);
      }
      ctx.restore();

      rafId = requestAnimationFrame(renderFrame);
    }

    function togglePlay() {
      if (finished) {
        currentTime = 0;
        lastSceneIdx = -1;
        setFinished(false);
        playing = true;
        userPaused = false;
      } else {
        playing = !playing;
        userPaused = !playing;
      }
      lastTs = performance.now();
      syncPlayBtn();
    }

    function seekToFraction(frac) {
      var clamped = Math.max(0, Math.min(1, frac));
      currentTime = clamped * totalDuration;
      lastSceneIdx = -1;
      if (finished) setFinished(false);
      playing = true;
      userPaused = false;
      lastTs = performance.now();
      syncPlayBtn();
    }

    function jumpToScene(idx) {
      if (!timeline[idx]) return;
      currentTime = timeline[idx].start + 10;
      lastSceneIdx = -1;
      if (finished) setFinished(false);
      playing = true;
      userPaused = false;
      lastTs = performance.now();
      syncPlayBtn();
    }

    function destroy() {
      if (closed) return;
      closed = true;
      if (rafId) cancelAnimationFrame(rafId);
      global.removeEventListener('resize', resize);
      if (io) io.disconnect();
      sfx.dispose();
    }

    rebuildReel(activeTierId);
    resize();
    global.addEventListener('resize', resize);

    var io = null;
    if (isInline && typeof IntersectionObserver === 'function') {
      io = new IntersectionObserver(function (entries) {
        entries.forEach(function (entry) {
          inView = entry.isIntersecting;
          if (inView) lastTs = performance.now();
        });
      }, { threshold: 0.15 });
      io.observe(hostEl);
    }

    if (isInline) {
      actionBtn.addEventListener('click', function () {
        if (!userPaused && playing) {
          playing = false;
          syncPlayBtn();
        }
        launch(activeTierId);
      });
    } else if (typeof opts.onClose === 'function') {
      actionBtn.addEventListener('click', opts.onClose);
    }

    canvas.addEventListener('click', togglePlay);
    playBtn.addEventListener('click', togglePlay);
    replayBtn.addEventListener('click', function () {
      seekToFraction(0);
    });
    muteBtn.addEventListener('click', function () {
      var next = !sfx.isMuted();
      sfx.setMuted(next);
      muteBtn.innerHTML = next ? ICON_SOUND_OFF : ICON_SOUND_ON;
      muteBtn.setAttribute('aria-label', next ? 'Unmute' : 'Mute');
    });

    scrubberEl.addEventListener('click', function (e) {
      var rect = scrubberEl.getBoundingClientRect();
      if (rect.width > 0) seekToFraction((e.clientX - rect.left) / rect.width);
    });

    rafId = requestAnimationFrame(renderFrame);

    return {
      setTier: function (nextTierId) {
        rebuildReel(nextTierId);
        playing = true;
        userPaused = false;
        lastTs = performance.now();
        syncPlayBtn();
      },
      jumpToScene: jumpToScene,
      play: function () {
        if (finished) currentTime = 0;
        setFinished(false);
        playing = true;
        userPaused = false;
        lastTs = performance.now();
        syncPlayBtn();
      },
      togglePlay: togglePlay,
      getTier: function () { return activeTierId; },
      destroy: destroy,
    };
  }

  function launch(tierId) {
    var reel = REELS[tierId] || REELS.t1_basic;
    var existing = document.querySelector('.lor-pv-backdrop');
    if (existing) existing.remove();

    var backdrop = document.createElement('div');
    backdrop.className = 'lor-pv-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', reel.tag + ' Preview');
    backdrop.innerHTML = '<div class="lor-pv-modal"></div>';

    document.body.appendChild(backdrop);
    requestAnimationFrame(function () {
      backdrop.classList.add('is-open');
    });

    var modal = backdrop.querySelector('.lor-pv-modal');
    var prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    var player = null;

    function cleanup() {
      if (player) player.destroy();
      document.removeEventListener('keydown', onKeyDown);
      document.body.style.overflow = prevOverflow;
      backdrop.classList.remove('is-open');
      setTimeout(function () {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      }, 220);
    }

    function onKeyDown(e) {
      if (e.key === 'Escape') cleanup();
      else if (e.key === ' ' && player) {
        e.preventDefault();
        player.togglePlay();
      }
    }

    player = mountPlayer(modal, tierId, { mode: 'modal', loop: false, onClose: cleanup });
    document.addEventListener('keydown', onKeyDown);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) cleanup();
    });
  }

  function mountInline(containerEl, initialTierId, opts) {
    if (!containerEl) return null;
    opts = opts || {};
    return mountPlayer(containerEl, initialTierId || 't1_basic', {
      mode: 'inline',
      loop: opts.loop !== false,
      onSceneChange: opts.onSceneChange,
    });
  }

  var ICON_EYE_OPEN = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  var ICON_EYE_OFF = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  var TIER_NAMES = {
    t1_basic: 'tens',
    t2_pro: 'hundreds',
    t3_enterprise: 'thousands',
    t4_millions: 'millions',
  };

  function launchAdminModal(tierId, targetHref) {
    var existing = document.querySelector('.lor-pv-backdrop');
    if (existing) existing.remove();

    var tierName = TIER_NAMES[tierId] || 'Admin';
    var nextUrl = targetHref || ('/beta/?tier=' + encodeURIComponent(tierId || 't2_pro'));
    var backdrop = document.createElement('div');
    backdrop.className = 'lor-pv-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'Admin Access Passcode');

    backdrop.innerHTML =
      '<div class="lor-adm-modal">' +
        '<div class="lor-adm-head">' +
          '<span class="tier-tag">Admin Access</span>' +
          '<button type="button" class="lor-pv-close" aria-label="Close">' + ICON_CLOSE + '</button>' +
        '</div>' +
        '<h2 class="lor-adm-title">Enter admin passcode</h2>' +
        '<p class="lor-adm-sub">Unlock ' + tierName + ' workspace access.</p>' +
        '<div class="lor-adm-err" style="display:none"></div>' +
        '<form class="lor-adm-form" novalidate>' +
          '<div class="lor-adm-pass-wrap">' +
            '<input type="password" class="lor-adm-input" placeholder="Admin passcode" autocomplete="off" required />' +
            '<button type="button" class="lor-adm-eye" aria-label="Show passcode" aria-pressed="false">' + ICON_EYE_OPEN + '</button>' +
          '</div>' +
          '<div class="lor-adm-actions">' +
            '<button type="button" class="btn-ghost lor-adm-cancel">Cancel</button>' +
            '<button type="submit" class="btn-primary lor-adm-submit">Unlock</button>' +
          '</div>' +
        '</form>' +
      '</div>';

    document.body.appendChild(backdrop);
    requestAnimationFrame(function () {
      backdrop.classList.add('is-open');
    });

    var closeBtn = backdrop.querySelector('.lor-pv-close');
    var cancelBtn = backdrop.querySelector('.lor-adm-cancel');
    var form = backdrop.querySelector('.lor-adm-form');
    var input = backdrop.querySelector('.lor-adm-input');
    var eyeBtn = backdrop.querySelector('.lor-adm-eye');
    var errEl = backdrop.querySelector('.lor-adm-err');
    var submitBtn = backdrop.querySelector('.lor-adm-submit');
    var busy = false;
    var prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function close() {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      backdrop.classList.remove('is-open');
      setTimeout(function () {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      }, 220);
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
    }

    document.addEventListener('keydown', onKey);
    closeBtn.addEventListener('click', close);
    cancelBtn.addEventListener('click', close);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) close();
    });

    eyeBtn.addEventListener('click', function () {
      var show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      eyeBtn.setAttribute('aria-pressed', show ? 'true' : 'false');
      eyeBtn.setAttribute('aria-label', show ? 'Hide passcode' : 'Show passcode');
      eyeBtn.innerHTML = show ? ICON_EYE_OFF : ICON_EYE_OPEN;
    });

    setTimeout(function () {
      input.focus();
    }, 30);

    form.addEventListener('submit', async function (e) {
      e.preventDefault();
      if (busy) return;
      var pw = input.value;
      if (!pw) {
        errEl.textContent = 'Enter admin passcode.';
        errEl.style.display = 'block';
        input.focus();
        return;
      }
      busy = true;
      submitBtn.disabled = true;
      submitBtn.textContent = 'Checking...';
      errEl.style.display = 'none';
      try {
        var resp = await fetch('/api/lorraine/trial', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'admin-login', password: pw, enterWorkspace: true }),
        });
        var data = await resp.json().catch(function () { return {}; });
        if (!resp.ok || !data || !data.ok) {
          throw new Error((data && data.error) || 'Invalid admin passcode.');
        }
        global.location.href = nextUrl;
      } catch (err) {
        busy = false;
        submitBtn.disabled = false;
        submitBtn.textContent = 'Unlock';
        errEl.textContent = (err && err.message) || 'Invalid admin passcode.';
        errEl.style.display = 'block';
        input.focus();
      }
    });
  }

  document.addEventListener('DOMContentLoaded', function () {
    document.querySelectorAll('[data-preview-tier]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        launch(btn.getAttribute('data-preview-tier'));
      });
    });

    document.querySelectorAll('[data-admin-tier]').forEach(function (link) {
      link.addEventListener('click', async function (e) {
        e.preventDefault();
        var tierId = link.getAttribute('data-admin-tier') || 't2_pro';
        var dest = '/beta/?tier=' + encodeURIComponent(tierId);
        try {
          var resp = await fetch('/api/lorraine/trial', {
            method: 'GET',
            credentials: 'same-origin',
            headers: { Accept: 'application/json' },
          });
          var data = await resp.json().catch(function () { return {}; });
          if (resp.ok && data && data.isAdmin && data.valid) {
            await fetch('/api/lorraine/trial', {
              method: 'POST',
              credentials: 'same-origin',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ action: 'admin-enter' }),
            }).catch(function () {});
            global.location.href = dest;
            return;
          }
        } catch (_err) {
          // Fall back to admin modal prompt
        }
        launchAdminModal(tierId, dest);
      });
    });
  });

  global.LorrainePreview = {
    launch: launch,
    mountInline: mountInline,
    launchAdminModal: launchAdminModal,
    REELS: REELS,
  };
})(window);

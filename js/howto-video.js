(function (global) {
  'use strict';

  var ICON_CLOSE = '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>';
  var ICON_PLAY = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M6 4l14 8-14 8z"/></svg>';
  var ICON_PAUSE = '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>';
  var ICON_SOUND_ON = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/></svg>';
  var ICON_SOUND_OFF = '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/></svg>';

  var SCENES = [
    {
      step: 'Step 01 · New Run',
      title: 'Complete the 6 radial categories, then tap Run.',
      sub: 'Set Contact, Age, Location, Role, Industry, and Signal/Need to start your pipeline.',
      nav: 'New Run',
      kind: 'radial',
      duration: 4500,
    },
    {
      step: 'Step 02 · Leads',
      title: 'Review leads & pitch in 1 tap.',
      sub: 'Open Leads for verified contact details, ready pitch scripts, and Call / SMS / Email.',
      nav: 'Leads',
      kind: 'leads',
      duration: 4500,
    },
    {
      step: 'Step 03 · Decision Board & Clients',
      title: 'Decide on leads and sort Cold, Warm, Hot clients.',
      sub: 'Categorize leads on the Decision Board, trigger Call / SMS / Email, or move ready deals forward.',
      nav: 'Decision Board',
      kind: 'followups',
      duration: 4500,
    },
    {
      step: 'Step 04 · Sleep Mode',
      title: 'Automate batches in Work While You (Sleep Mode).',
      sub: 'Trigger Run Auto Msg, Run Auto Email, or Run Auto Call per batch around the clock.',
      nav: 'Sleep Mode',
      kind: 'sleep',
      duration: 4500,
    },
    {
      step: 'Step 05 · Successful Appointments & Close',
      title: 'Show up for Appointments & close with Materials.',
      sub: 'A quiet Today Video Call bar alerts you on call day; use Presentation Materials to close.',
      nav: 'Successful Appointments',
      kind: 'appointments',
      duration: 4500,
    },
  ];

  var NAV_ITEMS = [
    { id: 'New Run', label: '+ New Run' },
    { id: 'Leads', label: 'Leads' },
    { id: 'Decision Board', label: 'Decision Board' },
    { id: 'Successful Appointments', label: 'Successful Appointments' },
    { id: 'Cold Clients', label: 'Cold Clients' },
    { id: 'Sleep Mode', label: 'Sleep Mode' },
    { id: 'Materials', label: 'Materials' },
  ];

  function getPalette() {
    var dark = document.documentElement.getAttribute('data-theme') === 'dark';
    if (dark) {
      return {
        bg: '#0f1014',
        surface: '#16181f',
        muted: '#1d1f29',
        ink: '#f4f4f6',
        ink2: '#a9a6b8',
        ink3: '#767387',
        line: '#282a36',
        lineStrong: '#363949',
        purple: '#8b5cf6',
        purpleDark: '#7c3aed',
        purpleSoft: 'rgba(139, 92, 246, 0.18)',
        green: '#6ee7b7',
        greenBg: 'rgba(6, 95, 70, 0.25)',
        amber: '#fcd34d',
        amberBg: 'rgba(146, 64, 14, 0.25)',
        ice: '#93c5fd',
        iceBg: 'rgba(30, 64, 175, 0.25)',
      };
    }
    return {
      bg: '#ffffff',
      surface: '#faf9fd',
      muted: '#f5f3ff',
      ink: '#18181b',
      ink2: '#5b576d',
      ink3: '#8c879e',
      line: '#e6e4ee',
      lineStrong: '#d3cfe2',
      purple: '#6d28d9',
      purpleDark: '#5b21b6',
      purpleSoft: '#ede9fe',
      green: '#047857',
      greenBg: '#ecfdf5',
      amber: '#b45309',
      amberBg: '#fffbeb',
      ice: '#1e40af',
      iceBg: '#eff6ff',
    };
  }

  function easeOutCubic(t) {
    var k = Math.max(0, Math.min(1, t));
    return 1 - Math.pow(1 - k, 3);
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

    function tone(freq, dur, vol, endFreq) {
      var c = getCtx();
      if (!c) return;
      var now = c.currentTime;
      var osc = c.createOscillator();
      var gain = c.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      if (endFreq) osc.frequency.exponentialRampToValueAtTime(endFreq, now + (dur || 0.2));
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(vol || 0.03, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + (dur || 0.2));
      osc.connect(gain);
      gain.connect(c.destination);
      osc.start(now);
      osc.stop(now + (dur || 0.2) + 0.03);
    }

    return {
      unlock: function () { getCtx(); },
      step: function () { tone(523.25, 0.16, 0.03, 659.25); },
      done: function () {
        tone(523.25, 0.18, 0.03, 783.99);
        setTimeout(function () { tone(783.99, 0.24, 0.025, 1046.5); }, 110);
      },
      isMuted: function () { return muted; },
      toggleMute: function () { muted = !muted; return muted; },
    };
  }

  function drawChip(ctx, x, y, text, fg, bg, border) {
    ctx.save();
    ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    var tw = ctx.measureText(text).width;
    var w = tw + 16;
    var h = 21;
    roundRect(ctx, x, y, w, h, 999);
    ctx.fillStyle = bg;
    ctx.fill();
    if (border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.fillStyle = fg;
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 8, y + h / 2 + 0.5);
    ctx.restore();
    return w;
  }

  function drawFrameChrome(ctx, pal, w, h, scene) {
    ctx.fillStyle = pal.bg;
    ctx.fillRect(0, 0, w, h);

    var compact = w < 520;
    var padX = compact ? 18 : 34;
    var topY = compact ? 64 : 58;

    ctx.fillStyle = pal.purple;
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText(scene.step.toUpperCase(), padX, topY);

    ctx.fillStyle = pal.ink;
    ctx.font = (compact ? '700 16px' : '700 20px') + ' -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText(scene.title, padX, topY + 18);

    ctx.fillStyle = pal.ink2;
    ctx.font = (compact ? '400 11px' : '400 12.5px') + ' -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText(scene.sub, padX, topY + (compact ? 40 : 45));

    var cardX = padX;
    var cardY = topY + (compact ? 64 : 72);
    var cardW = w - padX * 2;
    var cardH = h - cardY - (compact ? 64 : 58);

    roundRect(ctx, cardX, cardY, cardW, cardH, 14);
    ctx.fillStyle = pal.surface;
    ctx.fill();
    ctx.strokeStyle = pal.line;
    ctx.lineWidth = 1;
    ctx.stroke();

    var railW = compact ? 0 : Math.min(150, Math.round(cardW * 0.24));
    if (railW > 0) {
      ctx.save();
      roundRect(ctx, cardX, cardY, railW, cardH, 14);
      ctx.clip();
      ctx.fillStyle = pal.muted;
      ctx.fillRect(cardX, cardY, railW, cardH);
      ctx.restore();

      ctx.strokeStyle = pal.line;
      ctx.beginPath();
      ctx.moveTo(cardX + railW, cardY);
      ctx.lineTo(cardX + railW, cardY + cardH);
      ctx.stroke();

      ctx.fillStyle = pal.purple;
      ctx.beginPath();
      ctx.arc(cardX + 18, cardY + 20, 4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = pal.ink;
      ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('Lorraine', cardX + 27, cardY + 20);

      NAV_ITEMS.forEach(function (item, idx) {
        var iy = cardY + 40 + idx * 25;
        if (iy + 20 > cardY + cardH - 8) return;
        var active = item.id === scene.nav;
        if (active) {
          roundRect(ctx, cardX + 8, iy, railW - 16, 21, 7);
          ctx.fillStyle = pal.purpleSoft;
          ctx.fill();
        }
        ctx.fillStyle = active ? pal.purple : pal.ink2;
        ctx.font = (active ? '600' : '500') + ' 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
        ctx.textBaseline = 'middle';
        ctx.fillText(item.label, cardX + 16, iy + 10.5);
      });
    }

    return {
      x: cardX + railW + 18,
      y: cardY + 14,
      w: cardW - railW - 36,
      h: cardH - 28,
      compact: compact,
    };
  }

  function drawCursor(ctx, pal, x, y, clicking) {
    ctx.save();
    if (clicking) {
      ctx.beginPath();
      ctx.arc(x, y, 13, 0, Math.PI * 2);
      ctx.fillStyle = pal.purpleSoft;
      ctx.fill();
    }
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x, y + 14);
    ctx.lineTo(x + 4, y + 11);
    ctx.lineTo(x + 9, y + 14);
    ctx.closePath();
    ctx.fillStyle = pal.ink;
    ctx.fill();
    ctx.strokeStyle = pal.bg;
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  function drawRadialStep(ctx, pal, stage, p) {
    var cx = stage.x + stage.w * 0.5;
    var cy = stage.y + stage.h * 0.54;
    var outerR = Math.min(stage.w, stage.h) * 0.42;
    var innerR = outerR * 0.34;
    var labels = ['Age', 'Location', 'Role', 'Industry', 'Signal/Need', 'Contact'];
    var filledCount = Math.min(6, Math.floor(easeOutCubic(Math.min(1, p / 0.7)) * 6.4));

    ctx.fillStyle = pal.ink2;
    ctx.font = '500 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('Tap and complete each category, then tap Run.', cx, stage.y);

    for (var i = 0; i < 6; i++) {
      var a0 = -Math.PI / 2 + (i * Math.PI) / 3 + 0.04;
      var a1 = -Math.PI / 2 + ((i + 1) * Math.PI) / 3 - 0.04;
      var mid = (a0 + a1) / 2;
      var isFilled = i < filledCount;

      ctx.beginPath();
      ctx.arc(cx, cy, outerR, a0, a1);
      ctx.arc(cx, cy, innerR + 4, a1, a0, true);
      ctx.closePath();
      ctx.fillStyle = isFilled ? pal.purpleSoft : pal.bg;
      ctx.fill();
      ctx.strokeStyle = isFilled ? pal.purple : pal.lineStrong;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      var lr = (outerR + innerR) * 0.52;
      ctx.fillStyle = isFilled ? pal.purple : pal.ink2;
      ctx.font = '600 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(labels[i], cx + Math.cos(mid) * lr, cy + Math.sin(mid) * lr);
    }

    var runReady = p > 0.72;
    ctx.beginPath();
    ctx.arc(cx, cy, innerR, 0, Math.PI * 2);
    ctx.fillStyle = runReady ? pal.purpleDark : pal.bg;
    ctx.fill();
    ctx.strokeStyle = runReady ? pal.purpleDark : pal.lineStrong;
    ctx.lineWidth = 1.4;
    ctx.stroke();

    ctx.fillStyle = runReady ? '#ffffff' : pal.ink2;
    ctx.font = '700 11px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('Run', cx, cy);
    ctx.textAlign = 'left';

    var curIdx = Math.min(5, Math.floor(p * 6.5));
    var ca = -Math.PI / 2 + ((curIdx + 0.5) * Math.PI) / 3;
    var curX = runReady ? cx + 4 : cx + Math.cos(ca) * (outerR * 0.65);
    var curY = runReady ? cy + 4 : cy + Math.sin(ca) * (outerR * 0.65);
    drawCursor(ctx, pal, curX, curY, p > 0.75 && p < 0.9);
  }

  function drawLeadsStep(ctx, pal, stage, p) {
    var leads = [
      { name: 'Marco Santos', meta: 'BGC · Hospitality · +63 917 412 8890', status: 'Ready' },
      { name: 'Elena Reyes', meta: 'Makati · Retail · +63 918 552 1044', status: 'Scripted' },
      { name: 'David Tan', meta: 'Ortigas · Logistics · +63 917 880 3319', status: 'Ready' },
    ];

    leads.forEach(function (lead, idx) {
      var appear = easeOutCubic(Math.max(0, Math.min(1, (p - idx * 0.12) / 0.35)));
      if (appear <= 0) return;
      var ry = stage.y + idx * 54;
      var rh = 46;
      ctx.save();
      ctx.globalAlpha = appear;
      roundRect(ctx, stage.x, ry, stage.w, rh, 10);
      ctx.fillStyle = pal.bg;
      ctx.fill();
      ctx.strokeStyle = idx === 0 && p > 0.55 ? pal.purple : pal.line;
      ctx.stroke();

      ctx.fillStyle = pal.ink;
      ctx.font = '600 11.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(lead.name, stage.x + 12, ry + 8);

      ctx.fillStyle = pal.ink2;
      ctx.font = '400 9.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(lead.meta, stage.x + 12, ry + 25);

      if (!stage.compact) {
        var bx = stage.x + stage.w - 154;
        drawChip(ctx, bx, ry + 12, 'Call', pal.purple, pal.purpleSoft, null);
        drawChip(ctx, bx + 44, ry + 12, 'SMS', pal.ink, pal.muted, pal.line);
        drawChip(ctx, bx + 92, ry + 12, 'Email', pal.ink, pal.muted, pal.line);
      }
      ctx.restore();
    });

    if (p > 0.5) {
      var py = stage.y + 168;
      if (py + 42 < stage.y + stage.h) {
        roundRect(ctx, stage.x, py, stage.w, 42, 10);
        ctx.fillStyle = pal.purpleSoft;
        ctx.fill();
        ctx.fillStyle = pal.purple;
        ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
        ctx.textBaseline = 'top';
        ctx.fillText('PITCH SCRIPT · OPEN -> HOOK -> ASK -> CLOSE', stage.x + 12, py + 8);
        ctx.fillStyle = pal.ink;
        ctx.font = '400 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
        ctx.fillText('"Hi Marco, quick 2-minute option tailored for BGC hospitality teams..."', stage.x + 12, py + 23);
      }
    }
  }

  function drawFollowupsStep(ctx, pal, stage, p) {
    drawChip(ctx, stage.x, stage.y, 'Sort: Ascending', pal.ink, pal.bg, pal.lineStrong);
    drawChip(ctx, stage.x + 108, stage.y, 'Run Follow-ups', '#ffffff', pal.purpleDark, null);

    var cards = [
      { time: 'TODAY · 2:30 PM', name: 'Marco Santos', tag: 'Day 2 Follow-up', fg: pal.amber, bg: pal.amberBg },
      { time: 'DEC 18 · 10:00 AM', name: 'Elena Reyes', tag: 'Day 4 Follow-up', fg: pal.purple, bg: pal.purpleSoft },
      { time: 'COLD CLIENTS', name: 'No-reply Leads', tag: 'Auto-sorted', fg: pal.ice, bg: pal.iceBg },
    ];

    cards.forEach(function (c, i) {
      var appear = easeOutCubic(Math.max(0, Math.min(1, (p - i * 0.14) / 0.35)));
      if (appear <= 0) return;
      var cy = stage.y + 32 + i * 54;
      if (cy + 46 > stage.y + stage.h) return;
      ctx.save();
      ctx.globalAlpha = appear;
      roundRect(ctx, stage.x, cy, stage.w, 46, 10);
      ctx.fillStyle = pal.bg;
      ctx.fill();
      ctx.strokeStyle = pal.line;
      ctx.stroke();

      ctx.fillStyle = pal.ink;
      ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textBaseline = 'top';
      ctx.fillText(c.time, stage.x + 12, cy + 8);

      ctx.fillStyle = pal.ink2;
      ctx.font = '500 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.fillText(c.name, stage.x + 12, cy + 25);

      drawChip(ctx, stage.x + stage.w - 110, cy + 12, c.tag, c.fg, c.bg, null);
      ctx.restore();
    });
  }

  function drawSleepStep(ctx, pal, stage, p) {
    roundRect(ctx, stage.x, stage.y, stage.w, 66, 12);
    ctx.fillStyle = pal.bg;
    ctx.fill();
    ctx.strokeStyle = pal.purple;
    ctx.lineWidth = 1.2;
    ctx.stroke();

    ctx.fillStyle = pal.ink;
    ctx.font = '700 11.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('Batch #1 · BGC Hospitality (12 leads)', stage.x + 14, stage.y + 12);

    var bx = stage.x + 14;
    var by = stage.y + 34;
    var activeBtn = Math.floor(p * 3);
    ['Run Auto Msg', 'Run Auto Email', 'Run Auto Call'].forEach(function (label, idx) {
      var on = idx <= activeBtn;
      var w = drawChip(
        ctx,
        bx,
        by,
        label,
        on ? '#ffffff' : pal.ink,
        on ? pal.purpleDark : pal.muted,
        on ? null : pal.line
      );
      bx += w + 8;
    });

    var logY = stage.y + 82;
    var logs = [
      { txt: 'Auto SMS queued -> 12/12 dispatched', ok: true },
      { txt: 'Auto Email personalized -> 12/12 sent', ok: p > 0.45 },
      { txt: 'Auto Call -> Booking intent detected', ok: p > 0.72 },
    ];

    logs.forEach(function (lg, idx) {
      var ly = logY + idx * 34;
      if (ly + 28 > stage.y + stage.h) return;
      roundRect(ctx, stage.x, ly, stage.w, 28, 8);
      ctx.fillStyle = lg.ok ? pal.greenBg : pal.bg;
      ctx.fill();
      ctx.strokeStyle = pal.line;
      ctx.stroke();

      ctx.fillStyle = lg.ok ? pal.green : pal.ink2;
      ctx.font = '600 10px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText(lg.txt, stage.x + 12, ly + 14);
    });
  }

  function drawAppointmentsStep(ctx, pal, stage, p) {
    var barAlpha = easeOutCubic(Math.min(1, p / 0.4));
    ctx.save();
    ctx.globalAlpha = barAlpha;
    roundRect(ctx, stage.x, stage.y, stage.w, 34, 9);
    ctx.fillStyle = pal.purpleSoft;
    ctx.fill();
    ctx.fillStyle = pal.purple;
    ctx.font = '600 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textBaseline = 'middle';
    ctx.fillText('Today Video Call: Marco Santos at 2:00 PM', stage.x + 12, stage.y + 17);
    ctx.restore();

    var cardY = stage.y + 48;
    roundRect(ctx, stage.x, cardY, stage.w, 96, 12);
    ctx.fillStyle = pal.bg;
    ctx.fill();
    ctx.strokeStyle = pal.line;
    ctx.stroke();

    ctx.fillStyle = pal.ink;
    ctx.font = '700 12px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.textBaseline = 'top';
    ctx.fillText('Confirmed Appointment · Marco Santos', stage.x + 14, cardY + 14);

    ctx.fillStyle = pal.ink2;
    ctx.font = '400 10.5px -apple-system, BlinkMacSystemFont, "Inter", sans-serif';
    ctx.fillText('Calendar synced · Presentation Materials attached · Ready to close', stage.x + 14, cardY + 34);

    drawChip(ctx, stage.x + 14, cardY + 60, 'Join Video Call', '#ffffff', pal.purpleDark, null);
    drawChip(ctx, stage.x + 126, cardY + 60, 'Open Materials', pal.ink, pal.muted, pal.line);

    if (p > 0.6) {
      drawChip(ctx, stage.x, cardY + 110, 'Sales Cycle Complete', pal.green, pal.greenBg, null);
    }
  }

  function renderScene(ctx, w, h, scene, progress) {
    var pal = getPalette();
    var stage = drawFrameChrome(ctx, pal, w, h, scene);
    if (scene.kind === 'radial') drawRadialStep(ctx, pal, stage, progress);
    else if (scene.kind === 'leads') drawLeadsStep(ctx, pal, stage, progress);
    else if (scene.kind === 'followups') drawFollowupsStep(ctx, pal, stage, progress);
    else if (scene.kind === 'sleep') drawSleepStep(ctx, pal, stage, progress);
    else drawAppointmentsStep(ctx, pal, stage, progress);
  }

  function launch() {
    var existing = document.querySelector('.lor-pv-backdrop');
    if (existing) existing.remove();

    var backdrop = document.createElement('div');
    backdrop.className = 'lor-pv-backdrop';
    backdrop.setAttribute('role', 'dialog');
    backdrop.setAttribute('aria-modal', 'true');
    backdrop.setAttribute('aria-label', 'How to use Lorraine — Sales Cycle Navigation');

    backdrop.innerHTML =
      '<div class="lor-pv-modal" style="--pv-steps:' + SCENES.length + '">' +
        '<canvas class="lor-pv-canvas"></canvas>' +
        '<div class="lor-pv-top">' +
          '<div class="lor-pv-bars">' +
            SCENES.map(function (_, i) {
              return '<button type="button" class="lor-pv-bar-btn" data-pv-scene="' + i + '" aria-label="Jump to step ' + (i + 1) + '"><span class="lor-pv-bar-fill"></span></button>';
            }).join('') +
          '</div>' +
          '<div class="lor-pv-head-row">' +
            '<span class="lor-pv-pill"><span class="lor-pv-pill-dot" aria-hidden="true"></span><span>Sales Cycle Walkthrough</span></span>' +
            '<button type="button" class="lor-pv-close" aria-label="Close guide">' + ICON_CLOSE + '</button>' +
          '</div>' +
        '</div>' +
        '<div class="lor-pv-cta">' +
          '<span class="lor-pv-cta-tag">Sales Cycle Complete</span>' +
          '<div class="lor-pv-cta-title">You are ready to run Lorraine.</div>' +
          '<div class="lor-pv-cta-sub">Complete the 6 radial categories, tap Run, and follow leads from Leads to Appointments.</div>' +
          '<div class="lor-pv-cta-actions">' +
            '<button type="button" class="lor-pv-btn-primary lor-pv-done">Start New Run</button>' +
            '<button type="button" class="lor-pv-btn-ghost lor-pv-replay">Replay</button>' +
          '</div>' +
        '</div>' +
        '<div class="lor-pv-controls">' +
          '<div class="lor-pv-scrubber" role="slider" aria-label="Guide timeline" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0">' +
            '<div class="lor-pv-track"><div class="lor-pv-fill"></div></div>' +
          '</div>' +
          '<div class="lor-pv-ctrl-row">' +
            '<div class="lor-pv-ctrl-group">' +
              '<button type="button" class="lor-pv-icon-btn lor-pv-play" aria-label="Pause">' + ICON_PAUSE + '</button>' +
              '<span class="lor-pv-time">0:00 / 0:22</span>' +
            '</div>' +
            '<button type="button" class="lor-pv-icon-btn lor-pv-mute" aria-label="Mute">' + ICON_SOUND_ON + '</button>' +
          '</div>' +
        '</div>' +
      '</div>';

    document.body.appendChild(backdrop);
    requestAnimationFrame(function () {
      backdrop.classList.add('is-open');
    });

    var modal = backdrop.querySelector('.lor-pv-modal');
    var canvas = backdrop.querySelector('.lor-pv-canvas');
    var ctx = canvas.getContext('2d');
    var closeBtn = backdrop.querySelector('.lor-pv-close');
    var ctaEl = backdrop.querySelector('.lor-pv-cta');
    var controlsEl = backdrop.querySelector('.lor-pv-controls');
    var scrubberEl = backdrop.querySelector('.lor-pv-scrubber');
    var fillEl = backdrop.querySelector('.lor-pv-fill');
    var playBtn = backdrop.querySelector('.lor-pv-play');
    var muteBtn = backdrop.querySelector('.lor-pv-mute');
    var replayBtn = backdrop.querySelector('.lor-pv-replay');
    var doneBtn = backdrop.querySelector('.lor-pv-done');
    var timeEl = backdrop.querySelector('.lor-pv-time');
    var barFills = backdrop.querySelectorAll('.lor-pv-bar-fill');
    var barBtns = backdrop.querySelectorAll('.lor-pv-bar-btn');

    var sfx = createSfx();
    sfx.unlock();

    var timeline = [];
    var cursor = 0;
    SCENES.forEach(function (sc) {
      var dur = sc.duration || 4500;
      timeline.push({ start: cursor, end: cursor + dur, duration: dur, scene: sc });
      cursor += dur;
    });
    var totalDuration = Math.max(1, cursor);

    var currentTime = 0;
    var playing = true;
    var finished = false;
    var closed = false;
    var lastTs = performance.now();
    var lastSceneIdx = -1;
    var rafId = null;
    var prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function resize() {
      var rect = modal.getBoundingClientRect();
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
    }

    function drawCurrentFrame() {
      var rect = modal.getBoundingClientRect();
      var w = rect.width || 880;
      var h = rect.height || 495;
      var idx = timeline.length - 1;
      for (var i = 0; i < timeline.length; i++) {
        if (currentTime < timeline[i].end || i === timeline.length - 1) {
          idx = i;
          break;
        }
      }
      var seg = timeline[idx];
      var progress = Math.max(0, Math.min(1, (currentTime - seg.start) / seg.duration));

      if (idx !== lastSceneIdx && !finished) {
        if (lastSceneIdx !== -1) sfx.step();
        lastSceneIdx = idx;
      }

      for (var b = 0; b < barFills.length; b++) {
        if (b < idx) barFills[b].style.width = '100%';
        else if (b === idx) barFills[b].style.width = (progress * 100).toFixed(2) + '%';
        else barFills[b].style.width = '0%';
      }

      var pct = Math.max(0, Math.min(100, (currentTime / totalDuration) * 100));
      fillEl.style.width = pct.toFixed(2) + '%';
      scrubberEl.setAttribute('aria-valuenow', String(Math.round(pct)));
      timeEl.textContent = formatTime(currentTime) + ' / ' + formatTime(totalDuration);

      renderScene(ctx, w, h, seg.scene, progress);
    }

    function tick(now) {
      if (closed) return;
      var dt = Math.min(80, Math.max(0, now - lastTs));
      lastTs = now;
      if (playing && !finished) {
        currentTime += dt;
        if (currentTime >= totalDuration) {
          currentTime = totalDuration;
          playing = false;
          syncPlayBtn();
          setFinished(true);
          sfx.done();
        }
      }
      drawCurrentFrame();
      rafId = requestAnimationFrame(tick);
    }

    function seekTo(ms) {
      currentTime = Math.max(0, Math.min(totalDuration, ms));
      if (finished && currentTime < totalDuration) setFinished(false);
      drawCurrentFrame();
    }

    function scrubFromClientX(clientX) {
      var rect = scrubberEl.getBoundingClientRect();
      if (!rect.width) return;
      var ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      seekTo(ratio * totalDuration);
    }

    function close() {
      if (closed) return;
      closed = true;
      if (rafId) cancelAnimationFrame(rafId);
      global.removeEventListener('resize', resize);
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prevOverflow;
      backdrop.classList.remove('is-open');
      setTimeout(function () {
        if (backdrop.parentNode) backdrop.parentNode.removeChild(backdrop);
      }, 220);
    }

    function onKey(e) {
      if (e.key === 'Escape') close();
      else if (e.key === ' ') {
        e.preventDefault();
        if (finished) {
          setFinished(false);
          currentTime = 0;
          lastSceneIdx = 0;
          playing = true;
        } else {
          playing = !playing;
        }
        syncPlayBtn();
      }
    }

    playBtn.addEventListener('click', function () {
      sfx.unlock();
      if (finished) {
        setFinished(false);
        currentTime = 0;
        lastSceneIdx = 0;
        playing = true;
      } else {
        playing = !playing;
      }
      syncPlayBtn();
    });

    canvas.addEventListener('click', function () {
      sfx.unlock();
      playing = !playing;
      syncPlayBtn();
    });

    muteBtn.addEventListener('click', function () {
      var m = sfx.toggleMute();
      muteBtn.innerHTML = m ? ICON_SOUND_OFF : ICON_SOUND_ON;
      muteBtn.setAttribute('aria-label', m ? 'Unmute' : 'Mute');
    });

    replayBtn.addEventListener('click', function () {
      sfx.unlock();
      setFinished(false);
      currentTime = 0;
      lastSceneIdx = 0;
      playing = true;
      syncPlayBtn();
      sfx.step();
    });

    doneBtn.addEventListener('click', function () {
      close();
      var newRunBtn = document.getElementById('newRunBtn');
      if (newRunBtn) newRunBtn.click();
    });

    barBtns.forEach(function (btn) {
      btn.addEventListener('click', function () {
        var idx = Number(btn.getAttribute('data-pv-scene')) || 0;
        if (timeline[idx]) {
          lastSceneIdx = idx;
          setFinished(false);
          playing = true;
          syncPlayBtn();
          seekTo(timeline[idx].start + 20);
          sfx.step();
        }
      });
    });

    var dragging = false;
    scrubberEl.addEventListener('pointerdown', function (e) {
      dragging = true;
      scrubberEl.setPointerCapture(e.pointerId);
      scrubFromClientX(e.clientX);
    });
    scrubberEl.addEventListener('pointermove', function (e) {
      if (dragging) scrubFromClientX(e.clientX);
    });
    scrubberEl.addEventListener('pointerup', function () {
      dragging = false;
    });

    closeBtn.addEventListener('click', close);
    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) close();
    });

    document.addEventListener('keydown', onKey);
    global.addEventListener('resize', resize);

    resize();
    syncPlayBtn();
    sfx.step();
    rafId = requestAnimationFrame(tick);
  }

  document.addEventListener('DOMContentLoaded', function () {
    var btn = document.getElementById('howToUseBtn');
    if (btn) {
      btn.addEventListener('click', launch);
    }
  });

  global.LorraineHowTo = {
    launch: launch,
  };
})(window);

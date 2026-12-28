(function (global) {
  'use strict';

  var EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  var ui = {
    mode: 'login',
    gateView: 'code',
    email: '',
    password: '',
    name: '',
    nickname: '',
    education: '',
    contact: '',
    earlySuccess: '',
    earlyRequestId: '',
    earlyCode: '',
    prefillCode: '',
    earlyPollTimer: null,
    adminCodes: [],
    adminRequests: [],
    registeredUsers: [],
    generatedCode: '',
    pendingTier: '',
    busy: false,
    error: '',
  };

  var EYE_OPEN_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>';
  var EYE_OFF_SVG = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19m-6.72-1.07a3 3 0 1 1-4.24-4.24"/><line x1="1" y1="1" x2="23" y2="23"/></svg>';

  function passFieldHtml(inputHtml, disabled) {
    return '<div class="lor-pass-wrap">' +
      inputHtml +
      '<button type="button" class="lor-eye-btn" aria-label="Show password" aria-pressed="false"' + (disabled ? ' disabled' : '') + '>' +
        EYE_OPEN_SVG +
      '</button>' +
    '</div>';
  }

  function bindPassToggles(root) {
    if (!root) return;
    var btns = root.querySelectorAll('.lor-eye-btn');
    for (var i = 0; i < btns.length; i++) {
      (function (btn) {
        btn.addEventListener('click', function () {
          var wrap = btn.closest('.lor-pass-wrap');
          var input = wrap ? wrap.querySelector('input') : null;
          if (!input) return;
          var show = input.type === 'password';
          input.type = show ? 'text' : 'password';
          btn.setAttribute('aria-pressed', show ? 'true' : 'false');
          btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
          btn.innerHTML = show ? EYE_OFF_SVG : EYE_OPEN_SVG;
        });
      })(btns[i]);
    }
  }

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function postJson(url, payload) {
    var resp = await fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload || {}),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data || data.ok === false) {
      var err = new Error((data && data.error) || 'Request failed');
      err.status = resp.status;
      err.data = data;
      throw err;
    }
    return data;
  }

  function renderTrialGate(stage, ctx) {
    var st = ctx.state;
    if (st.trialExpired && ui.gateView === 'code') {
      stage.innerHTML =
        '<div class="lor-center-box">' +
          '<span class="lor-step-tag">Code Expired</span>' +
          '<h1 class="lor-title">Your access code has expired</h1>' +
          '<p class="lor-muted">Request a new personal expiring code via Early Access.</p>' +
          '<div class="lor-stack">' +
            '<button type="button" id="lorGoEarlyAccess" class="lor-btn lor-btn-primary">Join for an early access</button>' +
            '<button type="button" id="lorTrialRetry" class="lor-btn">Enter new code</button>' +
          '</div>' +
        '</div>';
      var eaBtnExp = stage.querySelector('#lorGoEarlyAccess');
      if (eaBtnExp) eaBtnExp.addEventListener('click', function () {
        ui.error = '';
        ui.earlySuccess = '';
        ui.gateView = 'early-access';
        renderTrialGate(stage, ctx);
      });
      var retryBtn = stage.querySelector('#lorTrialRetry');
      if (retryBtn) retryBtn.addEventListener('click', function () {
        st.trialExpired = false;
        ui.error = '';
        renderTrialGate(stage, ctx);
      });
      return;
    }

    if (ui.gateView === 'early-access') {
      stage.innerHTML =
        '<div class="lor-center-box">' +
          '<span class="lor-step-tag">Beta Tier</span>' +
          '<h1 class="lor-title">Join for an early access</h1>' +
          '<p class="lor-muted">Enter your educational background besides sales. We\'ll design customized features at your arsenal (e.g. if you finished Business Administration, besides Sales Tools, you\'ll unlock Business Administration Tools).</p>' +
          '<p class="lor-muted" style="font-size:12px;margin-top:6px;">Note: Our team is now working and this feature will be released after 2 weeks. The goal is not to let your educational background lay in waste just because you\'re in sales.</p>' +
          (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
          (ui.earlySuccess ? (
            '<div class="lor-ok" style="padding:10px 12px;border-radius:10px;background:rgba(16,185,129,0.12);color:#065f46;font-size:13px;margin:10px 0;">' + esc(ui.earlySuccess) + '</div>' +
            '<div style="display:flex;gap:8px;align-items:center;margin:8px 0 12px;">' +
              '<input id="lorEaInviteCode" class="lor-input" type="text" readonly placeholder="Waiting for bot to return your personal invite code..." value="' + esc(ui.earlyCode || '') + '" style="flex:1;margin:0;" />' +
              '<button type="button" id="lorEaCopyBtn" class="lor-btn" ' + (ui.earlyCode ? '' : 'disabled') + '>Copy</button>' +
            '</div>' +
            (ui.earlyCode
              ? '<button type="button" id="lorEaUnlockNow" class="lor-btn lor-btn-primary" style="width:100%;margin-bottom:8px;" ' + (st.trialBusy ? 'disabled' : '') + '>' + (st.trialBusy ? 'Unlocking...' : 'Unlock Workspace Now') + '</button>'
              : '') +
            '<button type="button" id="lorEaBack" class="lor-btn" style="width:100%;" ' + (st.trialBusy ? 'disabled' : '') + '>Back</button>'
          ) : (
            '<form id="lorEarlyAccessForm" class="lor-stack" novalidate>' +
              '<input id="lorEaNickname" class="lor-input" type="text" placeholder="Nickname" value="' + esc(ui.nickname) + '" ' + (st.trialBusy ? 'disabled' : '') + ' />' +
              '<div style="display:flex;gap:8px;align-items:center;">' +
                '<input id="lorEaEducation" class="lor-input" type="text" placeholder="Educational background besides sales" value="' + esc(ui.education) + '" style="flex:1;min-width:0;" ' + (st.trialBusy ? 'disabled' : '') + ' required />' +
                '<input id="lorEaYears" class="lor-input" type="number" min="0" max="99" placeholder="Years" value="' + esc(ui.years || '') + '" style="width:84px;flex-shrink:0;" ' + (st.trialBusy ? 'disabled' : '') + ' />' +
              '</div>' +
              '<input id="lorEaContact" class="lor-input" type="email" placeholder="Email" value="' + esc(ui.contact) + '" ' + (st.trialBusy ? 'disabled' : '') + ' required />' +
              '<input id="lorEaPhone" class="lor-input" type="tel" placeholder="Phone / Viber" value="' + esc(ui.phone || '') + '" ' + (st.trialBusy ? 'disabled' : '') + ' />' +
              '<button type="submit" class="lor-btn lor-btn-primary" ' + (st.trialBusy ? 'disabled' : '') + '>' +
                (st.trialBusy ? 'Sending...' : 'Request Early Access') +
              '</button>' +
              '<button type="button" id="lorEaBack" class="lor-btn" ' + (st.trialBusy ? 'disabled' : '') + '>Back</button>' +
            '</form>'
          )) +
        '</div>';

      var eaUnlockNow = stage.querySelector('#lorEaUnlockNow');
      if (eaUnlockNow) eaUnlockNow.addEventListener('click', async function () {
        if (st.trialBusy || !ui.earlyCode) return;
        st.trialBusy = true;
        ui.error = '';
        renderTrialGate(stage, ctx);
        try {
          var resp = await fetch('/api/lorraine/trial', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'redeem', passcode: ui.earlyCode.trim() }),
          });
          var data = await resp.json().catch(function () { return {}; });
          st.trialBusy = false;
          if (!resp.ok || !data || !data.valid) {
            st.trialExpired = Boolean(data && data.expired);
            ui.error = (data && data.error) || 'Invalid or expired access code.';
            renderTrialGate(stage, ctx);
            return;
          }
          if (ui.earlyPollTimer) {
            clearInterval(ui.earlyPollTimer);
            ui.earlyPollTimer = null;
          }
          ui.earlySuccess = '';
          ui.earlyRequestId = '';
          ui.earlyCode = '';
          ui.prefillCode = '';
          ui.gateView = 'code';
          st.trialUnlocked = true;
          st.forceInviteGate = false;
          st.trialExpired = false;
          st.trialRemainingMs = Number(data.remainingMs) || 0;
          ctx.setNotice('Access unlocked.', false);
          await ctx.refreshState();
        } catch (_err) {
          st.trialBusy = false;
          ui.error = 'Connection failed.';
          renderTrialGate(stage, ctx);
        }
      });

      var eaBack = stage.querySelector('#lorEaBack');
      if (eaBack) eaBack.addEventListener('click', function () {
        if (ui.earlyPollTimer) {
          clearInterval(ui.earlyPollTimer);
          ui.earlyPollTimer = null;
        }
        if (ui.earlyCode) ui.prefillCode = ui.earlyCode;
        ui.error = '';
        ui.earlySuccess = '';
        ui.earlyRequestId = '';
        ui.earlyCode = '';
        ui.gateView = 'code';
        renderTrialGate(stage, ctx);
      });

      var eaCopyBtn = stage.querySelector('#lorEaCopyBtn');
      if (eaCopyBtn) eaCopyBtn.addEventListener('click', function () {
        var codeInp = stage.querySelector('#lorEaInviteCode');
        var val = codeInp ? codeInp.value.trim() : '';
        if (!val) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(val).catch(function () {});
        }
        eaCopyBtn.textContent = 'Copied';
        setTimeout(function () {
          if (eaCopyBtn) eaCopyBtn.textContent = 'Copy';
        }, 2000);
      });

      var eaForm = stage.querySelector('#lorEarlyAccessForm');
      if (eaForm) {
        eaForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          if (st.trialBusy) return;
          var nickEl = stage.querySelector('#lorEaNickname');
          var eduEl = stage.querySelector('#lorEaEducation');
          var yrsEl = stage.querySelector('#lorEaYears');
          var conEl = stage.querySelector('#lorEaContact');
          var phoneEl = stage.querySelector('#lorEaPhone');
          ui.nickname = nickEl ? nickEl.value.trim() : '';
          ui.education = eduEl ? eduEl.value.trim() : '';
          ui.years = yrsEl ? yrsEl.value.trim() : '';
          ui.contact = conEl ? conEl.value.trim() : '';
          ui.phone = phoneEl ? phoneEl.value.trim() : '';
          if (!ui.education) {
            ui.error = 'Enter your educational background besides sales.';
            renderTrialGate(stage, ctx);
            return;
          }
          if (!ui.contact) {
            ui.error = 'Enter your email.';
            renderTrialGate(stage, ctx);
            return;
          }
          st.trialBusy = true;
          ui.error = '';
          ui.earlySuccess = '';
          renderTrialGate(stage, ctx);
          try {
            var res = await postJson('/api/lorraine/trial', {
              action: 'early-access',
              nickname: ui.nickname,
              education: ui.education,
              years: ui.years,
              contact: ui.contact,
              phone: ui.phone,
            });
            st.trialBusy = false;
            ui.nickname = '';
            ui.education = '';
            ui.years = '';
            ui.contact = '';
            ui.phone = '';
            ui.earlyRequestId = (res && res.requestId) ? String(res.requestId) : '';
            ui.earlyCode = (res && res.code) ? String(res.code) : '';
            ui.earlySuccess = (res && res.message) || 'Request sent. Waiting for approval...';
            if (ui.earlyPollTimer) {
              clearInterval(ui.earlyPollTimer);
              ui.earlyPollTimer = null;
            }
            if (ui.earlyRequestId && !ui.earlyCode) {
              ui.earlyPollTimer = setInterval(async function () {
                if (ui.gateView !== 'early-access' || !ui.earlyRequestId) {
                  clearInterval(ui.earlyPollTimer);
                  ui.earlyPollTimer = null;
                  return;
                }
                try {
                  var pollRes = await fetch('/api/lorraine/trial?earlyRequestId=' + encodeURIComponent(ui.earlyRequestId), {
                    method: 'GET',
                    credentials: 'same-origin',
                    headers: { Accept: 'application/json' },
                  });
                  var pollData = await pollRes.json().catch(function () { return {}; });
                  if (pollData && pollData.status === 'approved' && pollData.code) {
                    clearInterval(ui.earlyPollTimer);
                    ui.earlyPollTimer = null;
                    ui.earlyCode = String(pollData.code);
                    ui.earlySuccess = 'Approved! Your personal invite code is ready. Click Unlock Workspace Now to enter.';
                    renderTrialGate(stage, ctx);
                  } else if (pollData && pollData.status === 'declined') {
                    clearInterval(ui.earlyPollTimer);
                    ui.earlyPollTimer = null;
                    ui.earlySuccess = '';
                    ui.error = 'Your early access request was declined.';
                    renderTrialGate(stage, ctx);
                  }
                } catch (_pollErr) {
                  // keep polling quietly
                }
              }, 3000);
            }
            renderTrialGate(stage, ctx);
          } catch (err) {
            st.trialBusy = false;
            ui.error = err.message || 'Could not send request.';
            renderTrialGate(stage, ctx);
          }
        });
      }
      return;
    }

    if (ui.gateView === 'registered-auth') {
      stage.innerHTML =
        '<div class="lor-center-box">' +
          '<span class="lor-step-tag">Restricted</span>' +
          '<h1 class="lor-title">View registered</h1>' +
          '<p class="lor-muted">Enter admin passcode to view registered emails and nicknames.</p>' +
          (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
          '<form id="lorRegAuthForm" class="lor-stack" novalidate>' +
            passFieldHtml('<input id="lorRegAdminPass" class="lor-input" type="password" placeholder="Admin passcode" autocomplete="off" ' + (st.trialBusy ? 'disabled' : '') + ' required />', st.trialBusy) +
            '<button type="submit" class="lor-btn lor-btn-primary" ' + (st.trialBusy ? 'disabled' : '') + '>' +
              (st.trialBusy ? 'Verifying...' : 'View registered') +
            '</button>' +
            '<button type="button" id="lorRegAuthBack" class="lor-btn" ' + (st.trialBusy ? 'disabled' : '') + '>Back</button>' +
          '</form>' +
        '</div>';

      var regPass = stage.querySelector('#lorRegAdminPass');
      bindPassToggles(stage);
      if (regPass && !st.trialBusy) setTimeout(function () { regPass.focus(); }, 20);
      var regAuthBack = stage.querySelector('#lorRegAuthBack');
      if (regAuthBack) regAuthBack.addEventListener('click', function () {
        ui.error = '';
        ui.gateView = 'code';
        renderTrialGate(stage, ctx);
      });
      var regAuthForm = stage.querySelector('#lorRegAuthForm');
      if (regAuthForm) {
        regAuthForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          if (st.trialBusy) return;
          var pw = regPass ? regPass.value : '';
          if (!pw) {
            ui.error = 'Enter admin passcode.';
            renderTrialGate(stage, ctx);
            return;
          }
          st.trialBusy = true;
          ui.error = '';
          renderTrialGate(stage, ctx);
          try {
            await postJson('/api/lorraine/trial', { action: 'admin-login', password: pw });
            var res = await postJson('/api/lorraine/trial', { action: 'admin-registered' });
            st.trialBusy = false;
            ui.registeredUsers = (res && res.registered) || [];
            ui.gateView = 'registered-list';
            renderTrialGate(stage, ctx);
          } catch (err) {
            st.trialBusy = false;
            ui.error = err.message || 'Invalid admin passcode.';
            renderTrialGate(stage, ctx);
          }
        });
      }
      return;
    }

    if (ui.gateView === 'registered-list') {
      var regHtml = ui.registeredUsers.length
        ? ui.registeredUsers.map(function (u) {
            return '<div style="padding:8px 0;border-bottom:1px solid rgba(0,0,0,0.08);text-align:left;">' +
              '<div style="font-size:13px;font-weight:600;">' + esc(u.nickname || '-') + '</div>' +
              '<div class="lor-muted" style="font-size:12px;word-break:break-all;">' + esc(u.email || '') + '</div>' +
            '</div>';
          }).join('')
        : '<p class="lor-muted" style="font-size:13px;">No registered users yet.</p>';

      stage.innerHTML =
        '<div class="lor-center-box" style="max-width:440px;">' +
          '<span class="lor-step-tag">Admin</span>' +
          '<h1 class="lor-title">Registered (' + esc(String(ui.registeredUsers.length)) + ')</h1>' +
          (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
          '<div style="max-height:280px;overflow-y:auto;margin:10px 0 14px;">' +
            regHtml +
          '</div>' +
          '<div style="display:flex;gap:8px;">' +
            '<button type="button" id="lorRegRefresh" class="lor-btn" style="flex:1;" ' + (st.trialBusy ? 'disabled' : '') + '>' + (st.trialBusy ? 'Refreshing...' : 'Refresh') + '</button>' +
            '<button type="button" id="lorRegListBack" class="lor-btn lor-btn-primary" style="flex:1;" ' + (st.trialBusy ? 'disabled' : '') + '>Back</button>' +
          '</div>' +
        '</div>';

      var regRefresh = stage.querySelector('#lorRegRefresh');
      if (regRefresh) {
        regRefresh.addEventListener('click', async function () {
          if (st.trialBusy) return;
          st.trialBusy = true;
          ui.error = '';
          renderTrialGate(stage, ctx);
          try {
            var res = await postJson('/api/lorraine/trial', { action: 'admin-registered' });
            st.trialBusy = false;
            ui.registeredUsers = (res && res.registered) || [];
            renderTrialGate(stage, ctx);
          } catch (err) {
            st.trialBusy = false;
            if (err && err.status === 401) {
              ui.gateView = 'registered-auth';
            }
            ui.error = err.message || 'Could not load registered users.';
            renderTrialGate(stage, ctx);
          }
        });
      }

      var regListBack = stage.querySelector('#lorRegListBack');
      if (regListBack) {
        regListBack.addEventListener('click', function () {
          ui.error = '';
          ui.gateView = 'code';
          renderTrialGate(stage, ctx);
        });
      }
      return;
    }

    if (ui.gateView === 'admin-login') {
      stage.innerHTML =
        '<div class="lor-center-box">' +
          '<span class="lor-step-tag">Restricted</span>' +
          '<h1 class="lor-title">Admin Access</h1>' +
          (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
          '<form id="lorAdminLoginForm" class="lor-stack" novalidate>' +
            passFieldHtml('<input id="lorAdminPass" class="lor-input" type="password" placeholder="Admin password" autocomplete="off" ' + (st.trialBusy ? 'disabled' : '') + ' required />', st.trialBusy) +
            '<button type="submit" class="lor-btn lor-btn-primary" ' + (st.trialBusy ? 'disabled' : '') + '>' +
              (st.trialBusy ? 'Verifying...' : 'Enter Admin') +
            '</button>' +
            '<button type="button" id="lorAdminBack" class="lor-btn" ' + (st.trialBusy ? 'disabled' : '') + '>Back</button>' +
          '</form>' +
        '</div>';

      var admPass = stage.querySelector('#lorAdminPass');
      bindPassToggles(stage);
      if (admPass && !st.trialBusy) setTimeout(function () { admPass.focus(); }, 20);
      var admBack = stage.querySelector('#lorAdminBack');
      if (admBack) admBack.addEventListener('click', function () {
        ui.error = '';
        ui.gateView = 'code';
        if (st.trialUnlocked && !st.forceInviteGate && !st.authenticated) {
          renderGuest(stage, ctx);
        } else {
          renderTrialGate(stage, ctx);
        }
      });
      var admForm = stage.querySelector('#lorAdminLoginForm');
      if (admForm) {
        admForm.addEventListener('submit', async function (e) {
          e.preventDefault();
          if (st.trialBusy) return;
          var pw = admPass ? admPass.value : '';
          if (!pw) {
            ui.error = 'Enter admin password.';
            renderTrialGate(stage, ctx);
            return;
          }
          st.trialBusy = true;
          ui.error = '';
          renderTrialGate(stage, ctx);
          try {
            var res = await postJson('/api/lorraine/trial', {
              action: 'admin-login',
              password: pw,
              enterWorkspace: true,
            });
            st.trialBusy = false;
            st.trialUnlocked = true;
            st.forceInviteGate = false;
            st.trialExpired = false;
            st.isAdmin = true;
            st.trialRemainingMs = Number(res && res.remainingMs) || 0;
            ui.gateView = 'code';
            ctx.setNotice('Admin Access unlocked.', false);
            await ctx.refreshState();
          } catch (err) {
            st.trialBusy = false;
            ui.error = err.message || 'Invalid admin password.';
            renderTrialGate(stage, ctx);
          }
        });
      }
      return;
    }

    var slotsLeft = Math.max(0, 10 - (Number(st.earlyAccessApproved) || 0));
    stage.innerHTML =
      '<div class="lor-center-box">' +
        '<span class="lor-step-tag">Beta Access</span>' +
        '<h1 class="lor-title">Enter access code</h1>' +
        '<p class="lor-muted">Unlock Lorraine workspace with your personal expiring code.</p>' +
        (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
        '<form id="lorTrialForm" class="lor-stack" novalidate>' +
          passFieldHtml('<input id="lorTrialInput" class="lor-input" type="password" placeholder="Access code (LOR-...)" value="' + esc(ui.prefillCode || '') + '" autocomplete="off" spellcheck="false" ' + (st.trialBusy ? 'disabled' : '') + ' required />', st.trialBusy) +
          '<button type="submit" class="lor-btn lor-btn-primary" ' + (st.trialBusy ? 'disabled' : '') + '>' +
            (st.trialBusy ? 'Checking...' : 'Unlock') +
          '</button>' +
        '</form>' +
        (st.oauthConfigured
          ? '<button type="button" id="lorTrialGoogleBtn" class="lor-btn" style="margin-top:8px;width:100%;" ' + (st.trialBusy ? 'disabled' : '') + '>Continue with Google</button>'
          : '') +
        '<button type="button" id="lorJoinEarlyBtn" class="lor-btn" style="margin-top:8px;width:100%;" ' + (st.trialBusy ? 'disabled' : '') + '>Join for an early access</button>' +
        '<div style="margin-top:10px;padding:8px 12px;border-radius:8px;background:rgba(109,40,217,0.1);border:1px solid rgba(109,40,217,0.28);color:#5b21b6;font-size:15px;font-weight:700;text-align:center;">' + esc(String(slotsLeft)) + '/10 slots left</div>' +
        '<button type="button" id="lorAdminBtn" class="lor-btn" style="margin-top:8px;width:100%;opacity:0.75;font-size:12px;" ' + (st.trialBusy ? 'disabled' : '') + '>Admin Door</button>' +
        '<button type="button" id="lorViewRegisteredBtn" class="lor-btn" style="margin-top:8px;width:100%;opacity:0.75;font-size:12px;" ' + (st.trialBusy ? 'disabled' : '') + '>View registered</button>' +
      '</div>';

    var trialGoogleBtn = stage.querySelector('#lorTrialGoogleBtn');
    if (trialGoogleBtn) {
      trialGoogleBtn.addEventListener('click', async function () {
        if (st.trialBusy) return;
        st.trialBusy = true;
        ui.error = '';
        renderTrialGate(stage, ctx);
        try {
          var returnTo = (window.location && window.location.pathname) || '/';
          var res = await postJson('/api/lorraine/auth', {
            action: 'google-signin',
            returnTo: returnTo,
          });
          if (res && res.url) {
            window.location.href = res.url;
            return;
          }
          throw new Error('Could not start Google sign-in.');
        } catch (err) {
          st.trialBusy = false;
          ui.error = err.message || 'Google sign-in failed.';
          renderTrialGate(stage, ctx);
        }
      });
    }

    var joinBtn = stage.querySelector('#lorJoinEarlyBtn');
    bindPassToggles(stage);
    if (joinBtn) joinBtn.addEventListener('click', function () {
      ui.error = '';
      ui.earlySuccess = '';
      ui.gateView = 'early-access';
      renderTrialGate(stage, ctx);
    });

    var adminBtn = stage.querySelector('#lorAdminBtn');
    if (adminBtn) adminBtn.addEventListener('click', function () {
      ui.error = '';
      ui.gateView = 'admin-login';
      renderTrialGate(stage, ctx);
    });

    var viewRegBtn = stage.querySelector('#lorViewRegisteredBtn');
    if (viewRegBtn) viewRegBtn.addEventListener('click', async function () {
      if (st.trialBusy) return;
      ui.error = '';
      st.trialBusy = true;
      renderTrialGate(stage, ctx);
      try {
        var res = await postJson('/api/lorraine/trial', { action: 'admin-registered' });
        st.trialBusy = false;
        ui.registeredUsers = (res && res.registered) || [];
        ui.gateView = 'registered-list';
        renderTrialGate(stage, ctx);
      } catch (err) {
        st.trialBusy = false;
        ui.error = '';
        ui.gateView = 'registered-auth';
        renderTrialGate(stage, ctx);
      }
    });

    var form = stage.querySelector('#lorTrialForm');
    var input = stage.querySelector('#lorTrialInput');
    if (input && !st.trialBusy) setTimeout(function () { input.focus(); }, 20);
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (st.trialBusy) return;
        var passcode = input ? input.value.trim() : '';
        if (!passcode) {
          ui.error = 'Enter your access code.';
          renderTrialGate(stage, ctx);
          return;
        }
        st.trialBusy = true;
        ui.error = '';
        renderTrialGate(stage, ctx);
        try {
          var resp = await fetch('/api/lorraine/trial', {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'redeem', passcode: passcode }),
          });
          var data = await resp.json().catch(function () { return {}; });
          st.trialBusy = false;
          if (!resp.ok || !data || !data.valid) {
            st.trialExpired = Boolean(data && data.expired);
            ui.error = (data && data.error) || 'Invalid or expired access code.';
            renderTrialGate(stage, ctx);
            return;
          }
          st.trialUnlocked = true;
          st.forceInviteGate = false;
          st.trialExpired = false;
          st.trialRemainingMs = Number(data.remainingMs) || 0;
          ctx.setNotice('Access unlocked.', false);
          await ctx.refreshState();
        } catch (_err) {
          st.trialBusy = false;
          ui.error = 'Connection failed.';
          renderTrialGate(stage, ctx);
        }
      });
    }
  }

  function renderGuest(stage, ctx) {
    var isSignup = ui.mode === 'signup';
    stage.innerHTML =
      '<div class="lor-center-box">' +
        '<h1 class="lor-title">' + (isSignup ? 'Create an account' : 'Sign in') + '</h1>' +
        (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
        '<form id="lorAuthForm" class="lor-stack" novalidate>' +
          '<input id="lorAuthEmail" class="lor-input" type="email" placeholder="Work email" autocomplete="email" value="' + esc(ui.email) + '" ' + (ui.busy ? 'disabled' : '') + ' required />' +
          passFieldHtml('<input id="lorAuthPass" class="lor-input" type="password" placeholder="Password" autocomplete="' + (isSignup ? 'new-password' : 'current-password') + '" value="' + esc(ui.password) + '" ' + (ui.busy ? 'disabled' : '') + ' required />', ui.busy) +
          '<button type="submit" class="lor-btn lor-btn-primary"' + (ui.busy ? ' disabled' : '') + '>' +
            (ui.busy ? (isSignup ? 'Creating account...' : 'Signing in...') : (isSignup ? 'Create account' : 'Sign in')) +
          '</button>' +
        '</form>' +
        '<button type="button" id="lorGoogleSignIn" class="lor-btn" style="margin-top:8px;width:100%"' + (ui.busy ? ' disabled' : '') + '>' +
          'Continue with Google' +
        '</button>' +
        '<button type="button" id="lorAuthToggle" class="lor-btn" style="margin-top:8px;width:100%;border:none;background:transparent;color:var(--lor-muted,#6b7280)"' + (ui.busy ? ' disabled' : '') + '>' +
          (isSignup ? 'Already have an account? Sign in' : 'Create an account') +
        '</button>' +
        '<button type="button" id="lorGuestAdminBtn" class="lor-btn" style="margin-top:4px;width:100%;border:none;background:transparent;color:var(--lor-muted,#6b7280);font-size:12px;opacity:0.75"' + (ui.busy ? ' disabled' : '') + '>' +
          'Admin Access' +
        '</button>' +
      '</div>';

    var form = stage.querySelector('#lorAuthForm');
    bindPassToggles(stage);
    if (form) {
      form.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (ui.busy) return;
        var emailEl = stage.querySelector('#lorAuthEmail');
        var passEl = stage.querySelector('#lorAuthPass');

        ui.email = emailEl ? emailEl.value.trim().toLowerCase() : '';
        ui.password = passEl ? passEl.value : '';

        if (!EMAIL_RE.test(ui.email)) {
          ui.error = 'Enter a valid email address.';
          renderGuest(stage, ctx);
          return;
        }
        if (!ui.password) {
          ui.error = 'Enter your password.';
          renderGuest(stage, ctx);
          return;
        }
        if (ui.mode === 'signup' && ui.password.length < 6) {
          ui.error = 'Password must be at least 6 characters.';
          renderGuest(stage, ctx);
          return;
        }

        ui.busy = true;
        ui.error = '';
        renderGuest(stage, ctx);

        try {
          await postJson('/api/lorraine/auth', {
            action: ui.mode === 'signup' ? 'signup' : 'login',
            email: ui.email,
            password: ui.password,
          });
          ui.password = '';
          ui.busy = false;
          await ctx.refreshState();
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Authentication failed.';
          renderGuest(stage, ctx);
        }
      });
    }

    var toggleBtn = stage.querySelector('#lorAuthToggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', function () {
        if (ui.busy) return;
        ui.mode = ui.mode === 'signup' ? 'login' : 'signup';
        ui.error = '';
        renderGuest(stage, ctx);
      });
    }

    var googleBtn = stage.querySelector('#lorGoogleSignIn');
    if (googleBtn) {
      googleBtn.addEventListener('click', async function () {
        if (ui.busy) return;
        ui.busy = true;
        ui.error = '';
        renderGuest(stage, ctx);
        try {
          var returnTo = (window.location && window.location.pathname) || '/';
          var res = await postJson('/api/lorraine/auth', {
            action: 'google-signin',
            returnTo: returnTo,
          });
          if (res && res.url) {
            window.location.href = res.url;
            return;
          }
          throw new Error('Could not start Google sign-in.');
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Google sign-in failed.';
          renderGuest(stage, ctx);
        }
      });
    }

    var guestAdminBtn = stage.querySelector('#lorGuestAdminBtn');
    if (guestAdminBtn) {
      guestAdminBtn.addEventListener('click', function () {
        if (ui.busy) return;
        ui.error = '';
        ui.gateView = 'admin-login';
        renderTrialGate(stage, ctx);
      });
    }
  }

  function renderAccount(stage, ctx) {
    var st = ctx.state;
    var user = st.user || {};
    var oauth = user.oauth || {};
    var connected = Boolean(oauth.connected);
    var tier = (user.entitlements && user.entitlements.id) || user.tier || 't1_basic';
    var tierMeta = {
      t1_basic: {
        label: 'Basic',
        desc: 'Manual Filters list after Run, CRM Core, 5-day follow-ups, call scripts, and email/SMS.',
      },
      t2_pro: {
        label: 'Pro',
        desc: 'Auto-calls immediately on Run, in-app VoIP dial, calendar conflict skip, and meeting reminders.',
      },
      t3_enterprise: {
        label: 'Enterprise',
        desc: 'Everything in Pro plus auto-booked Zoom video calls and shared team host slot lock.',
      },
      t4_millions: {
        label: 'Millions · 2x Clones',
        desc: 'Everything in Enterprise plus 2x parallel self-clones (CLONE_1 & CLONE_2) and day-of video call reminders.',
      },
    };
    var activeMeta = tierMeta[tier] || tierMeta.t1_basic;

    stage.innerHTML =
      '<div class="lor-canvas">' +
        '<div class="lor-step-card">' +
          '<div class="lor-step-head">' +
            '<span class="lor-step-tag">Workspace Plan · All Tiers Unlocked</span>' +
            '<span class="lor-chip ' + (tier !== 't1_basic' ? 'is-live' : '') + '">' + esc(activeMeta.label) + '</span>' +
          '</div>' +
          '<p class="lor-muted">' + esc(activeMeta.desc) + '</p>' +
          '<div class="lor-seg">' +
            '<button type="button" class="lor-seg-btn' + (tier === 't1_basic' ? ' is-active' : '') + '" data-set-tier="t1_basic"' + (ui.busy ? ' disabled' : '') + '>Basic</button>' +
            '<button type="button" class="lor-seg-btn' + (tier === 't2_pro' ? ' is-active' : '') + '" data-set-tier="t2_pro"' + (ui.busy ? ' disabled' : '') + '>Pro</button>' +
            '<button type="button" class="lor-seg-btn' + (tier === 't3_enterprise' ? ' is-active' : '') + '" data-set-tier="t3_enterprise"' + (ui.busy ? ' disabled' : '') + '>Enterprise</button>' +
            '<button type="button" class="lor-seg-btn' + (tier === 't4_millions' ? ' is-active' : '') + '" data-set-tier="t4_millions"' + (ui.busy ? ' disabled' : '') + '>Millions</button>' +
          '</div>' +
          (ui.pendingTier
            ? '<form id="lorTierPassForm" class="lor-stack" style="margin-top:8px;" novalidate>' +
                '<div class="lor-step-head">' +
                  '<span class="lor-step-tag">Admin Access · ' + esc(tierMeta[ui.pendingTier] ? tierMeta[ui.pendingTier].label : ui.pendingTier) + '</span>' +
                '</div>' +
                passFieldHtml('<input id="lorTierAdminPass" class="lor-input" type="password" placeholder="Enter admin passcode" autocomplete="off" ' + (ui.busy ? 'disabled' : '') + ' required />', ui.busy) +
                '<div class="lor-action-bar">' +
                  '<button type="submit" class="lor-btn lor-btn-primary"' + (ui.busy ? ' disabled' : '') + '>' + (ui.busy ? 'Verifying...' : 'Unlock ' + esc(tierMeta[ui.pendingTier] ? tierMeta[ui.pendingTier].label : 'Plan')) + '</button>' +
                  '<button type="button" id="lorTierPassCancel" class="lor-btn"' + (ui.busy ? ' disabled' : '') + '>Cancel</button>' +
                '</div>' +
              '</form>'
            : '') +
        '</div>' +
        '<div class="lor-step-card">' +
          '<span class="lor-step-tag">Account &amp; Google</span>' +
          '<div class="lor-kv">' +
            '<div class="lor-kv-row"><span class="lor-muted">Email</span><span>' + esc(user.email || '') + '</span></div>' +
            '<div class="lor-kv-row"><span class="lor-muted">Google</span><span>' + esc(connected ? (oauth.googleEmail || 'Connected') : 'Not connected') + '</span></div>' +
            '<div class="lor-kv-row"><span class="lor-muted">Total Leads</span><span>' + esc(Array.isArray(user.leads) ? user.leads.length : 0) + '</span></div>' +
            (user.geminiQuota
              ? '<div class="lor-kv-row"><span class="lor-muted">AI Runs Today</span><span>' +
                esc(
                  user.geminiQuota.isOwner
                    ? 'Unlimited (Owner)'
                    : String(user.geminiQuota.dailyResearchUsed || 0) +
                      ' / ' +
                      String(user.geminiQuota.dailyResearchLimit || 5) +
                      ' · Trial ' +
                      String(user.geminiQuota.trialResearchUsed || 0) +
                      ' / ' +
                      String(user.geminiQuota.trialResearchLimit || 20)
                ) +
                '</span></div>'
              : '') +
          '</div>' +
          (ui.error ? '<div class="lor-err">' + esc(ui.error) + '</div>' : '') +
          '<div class="lor-action-bar">' +
            (!connected
              ? '<button type="button" id="lorAccConnect" class="lor-btn lor-btn-primary"' + (ui.busy || !st.oauthConfigured ? ' disabled' : '') + '>Connect Google</button>'
              : '<button type="button" id="lorAccDisconnect" class="lor-btn"' + (ui.busy ? ' disabled' : '') + '>Disconnect Google</button>') +
            '<button type="button" id="lorAccLogout" class="lor-btn"' + (ui.busy ? ' disabled' : '') + '>Sign out</button>' +
          '</div>' +
        '</div>' +
        '<div class="lor-step-card">' +
          '<div class="lor-step-head">' +
            '<span class="lor-step-tag">BYO Carrier Keys (Optional)</span>' +
            '<span class="lor-chip ' + ((user.byo && (user.byo.hasSemaphoreKey || user.byo.hasTwilio)) ? 'is-live' : '') + '">' +
              ((user.byo && (user.byo.hasSemaphoreKey || user.byo.hasTwilio)) ? 'Custom Keys Active' : 'Managed / Default') +
            '</span>' +
          '</div>' +
          '<p class="lor-muted">Use your own Semaphore or Twilio credentials to pay your own carrier credits.</p>' +
          '<form id="lorByoForm" class="lor-stack" novalidate>' +
            '<input id="lorByoSemKey" class="lor-input" type="password" placeholder="' + (user.byo && user.byo.hasSemaphoreKey ? 'Semaphore API Key (saved — enter to replace)' : 'Semaphore API Key (PH SMS)') + '" autocomplete="off" ' + (ui.busy ? 'disabled' : '') + ' />' +
            '<input id="lorByoTwSid" class="lor-input" type="text" placeholder="' + (user.byo && user.byo.hasTwilio ? 'Twilio Account SID (saved)' : 'Twilio Account SID (optional)') + '" autocomplete="off" ' + (ui.busy ? 'disabled' : '') + ' />' +
            '<input id="lorByoTwTok" class="lor-input" type="password" placeholder="Twilio Auth Token (optional)" autocomplete="off" ' + (ui.busy ? 'disabled' : '') + ' />' +
            '<input id="lorByoTwFrom" class="lor-input" type="text" placeholder="' + esc((user.byo && user.byo.twilioFromNumber) || 'Twilio From Number (+1...)') + '" autocomplete="off" ' + (ui.busy ? 'disabled' : '') + ' />' +
            '<div class="lor-action-bar">' +
              '<button type="submit" class="lor-btn lor-btn-primary"' + (ui.busy ? ' disabled' : '') + '>Save BYO Keys</button>' +
              ((user.byo && (user.byo.hasSemaphoreKey || user.byo.hasTwilio))
                ? '<button type="button" id="lorByoClearBtn" class="lor-btn"' + (ui.busy ? ' disabled' : '') + '>Clear</button>'
                : '') +
            '</div>' +
          '</form>' +
        '</div>' +
      '</div>';

    bindPassToggles(stage);

    stage.querySelectorAll('[data-set-tier]').forEach(function (btn) {
      btn.addEventListener('click', async function () {
        var nextTier = btn.getAttribute('data-set-tier');
        if (!nextTier || nextTier === tier || ui.busy) return;
        if (nextTier !== 't1_basic' && !st.isAdmin) {
          ui.pendingTier = nextTier;
          ui.error = '';
          renderAccount(stage, ctx);
          var tierPassEl = stage.querySelector('#lorTierAdminPass');
          if (tierPassEl) setTimeout(function () { tierPassEl.focus(); }, 20);
          return;
        }
        ui.pendingTier = '';
        ui.busy = true;
        ui.error = '';
        renderAccount(stage, ctx);
        try {
          var res = await postJson('/api/lorraine/auth', { action: 'set-tier', tier: nextTier });
          ui.busy = false;
          if (res && res.user) ctx.applyUser(res.user);
          ctx.setNotice((tierMeta[nextTier] ? tierMeta[nextTier].label : 'Plan') + ' active.', false);
        } catch (err) {
          ui.busy = false;
          if (err && err.data && err.data.adminRequired) {
            st.isAdmin = false;
            ui.pendingTier = nextTier;
          }
          ui.error = err.message || 'Unable to switch plan.';
          renderAccount(stage, ctx);
        }
      });
    });

    var tierPassForm = stage.querySelector('#lorTierPassForm');
    if (tierPassForm) {
      tierPassForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (ui.busy || !ui.pendingTier) return;
        var targetTier = ui.pendingTier;
        var passInput = stage.querySelector('#lorTierAdminPass');
        var pw = passInput ? passInput.value : '';
        if (!pw) {
          ui.error = 'Enter admin passcode.';
          renderAccount(stage, ctx);
          return;
        }
        ui.busy = true;
        ui.error = '';
        renderAccount(stage, ctx);
        try {
          var res = await postJson('/api/lorraine/auth', {
            action: 'set-tier',
            tier: targetTier,
            adminPasscode: pw,
          });
          ui.busy = false;
          ui.pendingTier = '';
          st.isAdmin = true;
          if (res && res.user) ctx.applyUser(res.user);
          ctx.setNotice((tierMeta[targetTier] ? tierMeta[targetTier].label : 'Plan') + ' active.', false);
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Invalid admin passcode.';
          renderAccount(stage, ctx);
        }
      });
    }

    var tierPassCancel = stage.querySelector('#lorTierPassCancel');
    if (tierPassCancel) {
      tierPassCancel.addEventListener('click', function () {
        ui.pendingTier = '';
        ui.error = '';
        renderAccount(stage, ctx);
      });
    }

    var connectBtn = stage.querySelector('#lorAccConnect');
    if (connectBtn) {
      connectBtn.addEventListener('click', async function () {
        if (ui.busy) return;
        ui.busy = true;
        try {
          var returnTo = (window.location && window.location.pathname) || '/';
          var res = await postJson('/api/lorraine/auth', { action: 'oauth-url', returnTo: returnTo });
          if (res && res.url) {
            window.location.href = res.url;
            return;
          }
          throw new Error('Unable to start Google sign-in.');
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Unable to connect Google.';
          renderAccount(stage, ctx);
        }
      });
    }

    var disconnectBtn = stage.querySelector('#lorAccDisconnect');
    if (disconnectBtn) {
      disconnectBtn.addEventListener('click', async function () {
        if (ui.busy) return;
        ui.busy = true;
        try {
          var res = await postJson('/api/lorraine/auth', { action: 'disconnect-oauth' });
          ui.busy = false;
          if (res && res.user) ctx.applyUser(res.user);
          ctx.setNotice('Google disconnected.', false);
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Unable to disconnect.';
          renderAccount(stage, ctx);
        }
      });
    }

    var byoForm = stage.querySelector('#lorByoForm');
    if (byoForm) {
      byoForm.addEventListener('submit', async function (e) {
        e.preventDefault();
        if (ui.busy) return;
        var semEl = stage.querySelector('#lorByoSemKey');
        var sidEl = stage.querySelector('#lorByoTwSid');
        var tokEl = stage.querySelector('#lorByoTwTok');
        var fromEl = stage.querySelector('#lorByoTwFrom');
        ui.busy = true;
        ui.error = '';
        renderAccount(stage, ctx);
        try {
          var res = await postJson('/api/lorraine/auth', {
            action: 'save-byo-telecom',
            semaphoreApiKey: semEl ? semEl.value.trim() : '',
            twilioAccountSid: sidEl ? sidEl.value.trim() : '',
            twilioAuthToken: tokEl ? tokEl.value.trim() : '',
            twilioFromNumber: fromEl ? fromEl.value.trim() : '',
          });
          ui.busy = false;
          if (res && res.user) ctx.applyUser(res.user);
          ctx.setNotice('BYO carrier keys saved.', false);
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Unable to save BYO keys.';
          renderAccount(stage, ctx);
        }
      });
    }

    var byoClearBtn = stage.querySelector('#lorByoClearBtn');
    if (byoClearBtn) {
      byoClearBtn.addEventListener('click', async function () {
        if (ui.busy) return;
        ui.busy = true;
        ui.error = '';
        renderAccount(stage, ctx);
        try {
          var res = await postJson('/api/lorraine/auth', { action: 'save-byo-telecom', clear: true });
          ui.busy = false;
          if (res && res.user) ctx.applyUser(res.user);
          ctx.setNotice('BYO carrier keys cleared.', false);
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Unable to clear BYO keys.';
          renderAccount(stage, ctx);
        }
      });
    }

    var logoutBtn = stage.querySelector('#lorAccLogout');
    if (logoutBtn) {
      logoutBtn.addEventListener('click', async function () {
        if (ui.busy) return;
        ui.busy = true;
        try {
          await postJson('/api/lorraine/auth', { action: 'logout' });
          ui.busy = false;
          await ctx.refreshState();
        } catch (err) {
          ui.busy = false;
          ui.error = err.message || 'Unable to sign out.';
          renderAccount(stage, ctx);
        }
      });
    }
  }

  function setGateView(view) {
    ui.error = '';
    ui.gateView = view || 'code';
  }

  function promptTierPasscode(tierId) {
    ui.error = '';
    ui.pendingTier = tierId || '';
  }

  global.LorraineAuth = {
    renderTrialGate: renderTrialGate,
    renderGuest: renderGuest,
    renderAccount: renderAccount,
    setGateView: setGateView,
    promptTierPasscode: promptTierPasscode,
  };
})(window);

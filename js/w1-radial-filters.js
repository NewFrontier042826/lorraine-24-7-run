(function (global) {
  'use strict';

  var SLICES = [
    {
      id: 'age',
      label: 'Age',
      presets: ['25-34', '35-44', '45-54', '55+']
    },
    {
      id: 'location',
      label: 'Location',
      presets: ['Makati', 'Makati CBD', 'BGC', 'Ortigas']
    },
    {
      id: 'role',
      label: 'Role',
      presets: ['Founders', 'Owners', 'CEOs', 'General Managers', 'Operations Heads']
    },
    {
      id: 'industry',
      label: 'Industry',
      presets: ['Restaurants & cafes', 'Aesthetic clinics & salons', 'Retail shops', 'Travel & tours agencies', 'Construction & logistics']
    },
    {
      id: 'signal',
      label: 'Signal/Need',
      presets: ['No website or FB-only page', 'Manual booking or POS/inventory needs', 'Active ads or high transaction volume']
    },
    {
      id: 'contact',
      label: 'Contact',
      presets: ['Verified phone number or email']
    }
  ];

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function createState() {
    var selections = {};
    var custom = {};
    for (var i = 0; i < SLICES.length; i++) {
      var id = SLICES[i].id;
      selections[id] = [];
      custom[id] = '';
    }
    return {
      activeSliceId: '',
      selections: selections,
      custom: custom
    };
  }

  function ensureState(radialState) {
    var state = radialState && typeof radialState === 'object' ? radialState : createState();
    if (!state.selections || typeof state.selections !== 'object') state.selections = {};
    if (!state.custom || typeof state.custom !== 'object') state.custom = {};
    if (typeof state.activeSliceId !== 'string') state.activeSliceId = '';
    for (var i = 0; i < SLICES.length; i++) {
      var id = SLICES[i].id;
      if (!Array.isArray(state.selections[id])) state.selections[id] = [];
      if (typeof state.custom[id] !== 'string') state.custom[id] = '';
    }
    return state;
  }

  function sliceHasValue(state, sliceId) {
    var presets = state.selections[sliceId] || [];
    var customText = (state.custom[sliceId] || '').trim();
    return presets.length > 0 || customText.length > 0;
  }

  function buildSummary(radialState) {
    var state = ensureState(radialState);
    var filters = {};
    var parts = [];
    var labelTokens = [];

    for (var i = 0; i < SLICES.length; i++) {
      var slice = SLICES[i];
      var presets = (state.selections[slice.id] || []).slice();
      var customText = (state.custom[slice.id] || '').trim();

      filters[slice.id] = {
        presets: presets,
        custom: customText
      };

      var values = presets.slice();
      if (customText) values.push(customText);

      if (values.length > 0) {
        parts.push(slice.label + ': ' + values.join(', '));
        for (var j = 0; j < values.length; j++) {
          labelTokens.push(values[j]);
        }
      }
    }

    var hasAny = parts.length > 0;
    var hasAll = parts.length === SLICES.length;
    var prompt = parts.join('; ');
    var rawLabel = labelTokens.join(' · ');
    var label = rawLabel || 'Custom research';
    if (label.length > 50) {
      label = label.slice(0, 47).trim() + '...';
    }

    return {
      hasAny: hasAny,
      hasAll: hasAll,
      parts: parts,
      filters: filters,
      prompt: prompt,
      label: label
    };
  }

  function polarToCartesian(cx, cy, r, angleRad) {
    return {
      x: cx + r * Math.cos(angleRad),
      y: cy + r * Math.sin(angleRad)
    };
  }

  function describeAnnularSlice(cx, cy, innerR, outerR, startAngle, endAngle) {
    var outerStart = polarToCartesian(cx, cy, outerR, startAngle);
    var outerEnd = polarToCartesian(cx, cy, outerR, endAngle);
    var innerEnd = polarToCartesian(cx, cy, innerR, endAngle);
    var innerStart = polarToCartesian(cx, cy, innerR, startAngle);
    var largeArc = endAngle - startAngle > Math.PI ? 1 : 0;

    return [
      'M', outerStart.x.toFixed(2), outerStart.y.toFixed(2),
      'A', outerR, outerR, 0, largeArc, 1, outerEnd.x.toFixed(2), outerEnd.y.toFixed(2),
      'L', innerEnd.x.toFixed(2), innerEnd.y.toFixed(2),
      'A', innerR, innerR, 0, largeArc, 0, innerStart.x.toFixed(2), innerStart.y.toFixed(2),
      'Z'
    ].join(' ');
  }

  function findSlice(sliceId) {
    for (var i = 0; i < SLICES.length; i++) {
      if (SLICES[i].id === sliceId) return SLICES[i];
    }
    return null;
  }

  function render(container, radialState, opts) {
    if (!container) return;
    var state = ensureState(radialState);
    var options = opts || {};
    var onChange = typeof options.onChange === 'function' ? options.onChange : null;
    var onRun = typeof options.onRun === 'function' ? options.onRun : null;

    var cx = 190;
    var cy = 190;
    var innerR = 56;
    var outerR = 172;
    var labelR = 114;
    var gapRad = 0.024;
    var stepRad = (Math.PI * 2) / SLICES.length;
    var baseAngle = -Math.PI / 2;

    var sliceGroupsHtml = '';
    var completedCount = 0;
    for (var i = 0; i < SLICES.length; i++) {
      var slice = SLICES[i];
      var startAngle = baseAngle + i * stepRad + gapRad / 2;
      var endAngle = baseAngle + (i + 1) * stepRad - gapRad / 2;
      var midAngle = (startAngle + endAngle) / 2;
      var pathD = describeAnnularSlice(cx, cy, innerR, outerR, startAngle, endAngle);
      var textPos = polarToCartesian(cx, cy, labelR, midAngle);

      var isActive = state.activeSliceId === slice.id;
      var hasValue = sliceHasValue(state, slice.id);
      if (hasValue) completedCount += 1;

      var classes = ['lor-slice'];
      if (isActive) classes.push('is-active');
      if (hasValue) classes.push('has-value');

      var offset = isActive ? 6 : 0;
      var dx = (Math.cos(midAngle) * offset).toFixed(2);
      var dy = (Math.sin(midAngle) * offset).toFixed(2);
      var transformAttr = isActive ? ' transform="translate(' + dx + ', ' + dy + ')"' : '';

      var checkIcon = '';
      var labelX = textPos.x;
      if (hasValue) {
        var charOffset = Math.max(26, Math.min(44, slice.label.length * 3.6 + 8));
        checkIcon =
          '<g class="lor-slice-check" transform="translate(' + (textPos.x - charOffset).toFixed(2) + ', ' + (textPos.y - 6).toFixed(2) + ')" aria-hidden="true">' +
          '<circle cx="6" cy="6" r="5.5" fill="none" stroke="currentColor" stroke-width="1.35"/>' +
          '<polyline points="3.6 6.2 5.3 7.9 8.6 4.4" fill="none" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/>' +
          '</g>';
        labelX = textPos.x + 8;
      }

      sliceGroupsHtml +=
        '<g class="' + classes.join(' ') + '"' +
        ' data-slice-id="' + escapeHtml(slice.id) + '"' +
        ' role="button" tabindex="0"' +
        ' aria-pressed="' + (isActive || hasValue ? 'true' : 'false') + '"' +
        ' aria-label="' + escapeHtml(slice.label) + '"' +
        transformAttr + '>' +
        '<path d="' + pathD + '"></path>' +
        checkIcon +
        '<text x="' + labelX.toFixed(2) + '" y="' + textPos.y.toFixed(2) + '" text-anchor="middle" dominant-baseline="central">' +
        escapeHtml(slice.label) +
        '</text>' +
        '</g>';
    }

    var summary = buildSummary(state);
    var canRun = typeof options.canRun === 'boolean' ? options.canRun : summary.hasAll;
    var pct = Math.round((completedCount / SLICES.length) * 100);
    var matchMap = [0, 320, 210, 120, 75, 45, 25];
    var estMatch = matchMap[completedCount] || 0;
    var progressLabel = completedCount === 0
      ? '0 of ' + SLICES.length + ' categories set'
      : completedCount + ' of ' + SLICES.length + ' categories set \u2022 Estimated match: ~' + estMatch + ' leads';

    var activeSlice = state.activeSliceId ? findSlice(state.activeSliceId) : null;
    var drawerHtml = '';
    if (activeSlice) {
      var activePresets = state.selections[activeSlice.id] || [];
      var activeCustom = state.custom[activeSlice.id] || '';
      var activeHasValue = sliceHasValue(state, activeSlice.id);

      var chipsHtml = '';
      for (var p = 0; p < activeSlice.presets.length; p++) {
        var preset = activeSlice.presets[p];
        var isSelected = activePresets.indexOf(preset) !== -1;
        chipsHtml +=
          '<button type="button" class="lor-preset-chip' + (isSelected ? ' is-selected' : '') + '"' +
          ' data-preset="' + escapeHtml(preset) + '"' +
          ' aria-pressed="' + (isSelected ? 'true' : 'false') + '">' +
          escapeHtml(preset) +
          '</button>';
      }

      drawerHtml =
        '<div class="lor-wheel-drawer" data-slice-id="' + escapeHtml(activeSlice.id) + '">' +
        '<div class="lor-drawer-head">' +
        '<span class="lor-drawer-title">' + escapeHtml(activeSlice.label) + '</span>' +
        '<button type="button" class="lor-drawer-clear"' + (activeHasValue ? '' : ' hidden') + '>Clear</button>' +
        '</div>' +
        '<div class="lor-drawer-chips">' + chipsHtml + '</div>' +
        '<input type="text" class="lor-drawer-custom" placeholder="Custom..." value="' + escapeHtml(activeCustom) + '" aria-label="Custom ' + escapeHtml(activeSlice.label) + '" />' +
        '</div>';
    }

    container.innerHTML =
      '<div class="lor-wheel-wrap">' +
      '<div class="lor-wheel-header">' +
      '<h1 class="lor-wheel-title">Start here</h1>' +
      '<p class="lor-wheel-instruction">Tap each category to personalize your lead research.</p>' +
      '</div>' +
      '<div class="lor-wheel-stage">' +
      '<svg class="lor-wheel-svg" viewBox="0 0 380 380" role="group" aria-label="Research filters">' +
      sliceGroupsHtml +
      '</svg>' +
      '<button type="button" class="lor-wheel-center' + (canRun ? '' : ' is-disabled') + '"' +
      (canRun ? '' : ' disabled aria-disabled="true"') + '><span>Research</span><span>Leads</span></button>' +
      '</div>' +
      '<div class="lor-wheel-progress">' +
      '<div class="lor-wheel-progress-track"><div class="lor-wheel-progress-fill" style="width:' + pct + '%"></div></div>' +
      '<p class="lor-wheel-progress-label">' + escapeHtml(progressLabel) + '</p>' +
      '</div>' +
      drawerHtml +
      '</div>';

    var sliceEls = container.querySelectorAll('.lor-slice');
    for (var s = 0; s < sliceEls.length; s++) {
      (function (el) {
        function activateSlice() {
          var id = el.getAttribute('data-slice-id') || '';
          state.activeSliceId = state.activeSliceId === id ? '' : id;
          render(container, state, options);
          if (onChange) onChange(state, buildSummary(state));
        }
        el.addEventListener('click', activateSlice);
        el.addEventListener('keydown', function (ev) {
          if (ev.key === 'Enter' || ev.key === ' ') {
            ev.preventDefault();
            activateSlice();
          }
        });
      })(sliceEls[s]);
    }

    var centerBtn = container.querySelector('.lor-wheel-center');
    if (centerBtn) {
      centerBtn.addEventListener('click', function () {
        var currentSummary = buildSummary(state);
        var allowed = typeof options.canRun === 'boolean' ? options.canRun : currentSummary.hasAll;
        if (!allowed) return;
        if (onRun) onRun(state);
      });
    }

    if (activeSlice) {
      var clearBtn = container.querySelector('.lor-drawer-clear');
      if (clearBtn) {
        clearBtn.addEventListener('click', function () {
          state.selections[activeSlice.id] = [];
          state.custom[activeSlice.id] = '';
          render(container, state, options);
          if (onChange) onChange(state, buildSummary(state));
        });
      }

      var chipEls = container.querySelectorAll('.lor-preset-chip');
      for (var c = 0; c < chipEls.length; c++) {
        (function (chip) {
          chip.addEventListener('click', function () {
            var presetVal = chip.getAttribute('data-preset') || '';
            var list = state.selections[activeSlice.id] || [];
            var idx = list.indexOf(presetVal);
            if (idx === -1) {
              list.push(presetVal);
            } else {
              list.splice(idx, 1);
            }
            state.selections[activeSlice.id] = list;
            render(container, state, options);
            if (onChange) onChange(state, buildSummary(state));
          });
        })(chipEls[c]);
      }

      var customInput = container.querySelector('.lor-drawer-custom');
      if (customInput) {
        customInput.addEventListener('input', function () {
          state.custom[activeSlice.id] = customInput.value;
          var hasVal = sliceHasValue(state, activeSlice.id);
          var activeSliceEl = container.querySelector('.lor-slice[data-slice-id="' + activeSlice.id + '"]');
          if (activeSliceEl) {
            if (hasVal) activeSliceEl.classList.add('has-value');
            else activeSliceEl.classList.remove('has-value');
          }
          if (clearBtn) {
            clearBtn.hidden = !hasVal;
          }
          var nextSummary = buildSummary(state);
          var nextCount = nextSummary.parts.length;
          var nextPct = Math.round((nextCount / SLICES.length) * 100);
          var matchMap = [0, 320, 210, 120, 75, 45, 25];
          var nextMatch = matchMap[nextCount] || 0;
          var progFill = container.querySelector('.lor-wheel-progress-fill');
          if (progFill) progFill.style.width = nextPct + '%';
          var progLabel = container.querySelector('.lor-wheel-progress-label');
          if (progLabel) {
            progLabel.textContent = nextCount === 0
              ? '0 of ' + SLICES.length + ' categories set'
              : nextCount + ' of ' + SLICES.length + ' categories set \u2022 Estimated match: ~' + nextMatch + ' leads';
          }
          var allowed = typeof options.canRun === 'boolean' ? options.canRun : nextSummary.hasAll;
          if (centerBtn) {
            centerBtn.disabled = !allowed;
            if (allowed) {
              centerBtn.classList.remove('is-disabled');
              centerBtn.removeAttribute('aria-disabled');
            } else {
              centerBtn.classList.add('is-disabled');
              centerBtn.setAttribute('aria-disabled', 'true');
            }
          }
          if (onChange) onChange(state, nextSummary);
        });
      }
    }
  }

  global.LorraineRadial = {
    SLICES: SLICES,
    createState: createState,
    buildSummary: buildSummary,
    render: render
  };
})(window);

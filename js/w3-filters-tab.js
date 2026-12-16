(function (global) {
  'use strict';

  var STORAGE_PREFIX = 'lor_filter_groups_';
  var MAX_GROUPS = 25;

  function esc(val) {
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function storageKey(userEmail) {
    return STORAGE_PREFIX + String(userEmail || 'guest').trim().toLowerCase();
  }

  function loadGroups(userEmail) {
    try {
      var raw = global.localStorage.getItem(storageKey(userEmail));
      if (!raw) return [];
      var parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) {
      return [];
    }
  }

  function saveGroups(userEmail, groups) {
    var list = Array.isArray(groups) ? groups.slice(0, MAX_GROUPS) : [];
    try {
      global.localStorage.setItem(storageKey(userEmail), JSON.stringify(list));
    } catch (e) {}
    return list;
  }

  function addGroup(userEmail, group) {
    if (!group) return loadGroups(userEmail);
    var current = loadGroups(userEmail).filter(function (g) {
      return g && String(g.id) !== String(group.id);
    });
    return saveGroups(userEmail, [group].concat(current));
  }

  function removeGroup(userEmail, groupId) {
    var current = loadGroups(userEmail).filter(function (g) {
      return g && String(g.id) !== String(groupId);
    });
    return saveGroups(userEmail, current);
  }

  var SLICE_LABELS = {
    age: 'Age',
    location: 'Location',
    role: 'Role',
    industry: 'Industry',
    signal: 'Signal',
    contact: 'Contact',
  };

  function extractProfilingItems(group) {
    if (!group) return [];
    if (group.filters && typeof group.filters === 'object' && !Array.isArray(group.filters)) {
      var items = [];
      Object.keys(group.filters).forEach(function (k) {
        var v = group.filters[k];
        if (!v) return;
        var valText = '';
        if (typeof v === 'object') {
          var vals = Array.isArray(v.presets) ? v.presets.slice() : [];
          if (v.custom && String(v.custom).trim()) vals.push(String(v.custom).trim());
          valText = vals.join(', ');
        } else {
          valText = String(v);
        }
        if (valText) {
          items.push({ label: SLICE_LABELS[k] || k, value: valText });
        }
      });
      if (items.length) return items;
    }
    var rawTags = [];
    if (Array.isArray(group.tags) && group.tags.length) rawTags = group.tags;
    else if (Array.isArray(group.slices) && group.slices.length) rawTags = group.slices;
    else if (Array.isArray(group.filters)) rawTags = group.filters;
    else if (group.summary) rawTags = [String(group.summary)];
    return rawTags.filter(Boolean).map(function (t) {
      return { label: '', value: String(t) };
    });
  }

  function formatBatchTime(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }

  function categoryBadgeHtml(lead) {
    var cat = String((lead && lead.leadCategory) || 'New');
    var lower = cat.toLowerCase();
    var cls = lower === 'hot' ? 'is-hot' : lower === 'ice' ? 'is-ice' : lower === 'warm' ? 'is-warm' : '';
    return '<span class="lor-chip ' + cls + '">' + esc(cat) + '</span>';
  }

  function renderLeadRow(lead, canRun, batchBusy) {
    var id = String((lead && lead.id) || '');
    var title = (lead && (lead.business || lead.name)) || 'Prospect';
    var meta = [lead && lead.phone, lead && lead.email, lead && lead.location].filter(Boolean).join(' · ');
    var disabledAttr = batchBusy ? ' disabled' : '';

    return (
      '<div class="lor-lead-row" data-lead-id="' + esc(id) + '">' +
        '<div class="lor-lead-top">' +
          '<div style="min-width:0">' +
            '<div class="lor-lead-name">' + esc(title) + '</div>' +
            '<div class="lor-lead-sub">' + esc(meta || 'No contact details') + '</div>' +
          '</div>' +
          '<div class="lor-action-bar">' +
            categoryBadgeHtml(lead) +
            (canRun
              ? '<button type="button" class="lor-btn lor-btn-sm" data-flt-act="call" data-lead-id="' + esc(id) + '"' + disabledAttr + '>Auto Call</button>' +
                '<button type="button" class="lor-btn lor-btn-sm" data-flt-act="sms" data-lead-id="' + esc(id) + '"' + disabledAttr + '>Auto SMS</button>' +
                '<button type="button" class="lor-btn lor-btn-sm" data-flt-act="email" data-lead-id="' + esc(id) + '"' + disabledAttr + '>Auto Email</button>'
              : '') +
          '</div>' +
        '</div>' +
      '</div>'
    );
  }

  function renderGroupRow(group, focusedGroupId, canRun, batchBusy) {
    var gid = String(group.id || '');
    var isFocused = focusedGroupId != null && String(focusedGroupId) === gid;
    var leads = Array.isArray(group.leads) ? group.leads : [];
    var leadCount = typeof group.count === 'number' ? group.count : leads.length;
    var countText = leadCount + (leadCount === 1 ? ' lead' : ' leads');
    var timeText = formatBatchTime(group.createdAt);
    var subText = [countText, timeText].filter(Boolean).join(' · ');
    var profileItems = extractProfilingItems(group);
    var disabledAttr = batchBusy || !leads.length ? ' disabled' : '';

    var tagsHtml = profileItems.length
      ? '<div class="lor-chips">' +
          profileItems.map(function (item) {
            var text = item.label ? item.label + ': ' + item.value : item.value;
            return '<span class="lor-chip">' + esc(text) + '</span>';
          }).join('') +
        '</div>'
      : '';

    var focusBtnClass = isFocused ? 'lor-btn lor-btn-sm lor-btn-primary' : 'lor-btn lor-btn-sm';
    var focusBtnLabel = isFocused ? 'Hide Leads' : 'View Leads';

    var batchActionsHtml = canRun
      ? '<div class="lor-batch-actions">' +
          '<button type="button" class="lor-btn lor-btn-sm" data-flt-batch-act="call" data-group-id="' + esc(gid) + '"' + disabledAttr + '>Auto Call</button>' +
          '<button type="button" class="lor-btn lor-btn-sm" data-flt-batch-act="sms" data-group-id="' + esc(gid) + '"' + disabledAttr + '>Auto Msg</button>' +
          '<button type="button" class="lor-btn lor-btn-sm" data-flt-batch-act="email" data-group-id="' + esc(gid) + '"' + disabledAttr + '>Auto Email</button>' +
        '</div>'
      : '';

    var expandedHtml = '';
    if (isFocused) {
      expandedHtml = leads.length
        ? '<div class="lor-list lor-batch-leads">' +
            leads.map(function (lead) {
              return renderLeadRow(lead, canRun, batchBusy);
            }).join('') +
          '</div>'
        : '<div class="lor-lead-detail"><div class="lor-muted">No leads in this batch.</div></div>';
    }

    return (
      '<div class="lor-batch-card" data-group-id="' + esc(gid) + '">' +
        '<div class="lor-lead-top">' +
          '<div style="min-width:0">' +
            '<div class="lor-lead-name">' + esc(group.label || 'Batch') + '</div>' +
            '<div class="lor-lead-sub">' + esc(subText) + '</div>' +
          '</div>' +
          '<div class="lor-action-bar">' +
            '<button type="button" class="' + focusBtnClass + '" data-flt-focus="' + esc(gid) + '">' + focusBtnLabel + '</button>' +
            '<button type="button" class="lor-btn lor-btn-sm" data-flt-leave="' + esc(gid) + '">Remove</button>' +
          '</div>' +
        '</div>' +
        tagsHtml +
        batchActionsHtml +
        expandedHtml +
      '</div>'
    );
  }

  function render(container, opts) {
    if (!container) return;
    var options = opts || {};
    var groups = Array.isArray(options.groups) ? options.groups : [];
    var focusedGroupId = options.focusedGroupId;
    var batchBusy = Boolean(options.batchBusy);
    var canRun = typeof options.onRunAction === 'function';

    var listHtml = groups.length
      ? '<div class="lor-batch-grid">' +
          groups.map(function (g) {
            return renderGroupRow(g, focusedGroupId, canRun, batchBusy);
          }).join('') +
        '</div>'
      : '<div class="lor-list"><div class="lor-lead-row"><div class="lor-muted">No saved batches yet. Pick profiling slices on Home and tap Run.</div></div></div>';

    container.innerHTML =
      '<div class="lor-canvas">' +
        '<div class="lor-row-between">' +
          '<h1 class="lor-title">Batches (' + groups.length + ')</h1>' +
        '</div>' +
        listHtml +
      '</div>';

    container.querySelectorAll('[data-flt-focus]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (typeof options.onFocus === 'function') {
          options.onFocus(btn.getAttribute('data-flt-focus'));
        }
      });
    });

    container.querySelectorAll('[data-flt-leave]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        if (typeof options.onLeave === 'function') {
          options.onLeave(btn.getAttribute('data-flt-leave'));
        }
      });
    });

    if (canRun) {
      container.querySelectorAll('[data-flt-batch-act]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var channel = btn.getAttribute('data-flt-batch-act');
          var gid = btn.getAttribute('data-group-id');
          var group = groups.find(function (g) { return String(g.id) === String(gid); });
          var leadIds = group && Array.isArray(group.leads)
            ? group.leads.map(function (l) { return l && l.id; }).filter(Boolean)
            : [];
          if (channel && leadIds.length) {
            options.onRunAction(channel, leadIds, gid);
          }
        });
      });

      container.querySelectorAll('[data-flt-act]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          var channel = btn.getAttribute('data-flt-act');
          var leadId = btn.getAttribute('data-lead-id');
          if (channel && leadId) {
            options.onRunAction(channel, [leadId]);
          }
        });
      });
    }
  }

  global.LorraineFiltersTab = {
    loadGroups: loadGroups,
    saveGroups: saveGroups,
    addGroup: addGroup,
    removeGroup: removeGroup,
    extractProfilingItems: extractProfilingItems,
    formatBatchTime: formatBatchTime,
    render: render,
  };
})(window);

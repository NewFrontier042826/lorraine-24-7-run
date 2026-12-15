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

  function extractTags(group) {
    if (!group) return [];
    if (Array.isArray(group.tags) && group.tags.length) return group.tags;
    if (Array.isArray(group.slices) && group.slices.length) return group.slices;
    if (Array.isArray(group.filters)) return group.filters;
    if (group.filters && typeof group.filters === 'object') {
      return Object.keys(group.filters)
        .map(function (k) {
          var v = group.filters[k];
          if (!v) return '';
          if (typeof v === 'object') {
            var vals = Array.isArray(v.presets) ? v.presets.slice() : [];
            if (v.custom && String(v.custom).trim()) vals.push(String(v.custom).trim());
            return vals.join(', ');
          }
          return String(v);
        })
        .filter(Boolean);
    }
    return group.summary ? [String(group.summary)] : [];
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
    var tags = extractTags(group);

    var tagsHtml = tags.length
      ? '<div class="lor-chips">' +
          tags.map(function (t) {
            return '<span class="lor-chip">' + esc(t) + '</span>';
          }).join('') +
        '</div>'
      : '';

    var focusBtnClass = isFocused ? 'lor-btn lor-btn-sm lor-btn-primary' : 'lor-btn lor-btn-sm';
    var focusBtnLabel = isFocused ? 'Unfocus' : 'Focus';

    var expandedHtml = '';
    if (isFocused) {
      expandedHtml = leads.length
        ? '<div class="lor-list">' +
            leads.map(function (lead) {
              return renderLeadRow(lead, canRun, batchBusy);
            }).join('') +
          '</div>'
        : '<div class="lor-lead-detail"><div class="lor-muted">No leads in this group.</div></div>';
    }

    return (
      '<div class="lor-lead-row" data-group-id="' + esc(gid) + '">' +
        '<div class="lor-lead-top">' +
          '<div style="min-width:0">' +
            '<div class="lor-lead-name">' + esc(group.label || 'Filter Group') + '</div>' +
            '<div class="lor-lead-sub">' + esc(countText) + '</div>' +
          '</div>' +
          '<div class="lor-action-bar">' +
            '<button type="button" class="' + focusBtnClass + '" data-flt-focus="' + esc(gid) + '">' + focusBtnLabel + '</button>' +
            '<button type="button" class="lor-btn lor-btn-sm" data-flt-leave="' + esc(gid) + '">Leave</button>' +
          '</div>' +
        '</div>' +
        tagsHtml +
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
      ? groups.map(function (g) {
          return renderGroupRow(g, focusedGroupId, canRun, batchBusy);
        }).join('')
      : '<div class="lor-lead-row"><div class="lor-muted">No saved filter groups yet. Pick slices on Home and tap Run.</div></div>';

    container.innerHTML =
      '<div class="lor-canvas">' +
        '<div class="lor-row-between">' +
          '<h1 class="lor-title">Filters (' + groups.length + ')</h1>' +
        '</div>' +
        '<div class="lor-list">' + listHtml + '</div>' +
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
    render: render,
  };
})(window);

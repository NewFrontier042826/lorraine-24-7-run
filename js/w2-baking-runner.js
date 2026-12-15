(function (global) {
  'use strict';

  function renderLoader(container) {
    if (!container) return;
    container.innerHTML =
      '<div class="lor-baking-wrap">' +
        '<div class="lor-pulse-line"></div>' +
        '<p class="lor-baking-text">Baking..... please wait</p>' +
      '</div>';
  }

  async function runFilterPipeline(radialSummary, extraPromptText) {
    var radialPrompt = radialSummary && radialSummary.prompt ? String(radialSummary.prompt).trim() : '';
    var extraPrompt = extraPromptText ? String(extraPromptText).trim() : '';
    var parts = [];
    if (radialPrompt) parts.push(radialPrompt);
    if (extraPrompt) parts.push(extraPrompt);

    var finalPrompt = parts.join(' ').trim();
    if (!finalPrompt) {
      throw new Error('Select at least one slice or enter a target.');
    }

    if (!global.LorraineW1 || typeof global.LorraineW1.runResearchAndPrep !== 'function') {
      throw new Error('Research worker unavailable.');
    }

    var res = await global.LorraineW1.runResearchAndPrep(finalPrompt, { count: 6 });

    var group = {
      id: 'grp_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
      label: (radialSummary && radialSummary.label) || finalPrompt.slice(0, 48),
      filters: (radialSummary && radialSummary.filters) || {},
      prompt: finalPrompt,
      createdAt: new Date().toISOString(),
      leads: (res && res.leads) || [],
    };

    return {
      group: group,
      user: (res && res.user) || null,
    };
  }

  global.LorraineBaker = {
    renderLoader: renderLoader,
    runFilterPipeline: runFilterPipeline,
  };
})(window);

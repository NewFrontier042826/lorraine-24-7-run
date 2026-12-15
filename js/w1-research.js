(function (global) {
  'use strict';

  // Worker 1 ($W1): Auto Research from chat input -> generate Leads Data & Scripts concurrently -> append to $THE_LEADS
  async function runResearchAndPrep(prompt, opts) {
    var options = opts || {};
    var resp = await fetch('/api/lorraine/pipeline', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'research-and-prep',
        prompt: prompt,
        count: options.count || 8,
        cloneId: options.cloneId || '',
      }),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || 'Research failed');
    }
    return {
      prompt: data.prompt || prompt,
      cloneId: data.cloneId || '',
      count: Number(data.count) || (Array.isArray(data.leads) ? data.leads.length : 0),
      leads: Array.isArray(data.leads) ? data.leads : [],
      user: data.user || null,
    };
  }

  global.LorraineW1 = {
    runResearchAndPrep: runResearchAndPrep,
  };
})(window);

(function (global) {
  'use strict';

  // Worker 4 ($W4): Post-transcription parallel pipeline (Auto Categorize + Auto Follow-up + Auto Appointment)
  // Fires asynchronously while $W2 dials the next lead.
  function runPostCallAsync(opts) {
    var options = opts || {};
    var lead = options.lead || {};
    if (!lead.id) return Promise.resolve(null);

    return fetch('/api/lorraine/pipeline', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'post-call-pipeline',
        leadId: lead.id,
        transcript: options.transcript || '',
        callDurationSec: Number(options.callDurationSec) || 0,
        cloneId: options.cloneId || '',
      }),
    })
      .then(function (resp) {
        return resp.json().catch(function () { return {}; }).then(function (data) {
          if (!resp.ok || !data || data.ok === false) {
            throw new Error((data && data.error) || 'Post-call routing failed');
          }
          if (typeof options.onDone === 'function') {
            options.onDone(data);
          }
          return data;
        });
      })
      .catch(function (err) {
        if (typeof options.onError === 'function') {
          options.onError(err);
        }
        return null;
      });
  }

  async function updateLeadBucket(leadId, bucket, leadCategory) {
    var resp = await fetch('/api/lorraine/pipeline', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'update-lead-bucket',
        leadId: leadId,
        bucket: bucket,
        leadCategory: leadCategory || '',
      }),
    });
    var data = await resp.json().catch(function () { return {}; });
    if (!resp.ok || !data || data.ok === false) {
      throw new Error((data && data.error) || 'Unable to move lead');
    }
    return data;
  }

  global.LorraineW4 = {
    runPostCallAsync: runPostCallAsync,
    updateLeadBucket: updateLeadBucket,
  };
})(window);

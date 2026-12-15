(function (global) {
  'use strict';

  // Worker 3 ($W3): Live Auto Transcription during active call
  var recognition = null;
  var active = false;
  var finalLines = [];
  var interimText = '';
  var updateCb = null;

  function isSupported() {
    return Boolean(global.SpeechRecognition || global.webkitSpeechRecognition);
  }

  function getTranscript() {
    var base = finalLines.join('\n').trim();
    if (interimText) {
      return base ? base + '\n' + interimText : interimText;
    }
    return base;
  }

  function emit() {
    if (typeof updateCb === 'function') {
      updateCb(getTranscript(), active);
    }
  }

  function start(onUpdate) {
    stopAndFlush();
    finalLines = [];
    interimText = '';
    updateCb = typeof onUpdate === 'function' ? onUpdate : null;
    active = true;

    var SpeechRec = global.SpeechRecognition || global.webkitSpeechRecognition;
    if (!SpeechRec) {
      emit();
      return false;
    }

    try {
      recognition = new SpeechRec();
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.lang = 'en-PH';

      recognition.onresult = function (event) {
        var nextInterim = '';
        for (var i = event.resultIndex; i < event.results.length; i += 1) {
          var res = event.results[i];
          var txt = res && res[0] && res[0].transcript ? String(res[0].transcript).trim() : '';
          if (!txt) continue;
          if (res.isFinal) {
            finalLines.push(txt);
          } else {
            nextInterim += (nextInterim ? ' ' : '') + txt;
          }
        }
        interimText = nextInterim;
        emit();
      };

      recognition.onerror = function () {
        // Keep manual live input available even if mic permission is denied
      };

      recognition.onend = function () {
        if (active && recognition) {
          try {
            recognition.start();
          } catch (_e) {
            active = false;
            emit();
          }
        }
      };

      recognition.start();
      emit();
      return true;
    } catch (_err) {
      active = false;
      emit();
      return false;
    }
  }

  function appendManualLine(text) {
    var clean = String(text || '').trim();
    if (!clean) return;
    finalLines.push(clean);
    emit();
  }

  function stopAndFlush() {
    active = false;
    if (recognition) {
      try {
        recognition.onend = null;
        recognition.stop();
      } catch (_e) {
        // Ignore stop errors
      }
      recognition = null;
    }
    var out = getTranscript();
    finalLines = [];
    interimText = '';
    updateCb = null;
    return out;
  }

  global.LorraineW3 = {
    isSupported: isSupported,
    isListening: function () { return active; },
    start: start,
    appendManualLine: appendManualLine,
    getTranscript: getTranscript,
    stopAndFlush: stopAndFlush,
  };
})(window);

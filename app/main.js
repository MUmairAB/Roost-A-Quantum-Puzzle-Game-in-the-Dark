// The page host supplies the backend: Qollab online, or run_app.py on your computer.
import * as probeLab from 'roost_lab';
import { mountRoost } from './src/ui.js';
import { mountProbeLab } from './src/probe_lab.js';
import { freshSeed } from './src/random.js';
import { seedFromLocationHash } from './src/view_model.js';

try {
  let replaySeed = null;
  try { replaySeed = seedFromLocationHash(window.location.hash); } catch { /* Use cave-code entry in an opaque frame. */ }
  mountRoost({
    doc: document,
    win: window,
    initialSeed: replaySeed ?? freshSeed(),
    newSeed: () => freshSeed(),
    offerDownload: typeof sendFile === 'function'
      ? (name, type, content) => sendFile(name, type, content)
      : null,
  });
  const unpack = value => {
    if (value && typeof value.toJs === 'function') {
      try { return value.toJs(); } finally { value.destroy?.(); }
    }
    return value;
  };
  mountProbeLab({
    doc: document,
    bridge: typeof backend === 'undefined' ? null : {
      submit: async (depth, shots) => unpack(await probeLab.submit_json.callPromising(backend, depth, shots)),
      collect: async () => unpack(await probeLab.collect_json.callPromising()),
    },
    offerDownload: async (name, type, content) => {
      if (typeof sendFile === 'function') return sendFile(name, type, content);
      const blob = new Blob([content], { type });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    },
  });
} catch (error) {
  const notice = document.getElementById('startup-error');
  if (notice) {
    notice.hidden = false;
    notice.textContent = `Roost could not start: ${error.message}. Check that all project files were unpacked together, then run again.`;
  }
  console.error(error);
}

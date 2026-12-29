import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mountProbeLab } from '../../app/src/probe_lab.js';
import { mountRoost } from '../../app/src/ui.js';
import { freshSeed } from '../../app/src/random.js';
import { seedFromLocationHash } from '../../app/src/view_model.js';
import { createPage } from './dom_stub.js';

const tick = () => new Promise(resolve => setImmediate(resolve));
function page() {
  const ids = ['probe-lab', 'lab-run', 'lab-collect', 'lab-download', 'lab-depth', 'lab-shots', 'lab-status', 'lab-results', 'lab-summary', 'lab-output', 'lab-execution'];
  function element() {
    return { listeners: {}, children: [], disabled: false, hidden: false, textContent: '', value: '',
      addEventListener(name, callback) { this.listeners[name] = callback; },
      append(value) { this.children.push(value); }, replaceChildren() { this.children = []; },
      click() { if (!this.disabled) this.listeners.click?.(); },
    };
  }
  const elements = Object.fromEntries(ids.map(id => [id, element()]));
  elements['lab-depth'].value = '4'; elements['lab-shots'].value = '512';
  return { elements, doc: { getElementById: id => elements[id], createElement: element } };
}
function record(status = 'complete') {
  return { schema: 'roost-probe-lab', status, depth: 4, requested_shots: 512, job_id: 'one-job', execution_label: 'sampled ideal', logical_circuit: {qubits: 8},
    analysis: status === 'complete' ? {returned_total: 512, mapping: {agreement_fraction: 1}, rows: [{label: 'Bat: photo', fraction: 0.5, ideal: 0.53, incoherent: 0.53, wilson_95: [0.45, 0.55]}]} : null };
}

test('mount never submits; local preview is explicit and disabled', () => {
  const p = page(); let calls = 0;
  mountProbeLab({doc: p.doc, bridge: {submit() { calls++; }}, offerDownload() {}});
  assert.equal(calls, 0);
  assert.match(p.elements['lab-status'].textContent, /No backend job/);
  const local = page(); mountProbeLab({doc: local.doc, bridge: null, offerDownload() {}});
  assert.equal(local.elements['lab-run'].disabled, true);
  assert.match(local.elements['lab-status'].textContent, /does not submit jobs/);
});

test('rapid clicks cause one attempt; results and download keep the requested experiment', async () => {
  const p = page(); let calls = 0; let resolve; const downloads = [];
  const pending = new Promise(done => {resolve = done;});
  mountProbeLab({doc: p.doc, bridge: {submit(depth, shots) {calls++; assert.equal(depth,4); assert.equal(shots,512); return pending;}}, offerDownload(...args) {downloads.push(args);}});
  p.elements['lab-run'].click(); p.elements['lab-run'].click();
  assert.equal(calls, 1); assert.equal(p.elements['lab-depth'].disabled, true);
  resolve(JSON.stringify(record())); await tick();
  assert.equal(p.elements['lab-results'].children.length, 1);
  assert.equal(p.elements['lab-run'].disabled, true);
  p.elements['lab-download'].click(); await tick();
  assert.equal(JSON.parse(downloads[0][2]).job_id, 'one-job');
});

test('failed transport can collect the original Python job without a new submission', async () => {
  const p = page(); let submits = 0; let collections = 0;
  mountProbeLab({doc: p.doc, bridge: {async submit() {submits++; throw new Error('bridge interrupted');}, async collect() {collections++; return record();}}, offerDownload() {}});
  p.elements['lab-run'].click(); await tick();
  assert.equal(p.elements['lab-run'].disabled, true);
  assert.equal(p.elements['lab-collect'].disabled, false);
  p.elements['lab-collect'].click(); await tick();
  assert.equal(submits, 1); assert.equal(collections, 1);
  assert.equal(p.elements['lab-results'].children.length, 1);
});

test('pending and refused results do not display completed comparisons', async () => {
  const p = page(); let current = record('pending');
  mountProbeLab({doc: p.doc, bridge: {submit: async () => current, collect: async () => record('refused')}, offerDownload() {}});
  p.elements['lab-run'].click(); await tick();
  assert.equal(p.elements['lab-results'].children.length, 0);
  assert.equal(p.elements['lab-collect'].disabled, false);
  p.elements['lab-collect'].click(); await tick();
  assert.equal(p.elements['lab-results'].children.length, 0);
  assert.equal(p.elements['lab-download'].disabled, false);
});

test('mismatched experiment records are refused, and lab keyboard stays separate', async () => {
  const p = page(); const wrong = record(); wrong.depth = 8;
  mountProbeLab({doc: p.doc, bridge: {submit: async () => wrong}, offerDownload() {}});
  let stopped = false; p.elements['probe-lab'].listeners.keydown({stopPropagation() {stopped = true;}});
  assert.equal(stopped, true);
  p.elements['lab-run'].click(); await tick();
  assert.match(p.elements['lab-status'].textContent, /does not match/);
  assert.equal(p.elements['lab-results'].children.length, 0);
});

test('HTML references are unique and every lab element exists', () => {
  const html = readFileSync(new URL('../../app/index.html', import.meta.url), 'utf8');
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(ids.length, new Set(ids).size);
  for (const id of Object.keys(page().elements)) assert.ok(ids.includes(id), id);
  assert.match(html, /id="lab-status"[^>]+aria-live="polite"/);
  const entry = readFileSync(new URL('../../app/main.js', import.meta.url), 'utf8');
  assert.match(entry, /submit_json\.callPromising\(backend, depth, shots\)/);
});

test('actual entry logic starts the game, submits only after a lab click, and preserves the cave', async () => {
  const p = createPage({reduced: true, blockedHistory: true});
  p.win.location.hash = '#cave=0135288f';
  let calls = 0; let mounted;
  const namespace = {submit_json: {async callPromising(backend, depth, shots) {calls++; assert.equal(depth, 4); assert.equal(shots, 512); return JSON.stringify(record());}}, collect_json: {async callPromising() {return JSON.stringify(record());}}};
  const entry = readFileSync(new URL('../../app/main.js', import.meta.url), 'utf8').replace(/^import .*;\n/gm, '');
  const execute = Object.getPrototypeOf(async function() {}).constructor('document', 'window', 'sendFile', 'backend', 'probeLab', 'mountRoost', 'mountProbeLab', 'freshSeed', 'seedFromLocationHash', entry);
  await execute(p.doc, p.win, () => {}, {}, namespace, settings => {mounted = mountRoost(settings); return mounted;}, mountProbeLab, freshSeed, seedFromLocationHash);
  assert.equal(calls, 0);
  assert.equal(p.doc.getElementById('startup-error').hidden, true);
  p.doc.getElementById('welcome-skip').click();
  const before = JSON.stringify(mounted.session.normal.round);
  p.doc.getElementById('lab-depth').value = '4'; p.doc.getElementById('lab-shots').value = '512';
  p.doc.getElementById('lab-run').click(); await tick();
  assert.equal(calls, 1);
  assert.equal(p.doc.getElementById('lab-results').children.length, 1);
  assert.equal(JSON.stringify(mounted.session.normal.round), before);
  mounted.destroy();
});

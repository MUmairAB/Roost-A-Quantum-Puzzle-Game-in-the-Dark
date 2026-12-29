import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { sampleRoundLogText } from '../../tools/export_sample_round.js';

const root = fileURLToPath(new URL('../../app/', import.meta.url));
const text = name => readFileSync(resolve(root, name), 'utf8');

test('the page holds only body content and its scripts import only local files', () => {
  const html = text('index.html');
  assert.doesNotMatch(html, /<(?:html|head|body|script|link)\b/i);
  const modules = ['main.js', ...readdirSync(resolve(root, 'src')).filter(name => name.endsWith('.js')).map(name => `src/${name}`)];
  for (const name of modules) {
    const content = text(name);
    const checked = spawnSync(process.execPath, ['--check', resolve(root, name)], { encoding: 'utf8' });
    assert.equal(checked.status, 0, checked.stderr);
    for (const [, imported] of content.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)) {
      if (imported === 'roost_lab') continue; // The Python module, supplied by the page host.
      assert.ok(imported.startsWith('./'), `${name}: only local module imports`);
      assert.ok(existsSync(resolve(root, dirname(name), imported)), `${name}: ${imported} missing`);
    }
    assert.doesNotMatch(content, /\b(?:localStorage|sessionStorage|indexedDB|fetch|XMLHttpRequest|WebSocket|sendBeacon)\b|\bbackend\.run\s*\(|Math\.random\s*\(/);
  }
  assert.ok(existsSync(resolve(root, 'main.css')));
  assert.doesNotMatch(text('main.css'), /@import|url\(/);
});

test('element IDs are unique and every label and accessibility reference resolves', () => {
  const html = text('index.html');
  const ids = [...html.matchAll(/\sid="([^"]+)"/g)].map(match => match[1]);
  const unique = new Set(ids);
  assert.equal(ids.length, unique.size);
  for (const [, reference] of html.matchAll(/(?:aria-labelledby|aria-describedby|aria-controls|\bfor)="([^"]+)"/g)) {
    for (const id of reference.split(' ')) assert.ok(unique.has(id), `Unresolved reference: ${id}`);
  }
  for (const [, id] of text('src/ui.js').matchAll(/byId\('([^']+)'\)/g)) assert.ok(unique.has(id), `Missing element: ${id}`);
  assert.match(html, /id="outcome"[^>]+aria-live="polite"/);
  assert.match(html, /Skip tutorial — play/);
  assert.match(html, /If a bat is here/);
  assert.match(text('main.css'), /prefers-reduced-motion/);
  assert.match(text('main.css'), /minmax\(44px/);
  assert.doesNotMatch(text('main.css'), /(?:^|[;{])\s*height:\s*100vh/m);
});

test('the sample round log is reproduced byte for byte', () => {
  const savedLog = readFileSync(new URL('../fixtures/sample_round_log.json', import.meta.url), 'utf8');
  assert.equal(sampleRoundLogText(), savedLog);
});

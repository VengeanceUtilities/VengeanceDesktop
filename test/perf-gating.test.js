'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const SOURCE = fs.readFileSync(path.join(__dirname, '..', 'src', 'renderer', 'modules', 'perf.js'), 'utf8');

function makeClassList() {
  const set = new Set();
  return {
    set,
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle: (c, on) => { if (on === undefined ? set.has(c) : !on) set.delete(c); else set.add(c); return set.has(c); }
  };
}

function load() {
  const nativeRaf = [];
  const listeners = {};
  const intervals = [];
  const bodyClassList = makeClassList();
  const doc = {
    hidden: true,
    body: { classList: bodyClassList },
    addEventListener: (type, cb) => { (listeners[type] = listeners[type] || []).push(cb); },
    hasFocus: () => true,
    querySelectorAll: () => []
  };
  const win = {
    devicePixelRatio: 1,
    requestAnimationFrame: (cb) => { nativeRaf.push(cb); return nativeRaf.length; },
    cancelAnimationFrame: () => {},
    addEventListener: () => {},
    localStorage: { getItem: () => null, setItem: () => {} }
  };
  const performanceStub = { memory: { usedJSHeapSize: 0 } };
  win.__nativeRaf = nativeRaf;
  const factory = new Function('window', 'document', 'setInterval', 'performance',
    SOURCE + '\n;return window.VengeancePerf;');
  const perf = factory(win, doc, (fn, ms) => { intervals.push({ fn, ms }); return intervals.length; }, performanceStub);
  return { perf, doc, win, nativeRaf, listeners, intervals, bodyClassList };
}

function frame(env, ts) {
  const batch = env.nativeRaf.splice(0, env.nativeRaf.length);
  for (const cb of batch) cb(ts);
  return batch.length;
}

test('haelt rAF an, solange das Fenster versteckt ist', () => {
  const env = load();
  assert.ok(env.perf, 'VengeancePerf muss exponiert sein');
  assert.strictEqual(env.doc.body.classList.contains('app-idle'), true);
  let ran = 0;
  const scheduled = env.nativeRaf.length;
  env.win.requestAnimationFrame(() => { ran++; });
  assert.strictEqual(env.nativeRaf.length, scheduled, 'im versteckten Fenster darf kein Frame geplant werden');
  assert.strictEqual(ran, 0);
  env.perf._setWindowState(true, true);
  assert.strictEqual(env.doc.body.classList.contains('app-idle'), false);
  frame(env, 32);
  assert.strictEqual(ran, 1, 'nach dem Einblenden laeuft der Callback');
});

test('reicht den echten Frame-Zeitstempel durch', () => {
  const env = load();
  env.perf._setWindowState(true, true);
  let ts = -1;
  env.win.requestAnimationFrame((t) => { ts = t; });
  frame(env, 123.5);
  assert.strictEqual(ts, 123.5);
});

test('cancelAnimationFrame verwirft nur den eigenen Frame', () => {
  const env = load();
  env.perf._setWindowState(true, true);
  let a = 0;
  let b = 0;
  const idA = env.win.requestAnimationFrame(() => { a++; });
  env.win.requestAnimationFrame(() => { b++; });
  env.win.cancelAnimationFrame(idA);
  frame(env, 16);
  assert.strictEqual(a, 0);
  assert.strictEqual(b, 1);
});
test('deckelt ohne Fensterfokus auf ~30 fps', () => {
  const env = load();
  env.perf._setWindowState(true, false);
  assert.strictEqual(env.doc.body.classList.contains('app-unfocused'), true);
  let runs = 0;
  const loop = () => { runs++; env.win.requestAnimationFrame(loop); };
  env.win.requestAnimationFrame(loop);
  // 60-Hz-Compositor simulieren; bei 30-fps-Cap duerfen nur ~30 Durchlaeufe passieren
  for (let i = 0; i <= 60; i++) frame(env, i * 16.667);
  assert.ok(runs >= 29 && runs <= 31, 'erwartet ~30 Frames, tatsaechlich ' + runs);
});

test('schaltet nach 2 Sekunden unter 45 fps auf die niedrige Qualitaetsstufe', () => {
  const env = load();
  env.perf._setWindowState(true, true);
  // 25 fps: nach ~1 s noch volle Qualitaet, nach ~3 s niedrig
  for (let i = 0; i < 25; i++) frame(env, 3000 + i * 40);
  assert.strictEqual(env.doc.body.classList.contains('low-fps'), false);
  for (let i = 25; i < 90; i++) frame(env, 3000 + i * 40);
  assert.strictEqual(env.doc.body.classList.contains('low-fps'), true);
  assert.strictEqual(env.perf.getState().quality, 'low');
  // Erholung: 10 Sekunden bei ~83 fps heben die Stufe wieder an
  const start = 3000 + 90 * 40;
  for (let i = 0; i < 1000; i++) frame(env, start + i * 12);
  assert.strictEqual(env.doc.body.classList.contains('low-fps'), false, 'nach Erholung wieder volle Qualitaet');
});

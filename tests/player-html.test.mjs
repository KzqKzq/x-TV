import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { buildCinemaPlayerHtml } from '../src/services/playerHtml.ts';

function setup() {
  const events = [];
  const elements = new Map();
  function element(id) {
    const handlers = {};
    const classes = new Set();
    return { id, handlers, hidden: false, value: 0, paused: true, volume: 0.9,
      currentTime: 0, duration: 120, muted: false,
      classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c),
        contains: (c) => classes.has(c), toggle: (c, on) => on ? classes.add(c) : classes.delete(c) },
      addEventListener(type, fn) { (handlers[type] ??= []).push(fn); },
      fire(type, event = {}) { for (const fn of handlers[type] ?? []) fn(event); },
      matches: () => false, contains: () => false,
      play() { this.paused = false; this.fire('play'); return Promise.resolve(); },
      pause() { this.paused = true; this.fire('pause'); },
    };
  }
  for (const id of ['v', 'idle', 'hud', 'seek', 'toggle', 'clock', 'audio', 'exit']) elements.set(id, element(id));
  const doc = element('document');
  doc.body = element('body');
  doc.getElementById = (id) => elements.get(id);
  const window = { nsh: { postMessage: (message) => events.push(JSON.parse(message)) } };
  const context = vm.createContext({ window, document: doc, setTimeout: () => 1, clearTimeout() {}, console });
  const scripts = [...buildCinemaPlayerHtml().matchAll(/<script>([\s\S]*?)<\/script>/g)];
  vm.runInContext(scripts[0][1], context);
  return { api: window.__libretv, doc, elements, events, video: elements.get('v') };
}

test('fullscreen, exit and double click reach the native window bridge', () => {
  const { doc, video, events, elements, api } = setup();
  let prevented = 0;
  doc.fire('keydown', { key: 'F11', preventDefault: () => prevented++ });
  doc.fire('keydown', { key: 'Escape', preventDefault: () => prevented++ });
  video.fire('dblclick');
  elements.get('exit').onclick();
  assert.deepEqual(events.map((e) => e.type), ['fullscreen', 'exitFullscreen', 'fullscreen', 'exitFullscreen']);
  assert.equal(prevented, 2);
  api.setFullscreen(true);
  assert.equal(doc.body.classList.contains('fullscreen'), true);
  api.setFullscreen(false);
  assert.equal(doc.body.classList.contains('fullscreen'), false);
});

test('fullscreen controls preserve playback position and synchronize native audio', () => {
  const { api, elements, video, events } = setup();
  api.load('https://example.test/video.mp4', 35, false);
  video.onloadedmetadata();
  assert.equal(video.currentTime, 35);
  api.setFullscreen(true);
  assert.equal(video.currentTime, 35);
  elements.get('toggle').onclick();
  assert.equal(video.paused, true);
  elements.get('seek').value = 60;
  elements.get('seek').oninput();
  assert.equal(video.currentTime, 60);
  elements.get('audio').oninput({ target: { value: '0.4' } });
  video.fire('volumechange');
  assert.deepEqual(events.at(-1), { type: 'audio', muted: false, volume: 0.4 });
  api.setFullscreen(false);
  assert.equal(video.currentTime, 60);
});

test('live fullscreen hides seeking and reports live status', () => {
  const { api, elements } = setup();
  api.load('https://example.test/live.mp4', 0, true);
  api.setFullscreen(true);
  assert.equal(elements.get('seek').hidden, true);
  assert.equal(elements.get('clock').textContent, '直播');
});

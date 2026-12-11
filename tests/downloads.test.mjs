// Run with node --experimental-vm-modules --test tests/downloads.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import { planOfflineHls } from '../src/services/offlineHls.ts';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const response = text => ({ ok: true, arrayBuffer: async () => new TextEncoder().encode(text).buffer });
const task = { id: 'review', title: 'Review', episodeTitle: 'E1', sourceId: 'primary', sourceName: 'primary', vodId: '1', episodeIndex: 0, streamUrl: 'https://primary.test/main.m3u8', status: 'downloading', progress: 0, completedSegments: 0, totalSegments: 0, bytesDownloaded: 0, speedBytesPerSec: 0, createdAt: 1 };
async function setup(native, fetcher) {
  const fixtures = new URL('../.nsh/download-tests/', import.meta.url);
  await fs.mkdir(fixtures, { recursive: true });
  const directory = await fs.mkdtemp(path.join(fileURLToPath(fixtures), 'case-'));
  const context = vm.createContext({ process: { dataDir: directory }, AbortController, URL, fetch: fetcher, setTimeout, clearTimeout });
  const modules = {
    'fs/promises': { ...fs, exists: async p => fs.access(p).then(() => true, () => false) },
    path: { default: path },
    './offlineHls': { planOfflineHls },
    './nativeBridge': { buildPlayableStreamUrl: u => u, stripAdsNative: s => ({ content: s }), nativeDownloadToFile: async () => null, ...native },
  };
  const code = stripTypeScriptTypes(await fs.readFile(new URL('../src/services/downloader.ts', import.meta.url), 'utf8'));
  const module = new vm.SourceTextModule(code, { context });
  await module.link(name => {
    const values = modules[name];
    assert.ok(values, `Unexpected import ${name}`);
    return new vm.SyntheticModule(Object.keys(values), function() {
      for (const [key, value] of Object.entries(values)) this.setExport(key, value);
    }, { context });
  });
  await module.evaluate();
  return { api: module.namespace, directory };
}

test('failover drains old workers even when a fetch ignores abort and responds late', async () => {
  let oldWrites = 0;
  const media = '#EXTM3U\n' + [0, 1, 2, 3].map(i => `#EXTINF:6,\n${i}.ts`).join('\n');
  const { api } = await setup({ nativeHttpGet: async () => media }, async url => {
    if (url.includes('primary.test')) {
      if (url.endsWith('/0.ts')) throw new Error('HTTP 503');
      await sleep(1800);
      oldWrites++;
      return response('PRIMARY');
    }
    return response('BACKUP');
  });
  let state = {}, finalPath;
  await api.runDownloadTask({ ...task, fallbackSources: [{ sourceId: 'backup', sourceName: 'backup', streamUrl: 'https://backup.test/main.m3u8' }] }, {
    stripAds: false, onUpdate(patch) { Object.assign(state, patch); if (patch.localPath) finalPath = patch.localPath; },
  });
  await sleep(50);
  assert.equal(oldWrites, 3);
  assert.equal(state.status, 'completed');
  assert.equal(state.sourceId, 'backup');
  assert.equal(state.progress, 100);
  for (const name of (await fs.readdir(path.dirname(finalPath))).filter(name => name.startsWith('asset-'))) {
    assert.equal(await fs.readFile(path.join(path.dirname(finalPath), name), 'utf8'), 'BACKUP');
  }
});

test('deleting an active native transfer cancels it and leaves no output or staging file', async () => {
  let entered;
  const started = new Promise(resolve => { entered = resolve; });
  let cancelled = false;
  const { api, directory } = await setup({
    nativeHttpGet: async () => '',
    nativeDownloadToFile: async (url, destination, signal) => {
      await fs.writeFile(destination, 'partial');
      entered();
      await new Promise((resolve, reject) => {
        signal.addEventListener('abort', () => { cancelled = true; reject(new Error('cancelled')); }, { once: true });
      });
    },
  }, async () => { throw new Error('Unexpected JS fetch'); });
  const direct = { ...task, streamUrl: 'https://media.test/video.mp4' };
  const running = api.runDownloadTask(direct, { stripAds: false, onUpdate() {} });
  await started;
  await api.removeDownloadedFile(undefined, direct);
  await running;
  assert.equal(cancelled, true);
  assert.deepEqual(await fs.readdir(path.join(directory, 'downloads')), []);
});

test('rapid resume serializes runs, and complete HLS resources are reused', async () => {
  const media = '#EXTM3U\n#EXTINF:6,\na.ts\n#EXTINF:6,\nb.ts\n';
  let requests = 0;
  const { api } = await setup({ nativeHttpGet: async () => media }, async () => { requests++; return response('segment'); });
  let state = {};
  await api.runDownloadTask(task, { stripAds: false, onUpdate(patch) { Object.assign(state, patch); } });
  const firstCount = requests;
  await Promise.all([
    api.runDownloadTask(task, { stripAds: false, onUpdate() {} }),
    api.runDownloadTask(task, { stripAds: false, onUpdate(patch) { Object.assign(state, patch); } }),
  ]);
  assert.equal(requests, firstCount);
  assert.equal(state.status, 'completed');
  assert.equal(state.progress, 100);
});

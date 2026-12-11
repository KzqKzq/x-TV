import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planOfflineHls } from '../src/services/offlineHls.ts';

test('encrypted fMP4 cache retains key rotation, IV, media sequence and local init dependencies', () => {
  const plan = planOfflineHls(`#EXTM3U
#EXT-X-VERSION:7
#EXT-X-MEDIA-SEQUENCE:42
#EXT-X-KEY:METHOD=AES-128,URI="key.bin",IV=0x0000000000000000000000000000002a
#EXT-X-MAP:URI="init.mp4",BYTERANGE="128@0"
#EXTINF:6,
first.m4s
#EXT-X-KEY:METHOD=AES-128,URI="key-2.bin"
#EXTINF:6,
second.m4s
#EXT-X-ENDLIST`, 'https://media.test/show/main.m3u8');
  assert.equal(plan.resources.length, 5);
  assert.equal(plan.segmentCount, 2);
  assert.match(plan.manifest, /#EXT-X-MEDIA-SEQUENCE:42/);
  assert.match(plan.manifest, /URI="asset-00000.bin",IV=0x0000000000000000000000000000002a/);
  assert.match(plan.manifest, /#EXT-X-MAP:URI="asset-00001.mp4",BYTERANGE="128@0"/);
  assert.equal(plan.resources[0].url, 'https://media.test/show/key.bin');
  assert.equal(plan.resources[3].url, 'https://media.test/show/key-2.bin');
});

test('byte-range segments share one complete local resource and keep implicit offsets', () => {
  const plan = planOfflineHls('#EXTM3U\n#EXTINF:6,\n#EXT-X-BYTERANGE:128@16\nmedia.ts\n#EXTINF:6,\n#EXT-X-BYTERANGE:256\nmedia.ts\n', 'https://media.test/main.m3u8');
  assert.equal(plan.resources.length, 1);
  assert.equal(plan.resources[0].segments, 2);
  assert.equal(plan.segmentCount, 2);
  assert.match(plan.manifest, /BYTERANGE:128@16\nasset-00000.ts/);
  assert.match(plan.manifest, /BYTERANGE:256\nasset-00000.ts/);
  assert.match(plan.manifest, /#EXT-X-ENDLIST/);
});

test('unsupported encryption and invalid media are rejected before claiming completion', () => {
  assert.throws(() => planOfflineHls('#EXTM3U\n#EXT-X-KEY:METHOD=SAMPLE-AES,URI="drm"\nsegment.ts', 'https://media.test/a.m3u8'), /加密/);
  assert.throws(() => planOfflineHls('<html>error</html>', 'https://media.test/a.m3u8'), /有效/);
});

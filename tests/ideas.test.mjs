import test from 'node:test';
import assert from 'node:assert/strict';
import { loadIdeas, normalizeIdeas, STORAGE } from '../src/data.js';
import { IDEA_IMAGE_LIMIT, IDEA_IMAGE_MAX_BYTES, compressIdeaImage, normalizeIdeaImages } from '../src/idea-images.js';

const png = 'data:image/png;base64,aGVsbG8=';
const jpeg = 'data:image/jpeg;base64,aGVsbG8=';
const webp = 'data:image/webp;base64,aGVsbG8=';
const image = (id, dataUrl = png) => ({ id, dataUrl, width: 120, height: 80 });

test('normalizeIdeaImages keeps valid data URLs and dimensions', () => {
  assert.deepEqual(normalizeIdeaImages([image('a'), { id: 'b', dataUrl: jpeg }, { id: 'c', dataUrl: webp }]), [
    { id: 'a', dataUrl: png, width: 120, height: 80 },
    { id: 'b', dataUrl: jpeg },
    { id: 'c', dataUrl: webp },
  ]);
});

test('normalizeIdeaImages rejects invalid entries and caps the count', () => {
  const invalid = [
    null, {}, { id: 'x', dataUrl: 'https://example.com/a.png' },
    { id: 'y', dataUrl: 'data:image/gif;base64,aGVsbG8=' },
    { id: 'z', dataUrl: 'data:text/html;base64,aGVsbG8=' },
    { id: 'w', dataUrl: 'data:image/png;base64,not base64!' },
    { dataUrl: png },
  ];
  assert.deepEqual(normalizeIdeaImages(invalid), []);
  assert.deepEqual(normalizeIdeaImages('nope'), []);
  const many = Array.from({ length: IDEA_IMAGE_LIMIT + 3 }, (_, i) => image(`id-${i}`));
  assert.equal(normalizeIdeaImages(many).length, IDEA_IMAGE_LIMIT);
  assert.deepEqual(normalizeIdeaImages([image('dup'), image('dup', jpeg)]), [image('dup')]);
});

test('normalizeIdeas keeps legacy text notes untouched', () => {
  const legacy = [{ id: 'idea', text: 'Keep me', createdAt: '2026-11-01T00:00:00.000Z' }];
  assert.deepEqual(normalizeIdeas(legacy), legacy);
  assert.deepEqual(normalizeIdeas(null), []);
});

test('normalizeIdeas keeps image-only notes and strips invalid images', () => {
  const saved = [
    { id: 'a', text: '', images: [image('one')] },
    { id: 'b', text: 'with picture', images: [image('two'), { id: 'bad', dataUrl: 'javascript:alert(1)' }] },
    { id: 'c', text: '   ', images: [{ id: 'bad', dataUrl: 'data:image/svg+xml;base64,aGVsbG8=' }] },
    { id: 'd', text: 'plain', images: [] },
  ];
  assert.deepEqual(normalizeIdeas(saved), [
    { id: 'a', text: '', images: [image('one')] },
    { id: 'b', text: 'with picture', images: [image('two')] },
    { id: 'd', text: 'plain' },
  ]);
});

test('loadIdeas reads image notes from the existing storage key', () => {
  const previous = globalThis.localStorage;
  const ideas = [{ id: 'a', text: 'shot', images: [image('one', webp)] }];
  globalThis.localStorage = { getItem: key => key === STORAGE.ideas ? JSON.stringify(ideas) : null };
  try { assert.deepEqual(loadIdeas(), ideas); }
  finally { if (previous === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous; }
});

test('compressIdeaImage rejects unsupported types and oversized sources before decoding', async () => {
  await assert.rejects(() => compressIdeaImage({ type: 'image/bmp', size: 10 }), /仅支持/);
  await assert.rejects(() => compressIdeaImage({ type: 'image/gif', size: 10 }), /仅支持/);
  await assert.rejects(() => compressIdeaImage({ type: 'image/png', size: 21 * 1024 * 1024 }), /20MB/);
});

test('compressed image budget stays within the per-image cap', () => {
  assert.ok(IDEA_IMAGE_MAX_BYTES <= 300000);
  assert.ok(IDEA_IMAGE_LIMIT * IDEA_IMAGE_MAX_BYTES < 4500000);
});
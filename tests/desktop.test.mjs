import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { APP_URL, isAppOrigin, isAppPage, resolveAssetPath, restoreWindowState } from '../desktop/policy.mjs';
import { openMonitorLocation } from '../desktop/explorer.mjs';
import { explorerPath } from '../desktop/windows-path.mjs';
import { openClientConversation } from '../desktop/monitor/conversation-link.mjs';
import { safeWebUrl } from '../desktop/web-link.mjs';

test('only the local desktop origin is trusted', () => {
  assert.equal(isAppOrigin(APP_URL), true);
  for (const url of ['http://127.0.0.1:4173/', 'https://app/', 'orbit://app.evil/', 'orbit://user@app/', 'orbit://app:9000/', 'file:///C:/temp/index.html', 'invalid']) assert.equal(isAppOrigin(url), false, url);
});

test('navigation stays on the bundled app page', () => {
  assert.equal(isAppPage('orbit://app/index.html#todo'), true);
  assert.equal(isAppPage('orbit://app/?view=all'), true);
  assert.equal(isAppPage('orbit://app/assets/source.js'), false);
  assert.equal(isAppPage('https://example.com/'), false);
});

test('links in local messages only open explicit HTTP or HTTPS pages', () => {
  assert.equal(safeWebUrl('https://example.com/文档#目录'), 'https://example.com/%E6%96%87%E6%A1%A3#%E7%9B%AE%E5%BD%95');
  assert.equal(safeWebUrl('http://example.com'), 'http://example.com/');
  for (const value of ['file:///C:/data.txt', 'codex://threads/abc', 'https://user:pass@example.com', '//example.com', 'https:example.com', '/local/file', '#tab', 'https://example.com\n/', 'https://example.com\\page', 'data:text/html,x', 'javascript:alert(1)']) {
    assert.equal(safeWebUrl(value), null, value);
  }
});

test('packaged asset resolution accepts app assets and rejects path escapes', () => {
  const root = path.resolve('example-desktop-assets');
  assert.equal(resolveAssetPath(APP_URL, root), path.join(root, 'index.html'));
  assert.equal(resolveAssetPath('orbit://app/assets/index-123.js', root), path.join(root, 'assets', 'index-123.js'));
  for (const url of ['orbit://app/%2e%2e%2fdesktop/main.mjs', 'orbit://app/%5c..%5cmain.mjs', 'orbit://app/%00test.js', 'orbit://app/C:/secret.js', 'orbit://app/%invalid', 'https://example.com/index.html']) assert.throws(() => resolveAssetPath(url, root), undefined, url);
});

test('first launch fits a smaller work area instead of opening off screen', () => {
  assert.deepEqual(restoreWindowState(null, [{ x: 0, y: 0, width: 1280, height: 720 }]), { x: 0, y: 0, width: 1280, height: 720, maximized: false });
});

test('a removed monitor falls back to the primary work area', () => {
  const result = restoreWindowState({ x: 8000, y: 100, width: 1400, height: 900, maximized: true }, [{ x: 0, y: 0, width: 1920, height: 1080 }]);
  assert.equal(result.x, 260);
  assert.equal(result.y, 90);
  assert.equal(result.maximized, true);
});

test('negative-coordinate monitors and saved window bounds are preserved', () => {
  const saved = { x: -1800, y: 100, width: 1200, height: 800, maximized: false };
  const areas = [{ x: 0, y: 0, width: 1920, height: 1080 }, { x: -1920, y: 0, width: 1920, height: 1080 }];
  assert.deepEqual(restoreWindowState(saved, areas), saved);
});

test('malformed or oversized window preferences cannot hide the client', () => {
  const area = [{ x: 0, y: 0, width: 1280, height: 720 }];
  const malformed = restoreWindowState({ x: 0, y: 0, width: 'large', height: 900 }, area);
  assert.equal(malformed.width, 1280);
  const oversized = restoreWindowState({ x: 20, y: 20, width: 9000, height: 9000 }, area);
  assert.deepEqual(oversized, { x: 0, y: 0, width: 1280, height: 720, maximized: false });
});

test('Explorer accepts Windows drive and UNC paths, including ordinary extended path spellings', () => {
  assert.equal(explorerPath(String.raw`\\?\d:\工作 目录\Orbit`), String.raw`D:\工作 目录\Orbit`);
  assert.equal(explorerPath('//?/unc/server/share/中文'), String.raw`\\server\share\中文`);
  for (const value of ['https://example.com/', '/home/agent/project', 'file:///D:/project', 'D:relative', 'D:/project/cmd.exe:stream', '//./pipe/test', '//server/pipe/socket', '//?/GLOBALROOT/Device/HarddiskVolume1', 'D:/project/NUL.txt', 'D:/line\nbreak', null]) assert.equal(explorerPath(value), '', String(value));
});

test('open in app launches only existing supported conversation routes', async () => {
  const nativeId = '00000000-0000-4000-8000-000000000001';
  const environmentId = '00000000-0000-4000-8000-000000000002';
  const threadId = '00000000-0000-4000-8000-000000000003';
  const calls = [];
  const app = { getApplicationNameForProtocol: () => 'Installed app' };
  const shell = { openExternal: async url => calls.push(url) };
  const codex = { agent: 'codex', nativeId };
  const t3Conversation = { environmentId, threadId };
  const t3 = { agent: 'antigravity', nativeId, sourceClient: 't3', t3Conversation };
  const workbuddy = { agent: 'workbuddy', nativeId };
  const claude = { agent: 'claude', nativeId, claudeDesktopId: `local_${threadId}` };
  assert.equal(await openClientConversation(codex, app, shell), 'opened');
  assert.equal(await openClientConversation(t3, app, shell), 'opened');
  assert.equal(await openClientConversation(workbuddy, app, shell, 'workbuddy'), 'opened');
  assert.equal(await openClientConversation(claude, app, shell, 'claude'), 'opened');
  assert.equal(await openClientConversation({ ...codex, t3Conversation }, app, shell, 't3'), 'opened');
  assert.equal(await openClientConversation({ ...claude, claudeDesktopId: undefined, t3Conversation }, app, shell, 't3'), 'opened');
  assert.equal(await openClientConversation(codex, { getApplicationNameForProtocol: () => '' }, shell), 'missing');
  assert.equal(await openClientConversation(codex, app, shell, 'https://example.test'), 'unavailable');

  for (const row of [null, { ...codex, nativeId: 'new' }, { ...codex, nativeId: `${nativeId}?prompt=hello` }, { ...claude, claudeDesktopId: 'last' }, { ...claude, claudeDesktopId: 'local_x&prompt=hello' }, { ...t3, sourceClient: 'antigravity' }, { ...t3, t3Conversation: { environmentId, threadId: 'new' } }, { ...t3, agent: 'kimi' }, { ...t3, agent: 'dsh' }]) {
    assert.equal(await openClientConversation(row, app, shell), 'unavailable');
  }
  const t3Link = `t3code://threads/${environmentId}/${threadId}`;
  assert.deepEqual(calls, [
    `codex://threads/${nativeId}`, t3Link, `workbuddy://chat/${nativeId}`,
    `claude://code/continue?session=local_${threadId}`, t3Link, t3Link,
  ]);
});

test('Explorer opens observed directories and reveals observed files without launching them', { skip: process.platform !== 'win32' }, async t => {
  const temporary = path.resolve(os.tmpdir());
  const directory = await mkdtemp(path.join(temporary, 'orbit-explorer-test-'));
  const file = path.join(directory, '对话记录.jsonl');
  t.after(async () => {
    assert.equal(path.dirname(directory), temporary);
    assert.ok(path.basename(directory).startsWith('orbit-explorer-test-'));
    await rm(directory, { recursive: true, force: true });
  });
  await writeFile(file, '{}\n');
  const nativeDirectory = `\\\\?\\${directory}`;
  const missing = path.join(directory, 'missing.jsonl');
  const snapshot = { sessions: [{ workspace: nativeDirectory, sourcePath: file }, { sourcePath: missing }], sources: [{ roots: [directory, file] }] };
  const calls = [];
  const shell = {
    openPath: async target => { calls.push(['open', target]); return ''; },
    showItemInFolder: target => calls.push(['reveal', target]),
  };

  assert.equal(await openMonitorLocation(snapshot, nativeDirectory, 'directory', shell), 'opened');
  assert.equal(await openMonitorLocation(snapshot, directory, 'directory', shell), 'opened');
  assert.equal(await openMonitorLocation(snapshot, file, 'file', shell), 'opened');
  assert.equal(await openMonitorLocation(snapshot, file, 'directory', shell), 'missing');
  assert.equal(await openMonitorLocation(snapshot, missing, 'file', shell), 'missing');
  assert.equal(await openMonitorLocation(snapshot, temporary, 'directory', shell), 'unavailable');
  assert.deepEqual(calls, [['open', directory], ['open', directory], ['reveal', file]]);
  assert.equal(await openMonitorLocation(snapshot, directory, 'directory', { openPath: async () => 'Explorer failed' }), 'failed');
});

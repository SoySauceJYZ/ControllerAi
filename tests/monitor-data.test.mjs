import test from 'node:test';
import assert from 'node:assert/strict';
import { clientProjectFor, clientProjectsFor, formatMonitorPath, formatTokens, tokenUsageFor, usageText } from '../src/monitor-data.js';
import { normalizeTodos, projects } from '../src/data.js';
import { sampleSessions as monitorSessions } from './fixtures/sample-monitor.mjs';

test('native project identity separates clients and full work directories', () => {
  const records = [
    { agent: 'codex', workspace: '~/Projects/orbit' },
    { agent: 'codex', workspace: '~/Projects/orbit/' },
    { agent: 'claude', workspace: '~/Projects/orbit' },
    { agent: 'codex', workspace: '~/Archive/orbit' },
  ];
  assert.equal(clientProjectsFor(records).length, 3);
  assert.ok(clientProjectsFor(records).every(p => p.name === 'orbit'));
});

test('Windows directory casing and separators do not duplicate a project', () => {
  const records = [
    { agent: 'codex', workspace: 'D:\\Work\\Orbit\\' },
    { agent: 'codex', workspace: 'd:/work/orbit' },
    { agent: 'codex', workspace: String.raw`\\?\D:\Work\Orbit` },
    { agent: 'codex', workspace: '//?/d:/work/orbit/' },
    { agent: 'codex', workspace: String.raw`\??\D:\Work\Orbit` },
  ];
  assert.equal(clientProjectsFor(records).length, 1);
  assert.equal(clientProjectFor(records[0]).directory, String.raw`D:\Work\Orbit`);
  assert.equal(formatMonitorPath(records[2].workspace), String.raw`D:\Work\Orbit`);
  assert.equal(records[2].workspace, String.raw`\\?\D:\Work\Orbit`);
  assert.equal(clientProjectFor({ workspace: 'D:/' }).directory, 'D:\\');
});

test('Windows path display preserves UNC shares and non-Windows addresses while grouping equivalent shares', () => {
  const records = [
    { agent: 'codex', workspace: String.raw`\\?\UNC\Server\Share\Orbit` },
    { agent: 'codex', workspace: String.raw`\\server\share\orbit` },
    { agent: 'codex', workspace: '//?/unc/server/share/orbit/' },
  ];
  assert.equal(clientProjectsFor(records).length, 1);
  assert.equal(clientProjectFor(records[0]).directory, String.raw`\\Server\Share\Orbit`);
  for (const value of ['/home/user/Orbit', '~/Projects/Orbit', '/mnt/d/Work/Orbit', String.raw`\\?\Volume{sample}\Orbit`]) assert.equal(formatMonitorPath(value), value);
  assert.equal(formatMonitorPath(undefined), '');
});

test('client-provided project identity groups multiple conversations', () => {
  const records = [
    { agent: 'claude', clientProjectId: 'native-7', clientProjectName: 'Notes', workspace: '/repo/notes' },
    { agent: 'claude', clientProjectId: 'native-7', clientProjectName: 'Notes', workspace: '/repo/notes/subdir' },
  ];
  assert.equal(clientProjectsFor(records).length, 1);
  assert.equal(clientProjectsFor(records)[0].name, 'Notes');
});

test('unrecognized native directories never use the personal Todo default', () => {
  const unknown = clientProjectFor({ agent: 'codex' });
  assert.equal(unknown.name, '未识别项目');
  assert.equal(unknown.id, 'codex::unknown-project');
  assert.equal(unknown.directory, '');
  assert.notEqual(unknown.id, projects[0].id);
});

test('legacy Todo links are removed while personal records are preserved', () => {
  const old = { id: 'personal-1', title: 'User record', description: 'Keep this note', status: 'doing', priority: 'high', project: 'website', sessionId: 'codex-auth' };
  const registry = [...projects, { id: 'website', name: 'Existing project', color: '#8c9ac4' }];
  assert.deepEqual(normalizeTodos([old], registry), [{ id: old.id, title: old.title, description: old.description, status: old.status, priority: old.priority, project: old.project, deadline: null, tags: [] }]);
  assert.equal(normalizeTodos([{ ...old, project: 'missing' }], projects)[0].project, 'default');
});

test('token totals are additive across clients and execution-state filters', () => {
  const all = tokenUsageFor(monitorSessions);
  const codex = tokenUsageFor(monitorSessions.filter(s => s.agent === 'codex'));
  const claude = tokenUsageFor(monitorSessions.filter(s => s.agent === 'claude'));
  const running = tokenUsageFor(monitorSessions.filter(s => s.status === 'running'));
  const attention = tokenUsageFor(monitorSessions.filter(s => ['waiting', 'error'].includes(s.status)));
  assert.equal(all.input, 33000);
  assert.equal(all.output, 9300);
  assert.equal(all.total, 42300);
  assert.equal(all.unknown, 0);
  assert.equal(all.total, codex.total + claude.total);
  assert.equal(all.total, running.total + attention.total);
});

test('missing or invalid usage stays unknown instead of reporting zero', () => {
  assert.equal(tokenUsageFor([{ inputTokens: 0, outputTokens: 0 }]).total, 0);
  const partial = tokenUsageFor([{ inputTokens: 150 }]);
  assert.equal(partial.input, 150);
  assert.equal(partial.output, null);
  assert.equal(partial.total, null);
  assert.equal(tokenUsageFor([{ inputTokens: 150, outputTokens: -1 }]).total, null);
  assert.equal(tokenUsageFor([]).total, 0);
});

test('token formatting handles exact zero, unknown counts and unit boundaries', () => {
  assert.equal(formatTokens(0), '0');
  assert.equal(formatTokens(null), '—');
  assert.equal(formatTokens(18400), '18.4k');
  assert.equal(formatTokens(999999), '1m');
  assert.equal(formatTokens(1200000), '1.2m');
});

test('mixed known and missing usage is visibly a lower bound', () => {
  const usage = tokenUsageFor([{ inputTokens: 1000, outputTokens: 200 }, {}]);
  assert.equal(usage.unknown, 1);
  assert.equal(usage.total, 1200);
  assert.equal(usageText(usage), '≥ 1.2k');
  assert.equal(usageText(tokenUsageFor([{}])), '—');
});

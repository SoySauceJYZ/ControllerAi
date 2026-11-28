import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeDeadline, normalizeTags, todayKey, deadlineInfo, shiftDay, shiftMonth, monthDays, MAX_TAGS } from '../src/todo-metadata.js';
import { acknowledgeTodoCompletions, clearTodoStorage, hasUnreadTodoCompletion, normalizeProjects, normalizeTodos, loadProjects, loadTodos, loadIdeas, loadTodoSessionLinks, reorderProjectTodos, setTodoSessionLink, STORAGE, projects, trackTodoSessionCompletions } from '../src/data.js';

test('only real calendar dates persist, including leap centuries and small four-digit years', () => {
  for (const value of ['2028-02-29', '2000-02-29', '0001-01-01', '0099-12-31', '9999-12-31']) assert.equal(normalizeDeadline(value), value);
  for (const value of ['2026-02-29', '1900-02-29', '2026-04-31', '2026-13-01', '0000-01-01', '2026-1-01', '2026-11-18T00:00:00Z', '', undefined, null]) assert.equal(normalizeDeadline(value), null);
});

test('date-only deadlines roll over at UTC+8 midnight and completed tasks do not show overdue warnings', () => {
  const before = todayKey('2026-11-17T15:59:59Z'), after = todayKey('2026-11-17T16:00:00Z');
  assert.equal(before, '2026-11-17'); assert.equal(after, '2026-11-18');
  assert.equal(deadlineInfo('2026-11-17', { today: before }).label, '今天截止');
  assert.equal(deadlineInfo('2026-11-17', { today: after }).tone, 'red');
  assert.equal(deadlineInfo('2026-11-17', { today: after, done: true }).tone, 'muted');
  assert.equal(deadlineInfo('2027-01-01', { today: after }).label, '2027/1/1 截止');
});

test('calendar navigation clamps month ends, crosses years and builds complete Monday-first weeks', () => {
  assert.equal(shiftMonth('2028-01-31', 1), '2028-02-29');
  assert.equal(shiftMonth('2026-01-31', 1), '2026-02-28');
  assert.equal(shiftMonth('2026-12-31', 1), '2027-01-31');
  assert.equal(shiftDay('2026-12-31', 1), '2027-01-01');
  const days = monthDays('2026-11-18'); assert.equal(days.length, 42); assert.equal(days[0], '2026-10-26'); assert.equal(days[41], '2026-12-06');
  assert.equal(new Set(days).size, 42);
});

test('tag normalization supports pasted Chinese separators, readable multiword names and case-insensitive reuse', () => {
  assert.deepEqual(normalizeTags('#前端，Review; #前端\nwork   notes'), ['前端', 'Review', 'work notes']);
  assert.deepEqual(normalizeTags([' #前端 ', 'Review', 'review', 'C#', '', null, 123]), ['前端', 'Review', 'C#']);
  assert.equal(normalizeTags(Array.from({ length: 20 }, (_, index) => `tag-${index}`)).length, MAX_TAGS);
});

test('project normalization preserves default metadata and valid projects while rejecting reserved/duplicate identities', () => {
  const result = normalizeProjects([
    { id: 'default', name: 'Cannot rename', color: '#000000', deadline: '2026-11-30', tags: ['收件箱'] },
    { id: 'p1', name: '  Fixture  ', color: '#123456', deadline: '2026-12-01', tags: ['UI'] },
    { id: 'p1', name: 'Duplicate' }, { id: 'all', name: 'Reserved' },
  ]);
  assert.equal(result.length, 2); assert.equal(result[0].name, '默认项目'); assert.equal(result[0].color, projects[0].color);
  assert.equal(result[0].deadline, '2026-11-30'); assert.deepEqual(result[0].tags, ['收件箱']);
  assert.equal(result[1].name, 'Fixture'); assert.equal(result[1].deadline, '2026-12-01');
});

test('task metadata survives serialization and moving into default without inheriting a project deadline or tags', () => {
  const registry = normalizeProjects([{ id: 'default', deadline: '2026-11-20', tags: ['Inbox'] }]);
  const original = { id: 'personal', title: 'Keep my task', description: 'Keep my note', status: 'doing', priority: 'high', project: 'deleted', deadline: '2026-12-18', tags: ['Independent'], sessionId: 'old-agent-link' };
  const [task] = normalizeTodos([original], registry);
  assert.equal(task.project, 'default'); assert.equal(task.deadline, '2026-12-18'); assert.deepEqual(task.tags, ['Independent']);
  assert.equal('sessionId' in task, false); assert.equal(original.sessionId, 'old-agent-link');
  assert.deepEqual(normalizeTodos(JSON.parse(JSON.stringify([task])), registry), [task]);
  assert.equal(normalizeTodos([{ ...original, deadline: 'invalid', tags: null }], registry)[0].deadline, null);
});

test('existing local storage keys retain user records and new metadata across a reload', () => {
  const values = new Map([
    [STORAGE.projects, JSON.stringify([{ id: 'default', deadline: '2026-12-01', tags: ['Inbox'] }, { id: 'p1', name: 'Existing', color: '#123456', deadline: '2026-12-31', tags: ['Work'] }])],
    [STORAGE.todos, JSON.stringify([{ id: 'existing', title: 'User data', project: 'p1', deadline: '2026-12-18', tags: ['Custom'], status: 'done' }])],
  ]);
  const previous = globalThis.localStorage;
  globalThis.localStorage = { getItem: key => values.get(key) ?? null };
  try {
    const registry = loadProjects(), tasks = loadTodos();
    assert.equal(registry[0].deadline, '2026-12-01'); assert.equal(registry[1].name, 'Existing');
    assert.equal(tasks[0].id, 'existing'); assert.equal(tasks[0].project, 'p1'); assert.equal(tasks[0].deadline, '2026-12-18'); assert.deepEqual(tasks[0].tags, ['Custom']);
    values.set(STORAGE.todos, JSON.stringify(tasks)); values.set(STORAGE.projects, JSON.stringify(registry));
    assert.deepEqual(loadProjects(), registry); assert.deepEqual(loadTodos(), tasks);
  } finally { if (previous === undefined) delete globalThis.localStorage; else globalThis.localStorage = previous; }
});

test('saved Todo statuses round-trip, including waiting and parked, while legacy running remains in progress', () => {
  const statuses = ['todo', 'doing', 'waiting', 'parked', 'done', 'running', 'unknown', 'constructor'];
  const records = statuses.map(status => ({ id: `task-${status}`, title: status, status, deadline: '2026-12-18', tags: ['Custom'] }));
  const tasks = normalizeTodos(JSON.parse(JSON.stringify(records)), projects);
  assert.deepEqual(tasks.map(task => task.status), ['todo', 'doing', 'waiting', 'parked', 'done', 'doing', 'todo', 'todo']);
  assert.ok(tasks.every(task => task.deadline === '2026-12-18' && task.tags[0] === 'Custom'));
});

test('reordering visible Todo rows preserves filtered rows, other projects and saved task data', () => {
  const registry = normalizeProjects([{ id: 'web', name: 'Web' }, { id: 'app', name: 'App' }]);
  const todos = normalizeTodos([
    { id: 'a', title: 'First', project: 'web', status: 'done', deadline: '2026-12-18', tags: ['Ship'] },
    { id: 'hidden', title: 'Hidden', project: 'web', status: 'parked' },
    { id: 'other', title: 'Other project', project: 'app' },
    { id: 'b', title: 'Second', project: 'web', status: 'doing' },
    { id: 'c', title: 'Third', project: 'web' },
  ], registry);
  const visible = ['a', 'b', 'c'];
  const moved = reorderProjectTodos(todos, 'web', visible, 'a', 'c', 'after');
  assert.deepEqual(moved, [todos[3], todos[1], todos[2], todos[4], todos[0]]);
  assert.deepEqual(normalizeTodos(JSON.parse(JSON.stringify(moved)), registry), moved);
  assert.deepEqual(reorderProjectTodos(moved, 'web', visible, 'a', 'b', 'before'), todos);
  assert.equal(reorderProjectTodos(todos, 'web', visible, 'b', 'a', 'after'), todos);
  assert.equal(reorderProjectTodos(todos, 'web', visible, 'a', 'hidden', 'after'), todos);
  assert.equal(reorderProjectTodos(todos, 'web', [...visible, 'other'], 'a', 'other', 'after'), todos);
});

test('clearing Todo storage resets tasks and projects and preserves unrelated data across a reload', () => {
  const values = new Map([
    [STORAGE.todos, '[{"id":"saved","title":"Saved task"}]'],
    [STORAGE.projects, '[{"id":"default","tags":["custom"]},{"id":"p","name":"Saved project"}]'],
    [STORAGE.selectedProject, 'p'],
    [STORAGE.todoSessionLinks, '[{"sessionId":"codex:a","todoId":"saved","agent":"codex","title":"Session A"}]'],
    ['orbit-demo-tasks-v1', '[{"id":"old","title":"Old task"}]'],
    [STORAGE.ideas, '[{"id":"idea","text":"Keep me"}]'],
    ['orbit-monitor-width-v1', '480'],
  ]);
  const storage = { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const original = globalThis.localStorage;
  globalThis.localStorage = storage;
  try {
    const defaults = clearTodoStorage(storage);
    assert.deepEqual(loadTodos(), []);
    assert.deepEqual(loadProjects(), defaults);
    assert.deepEqual(defaults.map(p => [p.id, p.deadline, p.tags]), [['default', null, []]]);
    assert.equal(values.get(STORAGE.selectedProject), 'all');
    assert.equal(values.get(STORAGE.todoSessionLinks), '[]');
    assert.equal(values.has('orbit-demo-tasks-v1'), false);
    assert.deepEqual(loadIdeas(), [{ id: 'idea', text: 'Keep me' }]);
    assert.equal(values.get('orbit-monitor-width-v1'), '480');

    values.clear();
    assert.deepEqual(loadTodos(), []);
    assert.deepEqual(loadIdeas(), []);
    assert.deepEqual(loadProjects().map(p => p.id), ['default']);
  } finally { if (original === undefined) delete globalThis.localStorage; else globalThis.localStorage = original; }
});

test('manual session links persist, allow several sessions per Todo, and replace only the chosen session', () => {
  const todos = [{ id: 'task-a' }, { id: 'task-b' }];
  const first = { id: 'codex:a', agent: 'codex', title: 'Session A' };
  const second = { id: 'antigravity:a', agent: 'antigravity', title: 'Session B' };
  const linked = setTodoSessionLink(setTodoSessionLink([], first, 'task-a'), second, 'task-a');
  const storageFor = entries => ({ getItem: key => key === STORAGE.todoSessionLinks ? JSON.stringify(entries) : null });
  assert.deepEqual(loadTodoSessionLinks(todos, storageFor(linked)), linked);
  assert.equal(linked.filter(link => link.todoId === 'task-a').length, 2);

  const moved = setTodoSessionLink(linked, first, 'task-b');
  assert.deepEqual(moved.map(link => [link.sessionId, link.todoId]), [[second.id, 'task-a'], [first.id, 'task-b']]);
  assert.deepEqual(loadTodoSessionLinks([todos[0]], storageFor(moved)), [linked[1]]);
  assert.deepEqual(loadTodoSessionLinks(todos, storageFor([...linked, ...moved])), moved.slice().reverse());
});

test('linked completion stays unread across refreshes and restarts until that session is viewed', () => {
  const todo = { id: 'task-a', status: 'doing' };
  const session = { id: 'codex:a', agent: 'codex', title: 'Session A', status: 'running' };
  const another = { id: 'codex:b', agent: 'codex', title: 'Session B', status: 'running' };
  const initial = setTodoSessionLink(setTodoSessionLink([], session, todo.id, 1000), another, todo.id, 1000);
  const complete = (row, time) => ({ ...row, status: 'done', lastCompletedAt: new Date(time).toISOString() });
  const asMap = (...rows) => new Map(rows.map(row => [row.id, row]));
  assert.equal(trackTodoSessionCompletions(initial, asMap(complete(session, 500)), 2000), initial);
  const completed = trackTodoSessionCompletions(initial, asMap(complete(session, 3000), complete(another, 3200)), 2000);
  const restored = loadTodoSessionLinks([todo], { getItem: () => JSON.stringify(completed) });
  assert.ok(restored.every(hasUnreadTodoCompletion));
  assert.equal(trackTodoSessionCompletions(restored, asMap(session), 4000), restored);
  const viewed = acknowledgeTodoCompletions(restored, [session.id]);
  assert.deepEqual(viewed.map(hasUnreadTodoCompletion), [false, true]);
  assert.equal(trackTodoSessionCompletions(viewed, asMap(complete(session, 3000)), 4000), viewed);
  assert.ok(hasUnreadTodoCompletion(trackTodoSessionCompletions(viewed, asMap(complete(session, 5000)), 4000)[0]));
  assert.equal(todo.status, 'doing');
  assert.equal(session.status, 'running');
});

test('legacy links establish a baseline, and moving a link carries no old completion reminder', () => {
  const link = { sessionId: 'codex:a', todoId: 'task-a', agent: 'codex', title: 'Session A' };
  const [legacy] = loadTodoSessionLinks([{ id: link.todoId }], { getItem: () => JSON.stringify([link]) });
  const complete = time => ({ id: link.sessionId, agent: link.agent, status: 'done', lastCompletedAt: new Date(time).toISOString() });
  const sessions = time => new Map([[link.sessionId, complete(time)]]);
  const baseline = trackTodoSessionCompletions([legacy], sessions(500), 1000);
  assert.equal(hasUnreadTodoCompletion(baseline[0]), false);
  const unread = trackTodoSessionCompletions(baseline, sessions(2000), 1000);
  assert.equal(hasUnreadTodoCompletion(unread[0]), true);
  assert.equal(hasUnreadTodoCompletion(setTodoSessionLink(unread, complete(2000), 'task-b', 3000)[0]), false);
});

test('a failed bulk reset restores preceding Todo keys', () => {
  const values = new Map([[STORAGE.todos, 'saved-tasks'], [STORAGE.projects, 'saved-projects']]);
  const storage = {
    getItem: key => values.get(key) ?? null,
    setItem(key, value) {
      if (key === STORAGE.selectedProject) throw new Error('Storage write failed');
      values.set(key, value);
    },
    removeItem: key => values.delete(key),
  };
  assert.throws(() => clearTodoStorage(storage), /Storage write failed/);
  assert.deepEqual([...values], [[STORAGE.todos, 'saved-tasks'], [STORAGE.projects, 'saved-projects']]);
});

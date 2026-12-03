import { normalizeIdeaImages } from './idea-images.js';
import { normalizeDeadline, normalizeTags } from './todo-metadata.js';

export const STORAGE = { todos: 'orbit-todos-v2', ideas: 'orbit-ideas-v2', projects: 'orbit-projects-v3', selectedProject: 'orbit-selected-project-v3', todoSessionLinks: 'orbit-todo-session-links-v1', activeFeature: 'orbit-active-feature-v1' };
const LEGACY_TODOS_KEY = 'orbit-demo-tasks-v1';

export const taskStates = {
  todo: { label: '待办', color: 'muted' },
  doing: { label: '进行中', color: 'green' },
  waiting: { label: '待确认', color: 'amber' },
  parked: { label: '搁置', color: 'muted' },
  done: { label: '已完成', color: 'muted' },
};
export const normalizeTodoStatus = status => status === 'running' ? 'doing' : typeof status === 'string' && Object.hasOwn(taskStates, status) ? status : 'todo';
export const priorities = {
  high: { label: '高优先级', color: 'amber' },
  medium: { label: '中优先级', color: 'muted' },
  low: { label: '低优先级', color: 'muted' },
};
export const projects = [
  { id: 'default', name: '默认项目', color: '#9a9fa5' },
];
export const projectFor = (id, registry = projects) => registry.find(p => p.id === id) || registry.find(p => p.id === 'default') || projects[0];

export function normalizeProjects(saved) {
    if (!Array.isArray(saved)) return null;
    const ids = new Set(['default', 'all']);
    const defaultMetadata = saved.find(p => p?.id === 'default');
    return [{ ...projects[0], deadline: normalizeDeadline(defaultMetadata?.deadline), tags: normalizeTags(defaultMetadata?.tags) }, ...saved.filter(p => {
      if (!p || typeof p.id !== 'string' || typeof p.name !== 'string' || !p.name.trim() || ids.has(p.id)) return false;
      ids.add(p.id); return true;
    }).map(p => ({ id: p.id, name: p.name.trim().slice(0, 40), color: /^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#8c9ac4', deadline: normalizeDeadline(p.deadline), tags: normalizeTags(p.tags) }))];
}
export function loadProjects() {
  try {
    return normalizeProjects(JSON.parse(localStorage.getItem(STORAGE.projects))) || projects;
  } catch { return projects; }
}

export function normalizeTodos(value, registry = loadProjects()) {
  if (!Array.isArray(value)) return null;
  return value.filter(t => t && typeof t.id === 'string' && typeof t.title === 'string' && t.title.trim()).map(t => ({
    id: t.id, title: t.title, description: typeof t.description === 'string' ? t.description : '',
    status: normalizeTodoStatus(t.status),
    priority: priorities[t.priority] ? t.priority : 'medium',
    project: projectFor(t.project, registry).id,
    deadline: normalizeDeadline(t.deadline), tags: normalizeTags(t.tags),
  }));
}
export function loadTodos() {
  try {
    const saved = localStorage.getItem(STORAGE.todos) ?? localStorage.getItem(LEGACY_TODOS_KEY);
    return normalizeTodos(JSON.parse(saved)) || [];
  } catch { return []; }
}

export function reorderProjectTodos(todos, projectId, visibleIds, fromId, targetId, side) {
  if (fromId === targetId) return todos;

  const visible = new Set(visibleIds);
  const matches = todo => todo.project === projectId && visible.has(todo.id);
  const ordered = todos.filter(matches);
  const fromIndex = ordered.findIndex(todo => todo.id === fromId);
  const targetIndex = ordered.findIndex(todo => todo.id === targetId);
  if (fromIndex < 0 || targetIndex < 0) return todos;

  const insertionIndex = targetIndex + (side === 'after' ? 1 : 0) - (fromIndex < targetIndex ? 1 : 0);
  if (insertionIndex === fromIndex) return todos;

  const [moved] = ordered.splice(fromIndex, 1);
  ordered.splice(insertionIndex, 0, moved);
  let index = 0;
  return todos.map(todo => matches(todo) ? ordered[index++] : todo);
}

export function normalizeIdeas(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(i => i && typeof i.id === 'string' && ((typeof i.text === 'string' && i.text.trim()) || normalizeIdeaImages(i.images).length > 0)).map(i => {
    const { images: rawImages, ...rest } = i;
    const images = normalizeIdeaImages(rawImages);
    const normalized = { ...rest, text: typeof rest.text === 'string' ? rest.text : '' };
    return images.length ? { ...normalized, images } : normalized;
  });
}

export function loadIdeas() {
  try {
    return normalizeIdeas(JSON.parse(localStorage.getItem(STORAGE.ideas)));
  } catch { return []; }
}

const storedTime = value => Number.isSafeInteger(value) && value > 0 ? value : 0;

export function loadTodoSessionLinks(todos, storage) {
  try {
    const saved = JSON.parse((storage ?? localStorage).getItem(STORAGE.todoSessionLinks));
    if (!Array.isArray(saved)) return [];
    const taskIds = new Set(todos.map(todo => todo.id));
    const links = new Map();
    for (const link of saved) {
      if (typeof link?.agent !== 'string' || !/^[a-z][a-z0-9-]*$/.test(link.agent) ||
        typeof link.sessionId !== 'string' || !link.sessionId.startsWith(`${link.agent}:`) ||
        !taskIds.has(link.todoId) || typeof link.title !== 'string') continue;
      links.set(link.sessionId, {
        sessionId: link.sessionId, todoId: link.todoId, agent: link.agent, title: link.title.slice(0, 160),
        viewedThrough: storedTime(link.viewedThrough), completedAt: storedTime(link.completedAt),
      });
    }
    return [...links.values()];
  } catch { return []; }
}

export function setTodoSessionLink(links, session, todoId, now = Date.now()) {
  const previous = links.find(link => link.sessionId === session.id && link.todoId === todoId);
  return [
    ...links.filter(link => link.sessionId !== session.id),
    {
      sessionId: session.id, todoId, agent: session.agent, title: String(session.title || '未命名会话').slice(0, 160),
      viewedThrough: previous?.viewedThrough || Math.max(now, storedTime(Date.parse(session.lastCompletedAt))),
      completedAt: previous?.completedAt || 0,
    },
  ];
}

export function trackTodoSessionCompletions(links, sessionsById, trackingStartedAt) {
  let changed = false;
  const next = links.map(link => {
    const viewedThrough = link.viewedThrough || trackingStartedAt;
    const detectedAt = storedTime(Date.parse(sessionsById.get(link.sessionId)?.lastCompletedAt));
    const completedAt = detectedAt > viewedThrough ? Math.max(link.completedAt, detectedAt) : link.completedAt;
    if (viewedThrough === link.viewedThrough && completedAt === link.completedAt) return link;
    changed = true;
    return { ...link, viewedThrough, completedAt };
  });
  return changed ? next : links;
}

export const hasUnreadTodoCompletion = link => link.completedAt > link.viewedThrough;

export function acknowledgeTodoCompletions(links, viewedIds) {
  const ids = new Set(viewedIds);
  if (!links.some(link => ids.has(link.sessionId) && hasUnreadTodoCompletion(link))) return links;
  return links.map(link => ids.has(link.sessionId) && hasUnreadTodoCompletion(link) ? { ...link, viewedThrough: link.completedAt } : link);
}

export const TODO_RESET_KEYS = [STORAGE.todos, STORAGE.projects, STORAGE.selectedProject, LEGACY_TODOS_KEY, STORAGE.todoSessionLinks];

export function clearTodoStorage(storage = localStorage) {
  const defaultProjects = normalizeProjects([]);
  const before = TODO_RESET_KEYS.map(key => [key, storage.getItem(key)]);
  const values = { [STORAGE.todos]: '[]', [STORAGE.projects]: JSON.stringify(defaultProjects), [STORAGE.selectedProject]: 'all', [LEGACY_TODOS_KEY]: null, [STORAGE.todoSessionLinks]: '[]' };
  const changed = [];
  try {
    for (const [key, previous] of before) {
      if (values[key] === null) storage.removeItem(key);
      else storage.setItem(key, values[key]);
      changed.push([key, previous]);
    }
  } catch (error) {
    for (const [key, previous] of changed.reverse()) {
      if (previous === null) storage.removeItem(key);
      else storage.setItem(key, previous);
    }
    throw error;
  }
  return defaultProjects;
}
export { localTime } from './time.js';

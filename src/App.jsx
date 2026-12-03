import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ArrowsClockwise, CaretDown, Check, DotsSixVertical, Flag, FolderSimple, GasPump, GearSix, ListChecks, MagnifyingGlass, Moon, PencilSimple, Plus, Pulse, SidebarSimple, Sun, X } from '@phosphor-icons/react';
import controllerLogo from './assets/controllerai.png';
import { acknowledgeTodoCompletions, clearTodoStorage, hasUnreadTodoCompletion, loadIdeas, loadProjects, loadTodos, loadTodoSessionLinks, priorities, projectFor, reorderProjectTodos, setTodoSessionLink, STORAGE, taskStates, trackTodoSessionCompletions } from './data';
import { AgentMonitor, ConversationDialog } from './components/AgentMonitor';
import { IdeasPanel } from './components/IdeasPanel';
import { TodoDialog, TodoStatusSelect } from './components/TodoDialog';
import { TodoSessionsButton, TodoSessionsDialog } from './components/TodoSessions';
import { ProjectDialog } from './components/ProjectDialog';
import { Select } from './components/Select';
import { EmptyState, IconButton, Modal, StatusIcon, Toast } from './components/Ui';
import { clampMonitorWidth, loadMonitorWidth, monitorWidthBounds, MONITOR_WIDTH_STORAGE } from './monitor-layout';
import { normalizeDeadline, normalizeTags, todayKey } from './todo-metadata';
import { MetadataBadges } from './components/MetadataBadges';
import { useMonitor } from './hooks/useMonitor';
import { useFuel } from './hooks/useFuel';
import { FuelPanel } from './components/FuelPanel';
import { FuelAgentPanel } from './components/FuelAgentPanel';
import { agentEndpoint, loadAgentConfig, saveAgentConfig } from './fuel-agent';
import { sessionsForPeriod } from './monitor-data';

const todoTabs = [['all', '全部'], ...['doing', 'waiting', 'parked', 'done'].map(status => [status, taskStates[status].label])];
const todoDragType = 'application/x-orbit-todo';

function TodoRow({ todo, project, today, onEdit, onStatusChange, canReorder, dragging, dropSide, linkedSessions, sessionsLoading, onViewSessions }) {
  return <article className={`todo-row ${todo.status === 'done' ? 'is-done' : ''}`} data-todo-id={todo.id} data-dragging={dragging || undefined} data-drop-side={dropSide}>
    <button type="button" className="todo-grip" draggable={canReorder} disabled={!canReorder}
      title="拖动排序，也可按 ↑ 或 ↓" aria-label={`调整顺序：${todo.title}`} aria-keyshortcuts="ArrowUp ArrowDown"><DotsSixVertical size={16} weight="bold" /></button>
    <button type="button" className="todo-check" aria-label={`${todo.status === 'done' ? '重新打开' : '完成'} Todo：${todo.title}`} onClick={() => onStatusChange(todo, todo.status === 'done' ? 'todo' : 'done')}><StatusIcon status={todo.status} size={19} /><Check className="check-hover" size={12} /></button>
    <div className="todo-main">
      <button className="todo-content" onClick={() => onEdit(todo)} aria-label={`编辑 Todo：${todo.title}`}><strong>{todo.title}</strong><span><i style={{ background: project.color }} />{project.name}{todo.priority === 'high' && <><span className="meta-separator">·</span><Flag size={10} className="amber" weight="fill" /><span className="amber">高优先级</span></>}</span><MetadataBadges deadline={todo.deadline} tags={todo.tags} done={todo.status === 'done'} today={today} /></button>
      <TodoSessionsButton items={linkedSessions} loading={sessionsLoading} onClick={() => onViewSessions(todo, linkedSessions)} />
    </div>
    <TodoStatusSelect title={todo.title} value={todo.status} onChange={status => onStatusChange(todo, status)} />
  </article>;
}

function todoDropTarget(event, fromId) {
  const row = event.target.closest('[data-todo-id]');
  if (!row || row.dataset.todoId === fromId) return null;
  const bounds = row.getBoundingClientRect();
  return { id: row.dataset.todoId, side: event.clientY < bounds.top + bounds.height / 2 ? 'before' : 'after' };
}

function TodoProjectRows({ items, project, today, onEdit, onStatusChange, onReorder, linkedSessionsByTodo, sessionsLoading, onViewSessions }) {
  const [drag, setDrag] = useState(null);
  const keyboardGrip = useRef(null);
  useLayoutEffect(() => {
    keyboardGrip.current?.focus();
    keyboardGrip.current = null;
  }, [items]);

  const move = (fromId, { id, side }) => onReorder(project.id, items.map(todo => todo.id), fromId, id, side);
  const preview = target => setDrag(current => {
    if (!current || (current.target?.id === target?.id && current.target?.side === target?.side)) return current;
    return { ...current, target };
  });

  return <div className="project-todos"
    onDragStart={event => {
      const grip = event.target.closest('.todo-grip');
      if (!grip || items.length < 2) return;
      const row = grip.closest('[data-todo-id]');
      const bounds = row.getBoundingClientRect();
      const id = row.dataset.todoId;
      event.dataTransfer.effectAllowed = 'move';
      event.dataTransfer.setData(todoDragType, id);
      event.dataTransfer.setDragImage(row, event.clientX - bounds.left, event.clientY - bounds.top);
      setDrag({ id, target: null });
    }}
    onDragOver={event => {
      if (!drag) return;
      const target = todoDropTarget(event, drag.id);
      preview(target);
      if (!target) return;
      event.preventDefault();
      event.dataTransfer.dropEffect = 'move';
    }}
    onDragLeave={event => {
      const next = event.relatedTarget;
      if (!(next instanceof Node) || !event.currentTarget.contains(next)) preview(null);
    }}
    onDrop={event => {
      if (!drag || event.dataTransfer.getData(todoDragType) !== drag.id) return;
      event.preventDefault();
      const target = todoDropTarget(event, drag.id);
      if (target) move(drag.id, target);
      setDrag(null);
    }}
    onDragEnd={() => setDrag(null)}
    onKeyDown={event => {
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      const grip = event.target.closest('.todo-grip');
      if (!grip) return;
      event.preventDefault();
      const id = grip.closest('[data-todo-id]').dataset.todoId;
      const index = items.findIndex(todo => todo.id === id);
      const up = event.key === 'ArrowUp';
      const target = items[index + (up ? -1 : 1)];
      if (!target) return;
      keyboardGrip.current = grip;
      move(id, { id: target.id, side: up ? 'before' : 'after' });
    }}>
    {items.map(todo => <TodoRow key={todo.id} todo={todo} project={project} today={today} onEdit={onEdit}
      onStatusChange={onStatusChange} canReorder={items.length > 1}
      linkedSessions={linkedSessionsByTodo.get(todo.id)} sessionsLoading={sessionsLoading} onViewSessions={onViewSessions}
      dragging={drag?.id === todo.id} dropSide={drag?.target?.id === todo.id ? drag.target.side : undefined} />)}
  </div>;
}

export function App() {
  const [projects, setProjects] = useState(loadProjects);
  const [selectedProject, setSelectedProject] = useState(() => { try { const id = localStorage.getItem(STORAGE.selectedProject); return projects.some(p => p.id === id) ? id : 'all'; } catch { return 'all'; } });
  const [projectManager, setProjectManager] = useState(null);
  const [collapsedProjects, setCollapsedProjects] = useState({});
  const [todos, setTodos] = useState(loadTodos);
  const [todoSessionLinks, setTodoSessionLinks] = useState(() => loadTodoSessionLinks(todos));
  const [trackingStartedAt] = useState(Date.now);
  const [viewedTodo, setViewedTodo] = useState(null);
  const [conversation, setConversation] = useState(null);
  const monitor = useMonitor();
  const [ideas, setIdeas] = useState(loadIdeas);
  const [filter, setFilter] = useState('all');
  const [query, setQuery] = useState('');
  const [priority, setPriority] = useState('all');
  const [quickTodo, setQuickTodo] = useState('');
  const [editor, setEditor] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [monitorOpen, setMonitorOpen] = useState(false);
  const [preferredMonitorWidth, setPreferredMonitorWidth] = useState(loadMonitorWidth);
  const [monitorLayout, setMonitorLayout] = useState(() => ({ ...monitorWidthBounds(window.innerWidth), defaultWidth: 342 }));
  const [monitorResizing, setMonitorResizing] = useState(false);
  const [ideasCollapsed, setIdeasCollapsed] = useState(true);
  const [ideasHeight, setIdeasHeight] = useState(() => window.innerHeight < 800 ? 230 : 264);
  const [theme, setTheme] = useState('light');
  const [toast, setToast] = useState('');
  const [settings, setSettings] = useState(false);
  const [clearTodoConfirm, setClearTodoConfirm] = useState(false);
  const [storageError, setStorageError] = useState(false);
  const [activeFeature, setActiveFeature] = useState(() => { try { return localStorage.getItem(STORAGE.activeFeature) === 'fuel' ? 'fuel' : 'todo'; } catch { return 'todo'; } });
  const [clearFuelConfirm, setClearFuelConfirm] = useState(false);
  const fuel = useFuel(setToast);
  const [agentConfig, setAgentConfig] = useState(loadAgentConfig);
  const [agentForm, setAgentForm] = useState(() => loadAgentConfig() || { baseUrl: '', apiKey: '', model: '' });
  const [agentTesting, setAgentTesting] = useState(false);
  const [agentModels, setAgentModels] = useState(null);
  const [agentModelsLoading, setAgentModelsLoading] = useState(false);
  const [today, setToday] = useState(todayKey);
  const searchRef = useRef(null);
  const resizeRef = useRef(null);
  const shellRef = useRef(null);
  const sidebarRef = useRef(null);
  const monitorResizeRef = useRef(null);
  const monitorWidth = clampMonitorWidth(preferredMonitorWidth ?? monitorLayout.defaultWidth, monitorLayout);
  const notify = setToast;
  const tagSuggestions = useMemo(() => [...new Set([...projects, ...todos].flatMap(item => normalizeTags(item.tags)))], [projects, todos]);
  const todoChoices = useMemo(() => todos.map(todo => ({ id: todo.id, title: todo.title, status: todo.status, projectName: projectFor(todo.project, projects).name })), [todos, projects]);
  const linkedTodoBySession = useMemo(() => {
    const choices = new Map(todoChoices.map(todo => [todo.id, todo]));
    return new Map(todoSessionLinks.map(link => [link.sessionId, choices.get(link.todoId)]));
  }, [todoSessionLinks, todoChoices]);
  const sessionsById = useMemo(() => new Map(monitor.sessions.map(session => [session.id, session])), [monitor.sessions]);
  const linkedSessionsByTodo = useMemo(() => {
    const grouped = new Map();
    for (const link of todoSessionLinks) {
      if (!grouped.has(link.todoId)) grouped.set(link.todoId, []);
      grouped.get(link.todoId).push({ link, session: sessionsById.get(link.sessionId), unread: hasUnreadTodoCompletion(link) });
    }
    return grouped;
  }, [todoSessionLinks, sessionsById]);
  useEffect(() => {
    const next = trackTodoSessionCompletions(todoSessionLinks, sessionsById, trackingStartedAt);
    if (next === todoSessionLinks) return;
    try { localStorage.setItem(STORAGE.todoSessionLinks, JSON.stringify(next)); }
    catch { setStorageError(true); }
    setTodoSessionLinks(next);
  }, [todoSessionLinks, sessionsById, trackingStartedAt]);
  const liveConversation = sessionsById.get(conversation?.id);
  const selectedConversation = liveConversation
    ? sessionsForPeriod([liveConversation], conversation.period, monitor.day, conversation.range)[0] || conversation
    : conversation;
  useEffect(() => { const timer = setInterval(() => setToday(todayKey()), 60000); return () => clearInterval(timer); }, []);
  useLayoutEffect(() => {
    const measure = () => {
      const width = shellRef.current.clientWidth;
      const sidebarWidth = sidebarRef.current.getBoundingClientRect().width;
      const defaultWidth = width <= 950 ? 340 : parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--monitor-width')) || 342;
      setMonitorLayout({ ...monitorWidthBounds(width, sidebarWidth), defaultWidth });
    };
    measure();
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, [sidebarOpen]);
  useEffect(() => {
    try {
      if (preferredMonitorWidth === null) localStorage.removeItem(MONITOR_WIDTH_STORAGE);
      else localStorage.setItem(MONITOR_WIDTH_STORAGE, String(preferredMonitorWidth));
    } catch { /* A width preference must not block personal records. */ }
  }, [preferredMonitorWidth]);
  useEffect(() => { try { localStorage.setItem(STORAGE.projects, JSON.stringify(projects)); } catch { setStorageError(true); } }, [projects]);
  useEffect(() => { try { localStorage.setItem(STORAGE.selectedProject, selectedProject); } catch { /* The project choice is optional. */ } }, [selectedProject]);
  useEffect(() => { document.querySelector('.project-tabs [aria-selected="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [selectedProject]);
  useEffect(() => { try { localStorage.setItem(STORAGE.todos, JSON.stringify(todos)); } catch { setStorageError(true); } }, [todos]);
  useEffect(() => { try { localStorage.setItem(STORAGE.ideas, JSON.stringify(ideas)); } catch { setStorageError(true); } }, [ideas]);
  useEffect(() => { document.documentElement.dataset.theme = theme; }, [theme]);
  useEffect(() => { try { localStorage.setItem(STORAGE.activeFeature, activeFeature); } catch { /* Optional preference. */ } }, [activeFeature]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 3200); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (!monitorOpen) return;
    const previous = document.activeElement;
    const panel = document.querySelector('.monitor-shell');
    panel?.querySelector('button')?.focus();
    const trap = e => {
      if (e.key !== 'Tab' || document.querySelector('.modal-backdrop')) return;
      const buttons = [...panel.querySelectorAll('button:not(:disabled), [tabindex="0"]')].filter(b => b.getClientRects().length);
      const first = buttons[0], last = buttons[buttons.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
    };
    const resize = () => { if (window.innerWidth > 950) setMonitorOpen(false); };
    document.addEventListener('keydown', trap);
    window.addEventListener('resize', resize);
    return () => { document.removeEventListener('keydown', trap); window.removeEventListener('resize', resize); previous?.focus(); };
  }, [monitorOpen]);
  useEffect(() => {
    const onKey = e => {
      if (e.defaultPrevented) return;
      if (e.key === 'Escape') setMonitorOpen(false);
      if (activeFeature !== 'todo') return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k' && !document.querySelector('[role="dialog"]')) { e.preventDefault(); searchRef.current?.focus(); }
      if (e.key.toLowerCase() === 'n' && !e.ctrlKey && !e.metaKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) && !document.querySelector('[role="dialog"]')) { e.preventDefault(); setEditor('new'); }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [activeFeature]);
  const scopedTodos = useMemo(() => todos.filter(t => selectedProject === 'all' || projectFor(t.project, projects).id === selectedProject), [todos, selectedProject, projects]);
  const visible = useMemo(() => scopedTodos.filter(todo => (filter === 'all' || todo.status === filter) && (priority === 'all' || todo.priority === priority) && `${todo.title} ${todo.description} ${normalizeTags(todo.tags).join(' ')} ${normalizeTags(projectFor(todo.project, projects).tags).join(' ')}`.toLowerCase().includes(query.replace(/^#/, '').toLowerCase())), [scopedTodos, filter, query, priority, projects]);
  const counts = { all: scopedTodos.length, ...Object.fromEntries(Object.keys(taskStates).map(status => [status, 0])) };
  for (const todo of scopedTodos) counts[todo.status]++;
  const reorderTodos = (projectId, visibleIds, fromId, targetId, side) => {
    setTodos(list => reorderProjectTodos(list, projectId, visibleIds, fromId, targetId, side));
  };
  const changeTodoStatus = (todo, status) => {
    if (todo.status === status) return;
    setTodos(list => list.map(item => item.id === todo.id ? { ...item, status } : item));
    notify(`Todo 已设为「${taskStates[status].label}」`);
  };
  const saveTodo = values => {
    values = { ...values, deadline: normalizeDeadline(values.deadline), tags: normalizeTags(values.tags) };
    const project = projectFor(values.project, projects).id;
    if (values.id) setTodos(list => list.map(t => t.id === values.id ? { ...values, project } : t));
    else setTodos(list => [{ ...values, id: `TODO-${crypto.randomUUID().slice(0, 8)}`, status: values.status || 'todo', priority: values.priority || 'medium', project }, ...list]);
    if (selectedProject !== 'all') setSelectedProject(project);
    setCollapsedProjects(value => ({ ...value, [project]: false }));
    setEditor(null); setFilter('all'); setQuery(''); setPriority('all'); notify(values.id ? 'Todo 已更新' : 'Todo 已加入列表');
  };
  const chooseProject = id => { setSelectedProject(id); setFilter('all'); setQuery(''); setPriority('all'); };
  const saveTodoSessionLinks = next => {
    try { localStorage.setItem(STORAGE.todoSessionLinks, JSON.stringify(next)); }
    catch { notify('无法保存会话关联，请检查本地存储'); return false; }
    setTodoSessionLinks(next);
    return true;
  };
  const markSessionsViewed = ids => {
    const tracked = trackTodoSessionCompletions(todoSessionLinks, sessionsById, trackingStartedAt);
    const next = acknowledgeTodoCompletions(tracked, ids);
    if (next !== todoSessionLinks) saveTodoSessionLinks(next);
  };
  const openSession = session => {
    markSessionsViewed([session.id]);
    setViewedTodo(null);
    setConversation({ ...session, period: session.period || 'all' });
  };
  const viewTodoSessions = (todo, items) => {
    if (items.length === 1 && items[0].session) {
      openSession(items[0].session);
      return;
    }
    markSessionsViewed(items.map(item => item.link.sessionId));
    setViewedTodo(todo);
  };
  const linkTodoSession = (session, todoId) => {
    const todo = todos.find(item => item.id === todoId);
    if (!todo) { notify('这个 Todo 已不存在'); return false; }
    if (!saveTodoSessionLinks(setTodoSessionLink(todoSessionLinks, session, todoId))) return false;
    notify(`已关联到「${todo.title}」`);
    return true;
  };
  const unlinkTodoSession = sessionId => {
    if (saveTodoSessionLinks(todoSessionLinks.filter(link => link.sessionId !== sessionId))) notify('已解除关联');
  };
  const deleteTodo = id => {
    const remainingLinks = todoSessionLinks.filter(link => link.todoId !== id);
    if (remainingLinks.length < todoSessionLinks.length && !saveTodoSessionLinks(remainingLinks)) return;
    setTodos(list => list.filter(todo => todo.id !== id));
    setEditor(null);
    notify('Todo 已删除');
  };
  const clearTodos = () => {
    let defaults;
    try { defaults = clearTodoStorage(); }
    catch { notify('清空失败，暂时无法写入本地数据'); return; }
    setTodos([]);
    setTodoSessionLinks([]);
    setProjects(defaults);
    setCollapsedProjects({});
    setQuickTodo('');
    chooseProject('all');
    setSettings(false);
    setClearTodoConfirm(false);
    notify('Todo 数据已清空');
  };
  const saveAgent = () => {
    const config = { baseUrl: agentForm.baseUrl.trim(), apiKey: agentForm.apiKey.trim(), model: agentForm.model.trim() };
    if (!config.baseUrl || !config.apiKey || !config.model) { notify('请填写完整的 API 配置'); return; }
    if (!agentEndpoint(config.baseUrl)) { notify('API 地址无效：仅支持 http/https'); return; }
    try { saveAgentConfig(config); } catch { notify('无法保存 API 配置'); return; }
    setAgentConfig(config);
    notify('能耗助手 API 已保存');
  };
  const testAgent = async () => {
    if (!window.orbitFuel?.agentChat) { notify('桌面版才能测试 API 连接'); return; }
    setAgentTesting(true);
    const result = await window.orbitFuel.agentChat({ ...agentForm, messages: [{ role: 'user', content: '请回复 OK' }] }).catch(() => ({ ok: false, message: 'API 调用失败' }));
    setAgentTesting(false);
    notify(result.ok ? 'API 连接正常' : result.message);
  };
  const loadModels = async () => {
    if (!window.orbitFuel?.agentModels) { notify('桌面版才能拉取模型列表'); return; }
    setAgentModelsLoading(true);
    const result = await window.orbitFuel.agentModels({ baseUrl: agentForm.baseUrl, apiKey: agentForm.apiKey }).catch(() => ({ ok: false, message: '模型列表获取失败' }));
    setAgentModelsLoading(false);
    if (!result.ok) { notify(result.message); return; }
    setAgentModels(result.models);
    if (!result.models.includes(agentForm.model)) setAgentForm(current => ({ ...current, model: result.models[0] }));
    notify(`已获取 ${result.models.length} 个模型`);
  };
  const createProject = values => {
    const project = { ...values, deadline: normalizeDeadline(values.deadline), tags: normalizeTags(values.tags), id: `project-${crypto.randomUUID().slice(0, 8)}`, color: ['#8c9ac4', '#c5a279', '#91b5a2'][projects.length % 3] };
    const { name } = project;
    setProjects(list => [...list, project]); chooseProject(project.id); notify(`已创建项目「${name}」`);
  };
  const updateProject = values => {
    setProjects(list => list.map(project => project.id === values.id ? { ...project, name: project.id === 'default' ? project.name : values.name, deadline: normalizeDeadline(values.deadline), tags: normalizeTags(values.tags) } : project));
    notify('项目已更新');
  };
  const deleteProject = id => {
    if (id === 'default') return;
    setTodos(list => list.map(t => t.project === id ? { ...t, project: 'default' } : t));
    setProjects(list => list.filter(p => p.id !== id));
    if (selectedProject === id) chooseProject('default');
    notify('项目已删除，其中的 Todo 已归入默认项目');
  };
  const setHeight = next => setIdeasHeight(Math.max(190, Math.min(380, next)));
  const setMonitorWidth = width => setPreferredMonitorWidth(clampMonitorWidth(width, monitorLayout));
  const stopMonitorResize = event => {
    monitorResizeRef.current = null;
    setMonitorResizing(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  const date = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Singapore', month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());

  return <div ref={shellRef} style={{ '--monitor-width': `${monitorWidth}px` }} className={`app-shell ${sidebarOpen ? '' : 'sidebar-hidden'} ${monitorOpen ? 'monitor-open' : ''} ${monitorResizing ? 'monitor-resizing' : ''}`}>
    <aside ref={sidebarRef} className="sidebar" aria-label="主导航" inert={monitorOpen ? true : undefined}><div className="brand"><span><img src={controllerLogo} width="25" height="25" alt="" /><strong>ControllerAi</strong></span><IconButton label="收起侧边栏" onClick={() => setSidebarOpen(false)}><SidebarSimple size={18} /></IconButton></div>
      <nav aria-label="功能导航"><button className="feature-nav" aria-current={activeFeature === 'todo' ? 'page' : undefined} onClick={() => { setActiveFeature('todo'); chooseProject('all'); }}><ListChecks size={18} /><span>Todo With Agent</span></button><button className="feature-nav" aria-current={activeFeature === 'fuel' ? 'page' : undefined} title="FuelConsumption With Agent" onClick={() => setActiveFeature('fuel')}><GasPump size={18} /><span>FuelConsumption With Agent</span></button></nav>
      <div className="sidebar-profile"><span className="profile-avatar">J</span><span>Jiayi<small>个人工作区</small></span><span className="local-dot" title="本地工作区" /></div>
    </aside>
    <div className="workspace-main" inert={monitorOpen ? true : undefined}><header className="topbar"><div>{!sidebarOpen && <IconButton label="展开侧边栏" onClick={() => setSidebarOpen(true)}><SidebarSimple size={19} /></IconButton>}<h1>{activeFeature === 'fuel' ? 'FuelConsumption With Agent' : 'Todo With Agent'}</h1><span className="workspace-label">个人工作区</span></div><div><span className="demo-label"><i />{window.orbitMonitor ? '本地工作区' : '网页预览'}</span><IconButton label={activeFeature === 'fuel' ? '打开能耗助手' : '打开 Agent 监控'} className="mobile-monitor-button" onClick={() => setMonitorOpen(true)}><Pulse size={19} /></IconButton><IconButton label={theme === 'light' ? '切换深色模式' : '切换浅色模式'} onClick={() => setTheme(theme === 'light' ? 'dark' : 'light')}>{theme === 'light' ? <Moon size={17} /> : <Sun size={17} />}</IconButton><IconButton label="设置" onClick={() => { setSettings(true); setClearTodoConfirm(false); setClearFuelConfirm(false); setAgentModels(null); setAgentForm(agentConfig || { baseUrl: '', apiKey: '', model: '' }); }}><GearSix size={18} /></IconButton></div></header>
      <main className="workspace-content">
        {activeFeature === 'fuel' ? <FuelPanel fuel={fuel} onNotify={notify} /> : <>
        <section className="todo-panel" aria-label="Todo 列表">
          <header className="todo-heading">
            <div className="todo-heading-labels">
              <h2>Todo</h2>
              <span className="unfinished-count">{scopedTodos.filter(t => t.status !== 'done').length} 件待完成</span>
              <time className="date-label" dateTime={today} title={date}>{date}</time>
            </div>
            <button type="button" className="button primary" onClick={() => setEditor('new')}><Plus size={14} />新建 Todo</button>
          </header>
          <div className="project-bar"><div className="project-tabs" role="tablist" aria-label="项目选择"><button role="tab" aria-selected={selectedProject === 'all'} className={selectedProject === 'all' ? 'active' : ''} onClick={() => chooseProject('all')}>全部项目<span>{todos.length}</span></button>{projects.map(p => <button key={p.id} role="tab" aria-selected={selectedProject === p.id} className={selectedProject === p.id ? 'active' : ''} onClick={() => chooseProject(p.id)}><FolderSimple size={12} style={{ color: p.color }} /><span className="project-tab-name">{p.name}</span><span>{todos.filter(t => projectFor(t.project, projects).id === p.id).length}</span></button>)}</div><IconButton label="管理项目" onClick={() => setProjectManager('manage')}><Plus size={15} /></IconButton></div>
          <div className="todo-toolbar"><div className="todo-tabs" role="tablist" aria-label="Todo 状态筛选">{todoTabs.map(([id, label]) => <button role="tab" aria-selected={filter === id} className={filter === id ? 'active' : ''} key={id} onClick={() => setFilter(id)}>{label}<span>{counts[id]}</span></button>)}</div><div className="todo-search"><MagnifyingGlass size={14} /><input ref={searchRef} aria-label="搜索 Todo" placeholder="搜索 Todo…" value={query} onChange={e => setQuery(e.target.value)} />{query && <IconButton label="清空 Todo 搜索" onClick={() => setQuery('')}><X size={12} /></IconButton>}<kbd>Ctrl K</kbd></div><Select label="筛选 Todo 优先级" value={priority} onChange={setPriority} className="priority-filter" variant="compact" align="end" icon={<Flag size={12} />} options={[{ value: 'all', label: '优先级', icon: <Flag size={13} /> }, ...Object.entries(priorities).map(([value, item]) => ({ value, label: item.label, icon: <Flag size={13} className={item.color} /> }))]} /></div>
          <div className="todo-list">{visible.length ? projects.map(p => {
            const items = visible.filter(t => projectFor(t.project, projects).id === p.id);
            if (!items.length || (selectedProject !== 'all' && selectedProject !== p.id)) return null;
            return <section className="project-todo-group" key={p.id}><div className="project-todo-heading"><button className="project-fold" aria-label={`${collapsedProjects[p.id] ? '展开' : '折叠'}项目：${p.name}`} aria-expanded={!collapsedProjects[p.id]} onClick={() => setCollapsedProjects(value => ({ ...value, [p.id]: !value[p.id] }))}><CaretDown size={12} className={collapsedProjects[p.id] ? 'rotated' : ''} /><FolderSimple size={15} style={{ color: p.color }} /><strong>{p.name}</strong><span>{items.length}</span></button><div className="project-heading-metadata"><MetadataBadges deadline={p.deadline} tags={p.tags} today={today} limit={2} /></div><IconButton label={`编辑项目：${p.name}`} onClick={() => setProjectManager(p.id)}><PencilSimple size={13} /></IconButton><IconButton label={`在${p.name}中新建 Todo`} onClick={() => setEditor({ createIn: p.id })}><Plus size={13} /></IconButton></div>
              {!collapsedProjects[p.id] && <TodoProjectRows items={items} project={p} today={today} onEdit={setEditor}
                onStatusChange={changeTodoStatus} onReorder={reorderTodos} linkedSessionsByTodo={linkedSessionsByTodo}
                sessionsLoading={monitor.loading} onViewSessions={viewTodoSessions} />}
            </section>;
          }) : <EmptyState icon={query ? MagnifyingGlass : FolderSimple} title={query || priority !== 'all' ? '没有匹配的 Todo' : selectedProject === 'all' ? '还没有 Todo' : `「${projectFor(selectedProject, projects).name}」还没有 Todo`} description={query || priority !== 'all' ? '试试其他关键词或优先级。' : '点击新建，或在下方快速添加。未指定项目会归入默认项目。'} />}</div>
          <form className="quick-todo" onSubmit={e => { e.preventDefault(); if (quickTodo.trim()) { saveTodo({ title: quickTodo.trim(), description: '', status: 'todo', priority: 'medium', project: selectedProject === 'all' ? 'default' : selectedProject }); setQuickTodo(''); } }}><Plus size={16} /><input aria-label="快速添加 Todo" placeholder={`添加 Todo 到${selectedProject === 'all' ? '默认项目' : projectFor(selectedProject, projects).name}，按 Enter 保存`} value={quickTodo} onChange={e => setQuickTodo(e.target.value)} maxLength={160} /><button type="submit" aria-label="保存快速 Todo" disabled={!quickTodo.trim()}><Check size={15} /></button></form>
        </section>
        <div className={`ideas-divider ${ideasCollapsed ? 'collapsed' : ''}`} role="separator" aria-label="调整想法区域高度" aria-orientation="horizontal" aria-valuemin={190} aria-valuemax={380} aria-valuenow={ideasHeight} tabIndex={ideasCollapsed ? -1 : 0} onKeyDown={e => { if (['ArrowUp', 'ArrowDown'].includes(e.key)) { e.preventDefault(); setHeight(ideasHeight + (e.key === 'ArrowUp' ? 20 : -20)); } }} onPointerDown={e => { if (ideasCollapsed) return; resizeRef.current = { y: e.clientY, height: ideasHeight }; e.currentTarget.setPointerCapture(e.pointerId); }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId) && resizeRef.current) setHeight(resizeRef.current.height + resizeRef.current.y - e.clientY); }} onPointerUp={e => { if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId); resizeRef.current = null; }}><span /></div>
        <div className="ideas-slot" style={{ height: ideasCollapsed ? 47 : ideasHeight }}><IdeasPanel ideas={ideas} onChange={setIdeas} onNotify={notify} collapsed={ideasCollapsed} onToggle={() => setIdeasCollapsed(!ideasCollapsed)} /></div>
        </>}
        <footer className={`workspace-footer ${storageError ? 'amber' : ''}`}><span><span className="local-dot" />{storageError ? '本地存储不可用，请保留当前页面' : '已保存'}</span></footer>
      </main>
    </div>
    {monitorOpen && <button className="monitor-scrim" aria-label="关闭监控抽屉" onClick={() => setMonitorOpen(false)} />}
    <div className={`monitor-shell ${activeFeature === 'fuel' ? 'fuel-mode' : ''}`} id="agent-monitor-pane" role={monitorOpen ? 'dialog' : undefined} aria-modal={monitorOpen ? true : undefined} aria-label={monitorOpen ? (activeFeature === 'fuel' ? '能耗助手抽屉' : 'Agent 监控抽屉') : undefined}>
      <div className="monitor-drawer-close"><IconButton label={activeFeature === 'fuel' ? '关闭能耗助手' : '关闭 Agent 监控'} onClick={() => setMonitorOpen(false)}><X size={18} /></IconButton></div>
      <div className="monitor-resizer" role="separator" aria-label="调整 Agent 监控宽度" aria-controls="agent-monitor-pane" aria-orientation="vertical" aria-valuemin={monitorLayout.min} aria-valuemax={monitorLayout.max} aria-valuenow={monitorWidth} aria-valuetext={`${monitorWidth} 像素`} tabIndex={0} title="拖动调整宽度，双击恢复默认" onDoubleClick={() => setPreferredMonitorWidth(null)} onKeyDown={event => {
        if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
        event.preventDefault();
        setMonitorWidth(event.key === 'Home' ? monitorLayout.min : event.key === 'End' ? monitorLayout.max : monitorWidth + (event.key === 'ArrowLeft' ? 20 : -20));
      }} onPointerDown={event => {
        if (event.button !== 0) return;
        event.preventDefault(); event.currentTarget.focus();
        monitorResizeRef.current = { pointerId: event.pointerId, x: event.clientX, width: monitorWidth };
        event.currentTarget.setPointerCapture(event.pointerId); setMonitorResizing(true);
      }} onPointerMove={event => {
        const start = monitorResizeRef.current;
        if (start?.pointerId === event.pointerId) setMonitorWidth(start.width + start.x - event.clientX);
      }} onPointerUp={stopMonitorResize} onPointerCancel={stopMonitorResize} onLostPointerCapture={() => { monitorResizeRef.current = null; setMonitorResizing(false); }} />
      <AgentMonitor monitor={monitor} onNotify={notify} todoChoices={todoChoices} linkedTodoBySession={linkedTodoBySession}
        onLinkTodo={linkTodoSession} onUnlinkTodo={unlinkTodoSession} onOpenSession={openSession} />
      <FuelAgentPanel vehicle={fuel.vehicles.find(item => item.id === fuel.selectedVehicle) || null} records={fuel.records}
        config={agentConfig} onOpenSettings={() => { setSettings(true); setAgentModels(null); setAgentForm(agentConfig || { baseUrl: '', apiKey: '', model: '' }); }}
        onSaveRecord={fuel.saveRecord} onNotify={notify} />
    </div>
    {viewedTodo && <TodoSessionsDialog title={viewedTodo.title} items={linkedSessionsByTodo.get(viewedTodo.id) || []}
      loading={monitor.loading} onOpenSession={openSession} onClose={() => setViewedTodo(null)} />}
    {selectedConversation && <ConversationDialog session={selectedConversation} onClose={() => setConversation(null)} onNotify={notify} />}
    {editor && <TodoDialog projects={projects} tagSuggestions={tagSuggestions} defaultProject={editor?.createIn || (selectedProject === 'all' ? 'default' : selectedProject)} task={editor === 'new' || editor?.createIn ? null : editor} linkedSessions={todoSessionLinks.filter(link => link.todoId === editor?.id)} onUnlinkSession={unlinkTodoSession} onClose={() => setEditor(null)} onSave={saveTodo} onDelete={deleteTodo} />}
    {projectManager && <ProjectDialog projects={projects} todos={todos} initialProjectId={projectManager === 'manage' ? null : projectManager} tagSuggestions={tagSuggestions} today={today} onUpdate={updateProject} onCreate={createProject} onDelete={deleteProject} onSelect={chooseProject} onClose={() => setProjectManager(null)} />}
    {settings && <Modal title="设置" onClose={() => setSettings(false)}>
      <div className="about-copy">
        <div className="readonly-explanation"><Pulse size={18} /><span>Agent 监控只读显示本地客户端会话。</span></div>
      </div>
      <div className="settings-agent">
        <span className="field-label">能耗助手 API <small>OpenAI 兼容 · Key 仅存本地</small></span>
        <input className="form-input" aria-label="API Base URL" placeholder="Base URL，如 https://api.deepseek.com/v1" value={agentForm.baseUrl} onChange={e => setAgentForm({ ...agentForm, baseUrl: e.target.value })} />
        <input className="form-input" aria-label="API Key" type="password" placeholder="API Key" value={agentForm.apiKey} onChange={e => setAgentForm({ ...agentForm, apiKey: e.target.value })} autoComplete="off" />
        <span className="field-label">模型名</span>
        {agentModels?.length ? <div className="settings-model-row">
          <Select label="模型名" value={agentForm.model} onChange={value => setAgentForm({ ...agentForm, model: value })} className="settings-model-select" options={[...new Set([agentForm.model, ...agentModels])].filter(Boolean).map(id => ({ value: id, label: id }))} />
          <IconButton label="重新拉取模型列表" disabled={agentModelsLoading} onClick={loadModels}><ArrowsClockwise size={14} /></IconButton>
          <button type="button" className="text-button muted" onClick={() => setAgentModels(null)}>手动输入</button>
        </div> : <div className="settings-model-row">
          <input className="form-input" aria-label="模型名" placeholder="模型名，如 deepseek-chat" value={agentForm.model} onChange={e => setAgentForm({ ...agentForm, model: e.target.value })} />
          <button type="button" className="button secondary" disabled={agentModelsLoading || !agentForm.baseUrl.trim() || !agentForm.apiKey.trim()} onClick={loadModels}>{agentModelsLoading ? '获取中…' : '获取列表'}</button>
        </div>}
        <div className="settings-actions">
          <button type="button" className="button secondary" disabled={agentTesting} onClick={testAgent}>{agentTesting ? '测试中…' : '测试连接'}</button>
          <button type="button" className="button primary" onClick={saveAgent}>保存配置</button>
        </div>
      </div>
      <div className="settings-row">
        <span><strong>清空 Todo 数据</strong><small id="clear-todo-scope">删除全部 Todo 和自建项目，重置默认项目的日期与标签。想法会保留。</small></span>
        {clearTodoConfirm
          ? <div className="settings-actions">
            <button type="button" className="button secondary" onClick={() => setClearTodoConfirm(false)}>取消</button>
            <button type="button" className="button secondary red" aria-describedby="clear-todo-scope" onClick={clearTodos}>确认清空</button>
          </div>
          : <button type="button" className="button secondary" aria-describedby="clear-todo-scope" onClick={() => setClearTodoConfirm(true)}>清空数据</button>}
      </div>
      <div className="settings-row">
        <span><strong>清空油耗数据</strong><small id="clear-fuel-scope">删除全部车辆和加油/充电记录。Todo 与想法会保留。</small></span>
        {clearFuelConfirm
          ? <div className="settings-actions">
            <button type="button" className="button secondary" onClick={() => setClearFuelConfirm(false)}>取消</button>
            <button type="button" className="button secondary red" aria-describedby="clear-fuel-scope" onClick={async () => { if (await fuel.clearAll()) { setClearFuelConfirm(false); setSettings(false); notify('油耗数据已清空'); } }}>确认清空</button>
          </div>
          : <button type="button" className="button secondary" aria-describedby="clear-fuel-scope" onClick={() => setClearFuelConfirm(true)}>清空数据</button>}
      </div>
      <div className="shortcut-hints"><span>新建 Todo<kbd>N</kbd></span><span>搜索 Todo<kbd>Ctrl K</kbd></span><span>保存想法<kbd>Ctrl Enter</kbd></span></div>
    </Modal>}
    {toast && <Toast text={toast} onClose={() => setToast('')} />}
  </div>;
}

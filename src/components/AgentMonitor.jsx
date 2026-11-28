import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, ArrowsClockwise, CalendarBlank, CaretDown, Clock, Copy, Eye, FolderOpen, FolderSimple, Hand, Info, LinkSimple, Pulse, Sparkle } from '@phosphor-icons/react';
import { activityTime, clientProjectFor, clientProjectsFor, elapsedText, formatCredits, formatMonitorPath, formatTokens, groupIsCollapsed, hasRecordedUsage, metricText, monitorAgents, monitorDateRange, monitorDay, monitorPeriodLabel, monitorPeriodOptions, sessionsForPeriod, sessionsWithAgentUsage, sessionStates, tokenUsageFor, usageMetricFor, usageText } from '../monitor-data';
import { AgentIcon, EmptyState, IconButton, Modal, StatusIcon } from './Ui';
import { Select } from './Select';
import { DeadlineField } from './DeadlineField';
import { SessionTranscript } from './SessionTranscript';
import { SessionTodoDialog, SessionTodoMenu } from './SessionTodoLink';
import { explorerPath } from '../../desktop/windows-path.mjs';
import { conversationAppTargets } from '../../desktop/monitor/conversation-link.mjs';
import { loadMonitorView, MONITOR_VIEW_STORAGE } from '../monitor-layout';

const sourceLabel = (source, sessions, period) => source.status === 'reading' ? '读取中' : source.status === 'missing' ? '未发现数据' : source.status === 'error' ? '读取失败' : `${period === 'today' ? '今日 ' : ''}${sessions.length} 对话${source.status === 'partial' ? ' · 部分异常' : ''}`;
const activeStatus = status => ['running', 'active'].includes(status);
const usageSummaryText = sessions => { const metric = metricText(usageMetricFor(sessions)); return `${metric.value}${metric.unit ? ` ${metric.unit}` : ''}`; };
const sessionsPerPage = 40;

function FlatSessionList({ sessions, renderCard }) {
  const [limit, setLimit] = useState(sessionsPerPage);
  return <section className="session-flat-list" aria-label="会话列表">
    {sessions.slice(0, limit).map(session => renderCard(session, true))}
    {sessions.length > limit && <button type="button" className="monitor-show-more" onClick={() => setLimit(value => value + sessionsPerPage)}>显示更多会话（剩余 {sessions.length - limit} 条）</button>}
  </section>;
}

function ExplorerPath({ value, kind = 'directory', missing = '未记录', label, compact = false, iconOnly = false, onNotify }) {
  const display = formatMonitorPath(value);
  const action = kind === 'file' ? '在资源管理器中定位文件' : '在资源管理器中打开目录';
  const bridge = window.orbitMonitor;
  if (!bridge?.openLocation || !explorerPath(value)) return iconOnly ? null : <code title={display || undefined}>{label || display || missing}</code>;

  const open = async () => {
    try {
      const result = await bridge.openLocation(value, kind);
      if (result === 'opened') return;
      if (result === 'missing') return onNotify(kind === 'file' ? '找不到这个文件' : '找不到这个目录');
      if (result === 'unavailable') return onNotify('此路径已不可用，请刷新监控');
    } catch { /* The desktop bridge can close during the request. */ }
    onNotify('无法在资源管理器中打开此路径');
  };
  const title = `${action}\n${display}`;
  if (iconOnly) return <IconButton className="source-folder-button" label={title} onClick={open}><FolderOpen size={13} /></IconButton>;
  return <button type="button" className={`explorer-path${compact ? ' compact' : ''}`} title={title} aria-label={`${action}：${display}`} onClick={open}>
    {label ? <span>{label}</span> : <code>{display}</code>}<ArrowUpRight aria-hidden="true" size={11} />
  </button>;
}

async function openConversationInApp(sessionId, target, onNotify) {
  const appName = target.name;
  try {
    const result = await window.orbitMonitor.openConversation(sessionId, target.id);
    if (result === 'opened') return;
    if (result === 'missing') return onNotify(`系统找不到能打开此链接的 ${appName}`);
    if (result === 'unavailable') return onNotify('会话链接已不可用，请刷新监控');
  } catch { /* The desktop bridge can close during the request. */ }
  onNotify(`暂时无法在 ${appName} 中打开会话`);
}

function SessionOpenApp({ sessionId, targets, onNotify }) {
  if (targets.length === 1) {
    const target = targets[0];
    return <IconButton className="session-open-app" label={`在 ${target.name} 中打开会话`} onClick={() => openConversationInApp(sessionId, target, onNotify)}><ArrowUpRight size={14} /></IconButton>;
  }
  return <Select
    className="session-open-app session-open-app-picker"
    label="在客户端中打开会话"
    variant="quiet"
    value={null}
    onChange={id => openConversationInApp(sessionId, targets.find(target => target.id === id), onNotify)}
    options={targets.map(target => ({ value: target.id, label: target.name }))}
    icon={<ArrowUpRight size={14} />}
    align="end"
    menuMinWidth={136}
  />;
}

function MonitorRangeDialog({ initial, day, onApply, onClose }) {
  const [start, setStart] = useState(initial?.start || day);
  const [end, setEnd] = useState(initial?.end || day);
  const range = monitorDateRange('custom', day, { start, end });
  return <Modal title="自定义日期范围" className="monitor-range-dialog" onClose={onClose}>
    <form onSubmit={event => { event.preventDefault(); if (range) onApply(range); }}>
      <div className="monitor-range-fields">
        <DeadlineField label="开始日期" placeholder="选择开始日期" value={start} onChange={setStart} required />
        <DeadlineField label="结束日期" placeholder="选择结束日期" value={end} onChange={setEnd} required />
      </div>
      {start && end && !range && <p className="monitor-range-error red" role="alert">结束日期须晚于或等于开始日期</p>}
      <div className="modal-footer"><div><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary" disabled={!range}>应用</button></div></div>
    </form>
  </Modal>;
}

export function AgentMonitor({ monitor, onNotify, todoChoices, linkedTodoBySession, onLinkTodo, onUnlinkTodo, onOpenSession, className = '' }) {
  const [view, setView] = useState(loadMonitorView);
  const [period, setPeriod] = useState('today');
  const [customRange, setCustomRange] = useState(null);
  const [choosingRange, setChoosingRange] = useState(false);
  const [filter, setFilter] = useState('all');
  const [includeUnmetered, setIncludeUnmetered] = useState(false);
  const [selectedProject, setSelectedProject] = useState('all');
  const [collapsedAgents, setCollapsedAgents] = useState({});
  const [collapsedProjects, setCollapsedProjects] = useState({});
  const [expandedProjects, setExpandedProjects] = useState({});
  const [lastViewed, setLastViewed] = useState(null);
  const [openSource, setOpenSource] = useState(null);
  const [todoMenu, setTodoMenu] = useState(null);
  const [todoPicker, setTodoPicker] = useState(null);
  const day = monitor.day || monitorDay(Date.now());
  const dateSessions = useMemo(() => sessionsForPeriod(monitor.sessions, period, day, customRange), [monitor.sessions, period, day, customRange]);
  const periodSessions = useMemo(() => includeUnmetered ? dateSessions : sessionsWithAgentUsage(dateSessions), [dateSessions, includeUnmetered]);
  const filterUsage = list => includeUnmetered ? list : sessionsWithAgentUsage(list);
  const projects = useMemo(() => clientProjectsFor(periodSessions), [periodSessions]);
  useEffect(() => {
    if (!monitor.loading && selectedProject !== 'all' && !projects.some(p => p.id === selectedProject)) setSelectedProject('all');
  }, [monitor.loading, selectedProject, projects]);
  const applyPeriod = value => {
    setPeriod(value);
    setSelectedProject('all');
    setFilter('all');
    setCollapsedAgents({});
    setCollapsedProjects({});
    setExpandedProjects({});
  };
  const scoped = filterUsage(periodSessions.filter(s => selectedProject === 'all' || clientProjectFor(s).id === selectedProject));
  const runningSessions = filterUsage(scoped.filter(s => activeStatus(s.status)));
  const attentionSessions = filterUsage(scoped.filter(s => ['waiting', 'error'].includes(s.status)));
  const running = runningSessions.length;
  const attention = attentionSessions.length;
  const sessions = filter === 'all' ? scoped : filter === 'attention' ? attentionSessions : runningSessions;
  const relevantSources = selectedProject === 'all' ? monitor.sources.filter(source => periodSessions.some(session => session.agent === source.id)) : monitor.sources.filter(source => source.id === projects.find(p => p.id === selectedProject)?.agent);
  const checkedSources = relevantSources.length ? relevantSources : monitor.sources;
  const visibleSources = monitor.sources.filter(source => sessions.some(session => session.agent === source.id));
  const unavailable = !monitor.desktop || (monitor.loading && !monitor.sessions.length) || (checkedSources.length > 0 && checkedSources.every(source => ['missing', 'error', 'reading'].includes(source.status)));
  const usage = tokenUsageFor(sessions);
  if (unavailable) { usage.total = null; usage.input = null; usage.output = null; }
  if (relevantSources.some(source => ['missing', 'error', 'partial'].includes(source.status))) { usage.partial = true; usage.inputPartial = true; usage.outputPartial = true; }
  const summaryMetric = unavailable ? { kind: 'none', usage } : usageMetricFor(sessions);
  const summary = metricText(summaryMetric);
  if (summaryMetric.kind === 'tokens') summary.value = usageText(usage);
  const summaryUnit = summaryMetric.kind === 'credits' ? '积分' : summaryMetric.kind === 'turns' ? '对话轮数' : 'Tokens';
  const selectedSource = visibleSources.find(source => source.id === openSource);
  const activeProject = projects.find(project => project.id === selectedProject);
  const refresh = async () => { const result = await monitor.refresh(); onNotify(result && !result.error ? '本地会话已更新' : '暂时无法读取，请检查数据来源'); };
  const openTodoMenu = (event, session, keyboard = false) => {
    event.preventDefault();
    event.stopPropagation();
    const trigger = event.currentTarget.querySelector('.session-card-details');
    const anchor = trigger.getBoundingClientRect();
    setTodoMenu({ session, trigger, x: keyboard ? anchor.left + 12 : event.clientX, y: keyboard ? anchor.top + 16 : event.clientY });
  };
  const dismissTodoMenu = restoreFocus => {
    if (restoreFocus && todoMenu?.trigger.isConnected) todoMenu.trigger.focus({ preventScroll: true });
    setTodoMenu(null);
  };
  const chooseView = next => {
    setView(next);
    try { localStorage.setItem(MONITOR_VIEW_STORAGE, next); } catch { /* View choice is optional. */ }
  };
  const renderSessionCard = (session, showOrigin = false) => {
    const state = sessionStates[session.status] || sessionStates.unknown;
    const appTargets = window.orbitMonitor?.openConversation ? conversationAppTargets(session) : [];
    const linkedTodo = linkedTodoBySession.get(session.id);
    const source = session.sourceLabel || monitorAgents.find(agent => agent.id === session.agent)?.name || session.agent;
    const projectName = showOrigin ? clientProjectFor(session).name : '';
    const metric = metricText(usageMetricFor([session]));

    return <article key={session.id} className={`session-card state-${session.status} ${lastViewed === session.id ? 'last-viewed' : ''} ${appTargets.length ? 'has-app-link' : ''}`}
      onContextMenu={event => openTodoMenu(event, session)}
      onKeyDown={event => { if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) openTodoMenu(event, session, true); }}>
      <button type="button" className="session-card-details" onClick={() => { setLastViewed(session.id); onOpenSession(session); }} aria-label={`查看 ${source} 的对话日志：${session.title}`} aria-keyshortcuts="Shift+F10" aria-haspopup="menu" aria-expanded={todoMenu?.session.id === session.id}>
        <span className="session-state-line">
          <span className={`session-state ${state.color}`} title={session.statusReason}><StatusIcon status={session.status} size={12} />{state.label}</span>
          <span title={session.updatedAt || '未记录时间'}>{activityTime(session.updatedAt)}</span>
        </span>
        <span className="session-card-title" title={session.title}>{session.title}</span>
        {showOrigin && <span className="session-card-origin" title={`${source} · ${projectName}`}><AgentIcon agent={session.agent} size={13} /><strong>{source}</strong><span>{projectName}</span></span>}
        <span className="session-card-latest" title={session.latest}>{session.latest}</span>
        <span className="session-card-footer">
          <span><Clock size={11} />{elapsedText(session)}</span>
          <span className="session-token-count" title={session.usageBasis}><Sparkle size={11} /><strong>{metric.value}</strong>{metric.unit}</span>
          {linkedTodo && <span className="session-linked-todo" title={`已关联 Todo：${linkedTodo.title}`}><LinkSimple size={11} /><span>{linkedTodo.title}</span></span>}
          <span className="session-log-link">查看日志</span>
        </span>
      </button>
      {appTargets.length > 0 && <SessionOpenApp sessionId={session.id} targets={appTargets} onNotify={onNotify} />}
    </article>;
  };
  const scrollKey = JSON.stringify([view, period, period === 'custom' ? customRange : null, selectedProject, filter, includeUnmetered]);
  const periodLabel = monitorPeriodLabel(period, customRange);
  return <aside className={`agent-monitor ${className}`} aria-label="Agent 监控">
    <header className="monitor-heading"><div><Pulse size={19} /><h2>Agent 监控</h2><span className="readonly-tag"><Eye size={10} />只读</span></div><IconButton label="刷新 Agent 监控" disabled={!monitor.desktop || monitor.refreshing || monitor.loading} onClick={refresh}><ArrowsClockwise size={16} className={monitor.refreshing || monitor.loading ? 'spin' : ''} /></IconButton></header>
    <div className="monitor-summary" aria-label="当前筛选监控摘要" title={`已读取范围内，${usage.reported}/${sessions.length} 条对话有用量记录；≥ 表示部分用量未记录`}>
      <div className="usage-total"><span><Sparkle size={13} />{periodLabel} {summaryUnit}</span><strong>{summary.value}</strong>{summaryMetric.kind === 'tokens' && usage.partial && <small className="usage-coverage">{usage.unknown ? `${usage.unknown} 条未记录用量` : '部分用量未记录'}</small>}</div>
      <div className="monitor-summary-meta"><div className="monitor-overview"><span><span className="live-dot" /><strong>{running}</strong>活跃</span><span><Hand size={12} className="amber" /><strong>{attention}</strong>需关注</span></div>{summaryMetric.kind === 'tokens' && <dl className="usage-breakdown"><div><dt>输入</dt><dd>{usageText(usage, 'input')}</dd></div><div><dt>输出</dt><dd>{usageText(usage, 'output')}</dd></div></dl>}</div>
    </div>
    <div className="monitor-filter-row"><div className="monitor-project-context"><Select label="筛选 Agent 项目" variant="quiet" value={selectedProject} onChange={value => { setSelectedProject(value); setFilter('all'); }} icon={<FolderSimple size={13} />} menuMinWidth={270} options={[{ value: 'all', label: '全部客户端项目', icon: <FolderSimple size={14} /> }, ...projects.map(project => ({ value: project.id, label: `${monitorAgents.find(a => a.id === project.agent)?.name} / ${project.name}`, description: project.directory, icon: <AgentIcon agent={project.agent} size={14} /> }))]} /></div>
      {activeProject && <ExplorerPath value={activeProject.directoryPath} iconOnly onNotify={onNotify} />}
      {(includeUnmetered || dateSessions.some(session => !hasRecordedUsage([session]))) && <button type="button" className="monitor-unmetered" aria-pressed={includeUnmetered}
        title="显示没有可核实用量的会话" onClick={() => setIncludeUnmetered(value => !value)}>含无用量</button>}
      <Select label="监控时间范围" className="monitor-period" variant="quiet" value={period} onChange={value => value === 'custom' ? setChoosingRange(true) : applyPeriod(value)} icon={<CalendarBlank size={13} />} align="end" menuMinWidth={140} options={monitorPeriodOptions} />
    </div>
    <div className="monitor-toolbar">
      <div className="monitor-tabs" role="tablist" aria-label="对话监控筛选">{[['all', '全部对话', scoped.length], ['running', '活跃', running], ['attention', '需关注', attention]].map(([id, label, count]) => <button type="button" role="tab" aria-selected={filter === id} key={id} className={filter === id ? 'active' : ''} onClick={() => setFilter(id)}>{label}<span>{count}</span></button>)}</div>
      <div className="monitor-view-switch" role="group" aria-label="会话显示方式">
        <button type="button" aria-pressed={view === 'grouped'} onClick={() => chooseView('grouped')}>分组</button>
        <button type="button" aria-pressed={view === 'list'} onClick={() => chooseView('list')}>列表</button>
      </div>
    </div>
    <div className="monitor-scroll" key={scrollKey}>{view === 'list' ? <FlatSessionList sessions={sessions} renderCard={renderSessionCard} /> : monitorAgents.map(agent => {
      const agentSessions = sessions.filter(s => s.agent === agent.id);
      const agentProjects = projects.filter(p => agentSessions.some(s => clientProjectFor(s).id === p.id));
      const agentCollapsed = groupIsCollapsed(collapsedAgents, agent.id);
      if (!agentSessions.length) return null;
      return <section className="agent-group" key={agent.id} aria-label={`${agent.name} 客户端`}>
        <button className="agent-group-heading" aria-label={`${agentCollapsed ? '展开' : '折叠'}客户端：${agent.name}`} aria-expanded={!agentCollapsed} onClick={() => setCollapsedAgents(value => ({ ...value, [agent.id]: !groupIsCollapsed(value, agent.id) }))}><AgentIcon agent={agent.id} size={16} /><strong>{agent.name}</strong><span className="agent-group-meta"><span>{agentProjects.length} 项目 · {agentSessions.length} 对话</span><small>{usageSummaryText(agentSessions)}</small></span><CaretDown size={11} className={agentCollapsed ? 'rotated' : ''} /></button>
        {!agentCollapsed && <div className="agent-project-list">{agentProjects.map(project => {
          const items = agentSessions.filter(s => clientProjectFor(s).id === project.id);
          const visible = expandedProjects[project.id] ? items : items.slice(0, 8);
          const projectCollapsed = groupIsCollapsed(collapsedProjects, project.id);
          return <section className="monitor-project" key={project.id}>
            <div className="monitor-project-heading">
              <div className="native-project-name">
                <button type="button" className="monitor-project-toggle" title={project.name} aria-label={`${projectCollapsed ? '展开' : '折叠'}客户端项目：${agent.name} / ${project.name}`} aria-expanded={!projectCollapsed} onClick={() => setCollapsedProjects(value => ({ ...value, [project.id]: !groupIsCollapsed(value, project.id) }))}>
                  <CaretDown size={11} className={projectCollapsed ? 'rotated' : ''} /><FolderSimple size={14} /><strong>{project.name}</strong>
                </button>
                {project.directory && <div className="monitor-project-path"><ExplorerPath value={project.directoryPath} compact onNotify={onNotify} /></div>}
              </div>
              <span className="monitor-project-meta"><span>{items.length} 对话</span><small>{usageSummaryText(items)}</small></span>
            </div>
            {!projectCollapsed && <div className="agent-session-list">{visible.map(session => renderSessionCard(session))}{items.length > 8 && <button className="monitor-show-more" onClick={() => setExpandedProjects(value => ({ ...value, [project.id]: !value[project.id] }))}>{expandedProjects[project.id] ? '收起较早对话' : `查看其余 ${items.length - visible.length} 条对话`}</button>}</div>}
          </section>;
        })}</div>}
      </section>;
    })}{!sessions.length && <EmptyState icon={FolderSimple} title={monitor.loading ? '正在读取本地会话' : !monitor.desktop ? '在桌面客户端查看监控' : monitor.error ? '监控读取失败' : period === 'today' ? '今日暂无匹配对话' : '暂无匹配对话'} description={monitor.loading ? monitor.progress ? `${monitorAgents.find(agent => agent.id === monitor.progress.agent)?.name || 'Agent'} ${monitor.progress.completed}/${monitor.progress.total}` : '首次读取可能需要一点时间。' : !monitor.desktop ? '网页预览不读取本机客户端文件。' : monitor.error || '切换项目或状态，或检查下方数据来源。'} />}</div>
    <footer className="monitor-footer">
      {visibleSources.length > 0 && <div className="monitor-source-list">{visibleSources.map(source => {
        const roots = [...new Set(source.roots || [source.root])].filter(Boolean);
        const locations = roots.filter(explorerPath);
        const tooltip = [...roots.map(formatMonitorPath), ...source.errors, source.malformed || source.oversized ? `未解析 ${source.malformed || 0} 条损坏、${source.oversized || 0} 条超大记录` : ''].filter(Boolean).join('\n');
        return <div key={source.id} title={tooltip}>
          <AgentIcon agent={source.id} size={12} /><span>{source.name}</span>
          <small className={['error', 'partial'].includes(source.status) ? 'amber' : ''}>{sourceLabel(source, sessions.filter(session => session.agent === source.id), period)}</small>
          {locations.length > 1 && window.orbitMonitor?.openLocation
            ? <IconButton className="source-folder-button" label={`查看 ${source.name} 的来源目录`} onClick={() => setOpenSource(source.id)}><FolderOpen size={13} /></IconButton>
            : <ExplorerPath value={locations[0]} iconOnly onNotify={onNotify} />}
        </div>;
      })}</div>}
      <div className="monitor-refresh-line"><Info size={12} /><span>{monitor.desktop ? '本地只读 · 每 3 秒更新' : '桌面版可读取本机日志'}</span><time dateTime={monitor.readAt || undefined} title={monitor.readAt || undefined}>{monitor.readAt ? `更新于 ${activityTime(monitor.readAt)}` : monitor.loading ? '正在读取' : '未连接'}</time></div>
    </footer>
    {selectedSource && <Modal title={`${selectedSource.name} 来源目录`} onClose={() => setOpenSource(null)}>
      <div className="monitor-source-paths">{[...new Set(selectedSource.roots || [selectedSource.root])].filter(Boolean).map(value => <ExplorerPath key={value} value={value} onNotify={onNotify} />)}</div>
    </Modal>}
    {choosingRange && <MonitorRangeDialog initial={customRange} day={day} onClose={() => setChoosingRange(false)}
      onApply={range => { setCustomRange(range); applyPeriod('custom'); setChoosingRange(false); }} />}
    {todoMenu && <SessionTodoMenu key={todoMenu.session.id} x={todoMenu.x} y={todoMenu.y} linked={Boolean(linkedTodoBySession.get(todoMenu.session.id))}
      onChoose={() => { dismissTodoMenu(true); setTodoPicker(todoMenu.session); }}
      onUnlink={() => { onUnlinkTodo(todoMenu.session.id); dismissTodoMenu(true); }}
      onDismiss={dismissTodoMenu} />}
    {todoPicker && <SessionTodoDialog session={todoPicker} choices={todoChoices} linkedId={linkedTodoBySession.get(todoPicker.id)?.id}
      onChoose={todoId => { if (onLinkTodo(todoPicker, todoId)) setTodoPicker(null); }} onClose={() => setTodoPicker(null)} />}
  </aside>;
}

export function ConversationDialog({ session, onClose, onNotify }) {
  const [showTranscript, setShowTranscript] = useState(false);
  const [openedTranscript, setOpenedTranscript] = useState(false);
  const canReadTranscript = Boolean(window.orbitMonitor?.readTranscript && session.sourcePath && !session.indexOnly && ['codex', 'claude', 'zcode', 'dsh', 'workbuddy', 'kimi', 'minimax', 'qwencode', 'qoder', 'copilot', 'opencode', 'qwenwork', 'cursor'].includes(session.agent));
  const agent = monitorAgents.find(a => a.id === session.agent);
  const project = clientProjectFor(session);
  const state = sessionStates[session.status] || sessionStates.unknown;
  const usage = tokenUsageFor([session]);
  const detailMetric = usageMetricFor([session]);
  const sourcePath = session.indexOnly ? '' : formatMonitorPath(session.sourcePath);
  const copyText = async (value, confirmation) => {
    try { await navigator.clipboard.writeText(value); }
    catch { onNotify('暂时无法复制'); return; }
    onNotify(confirmation);
  };
  const copySourcePath = sourcePath ? () => copyText(sourcePath, '会话路径已复制') : undefined;
  return <Modal title="对话详情" onClose={onClose} className="session-dialog">
    <div className="session-dialog-title"><AgentIcon agent={session.agent} size={23} /><div><h3>{session.title}</h3><span>{agent.name} · {session.model || '模型未记录'}</span></div><span className={`state-pill ${state.color}`}><StatusIcon status={session.status} size={12} />{state.label}</span></div>
    {canReadTranscript && <div className="conversation-view-switch" role="group" aria-label="对话详情视图">
      <button type="button" aria-pressed={!showTranscript} onClick={() => setShowTranscript(false)}>执行记录</button>
      <button type="button" aria-pressed={showTranscript} onClick={() => { setOpenedTranscript(true); setShowTranscript(true); }}>对话</button>
    </div>}
    {canReadTranscript && openedTranscript && <div hidden={!showTranscript}><SessionTranscript key={session.id} sessionId={session.id} onNotify={onNotify} onCopySourcePath={copySourcePath} /></div>}
    <div hidden={canReadTranscript && showTranscript}>
    <p className="monitor-status-note">{session.statusReason}{session.status === 'waiting' ? '，请回到原客户端处理。' : ''}</p>
    <dl className="session-metadata">
      {session.sourceLabel && <div><dt>会话来源</dt><dd>{session.sourceLabel}</dd></div>}
      <div><dt>客户端项目</dt><dd><FolderSimple size={13} /><ExplorerPath value={project.directoryPath} label={project.name} onNotify={onNotify} /></dd></div>
      <div><dt>工作目录</dt><dd><ExplorerPath value={session.workspace} onNotify={onNotify} /></dd></div>
      <div><dt>对话编号</dt><dd><code>{session.nativeId}</code><IconButton label="复制对话编号" onClick={() => copyText(session.nativeId, '对话编号已复制')}><Copy size={13} /></IconButton></dd></div>
      <div><dt>本轮时长</dt><dd>{elapsedText(session)}</dd></div>
      <div><dt>更新时间</dt><dd>{activityTime(session.updatedAt)}</dd></div>
      {detailMetric.kind === 'credits'
        ? <div><dt>{monitorPeriodLabel(session.period || 'all', session.range)} 积分</dt><dd className="detail-token-usage" title={session.usageBasis}><strong>{formatCredits(detailMetric.value)}</strong><span>客户端原生积分记录，不折算 Tokens</span></dd></div>
        : detailMetric.kind === 'turns'
        ? <div><dt>{monitorPeriodLabel(session.period || 'all', session.range)} 对话轮数</dt><dd className="detail-token-usage" title={session.usageBasis}><strong>{detailMetric.value}</strong><span>按本地用户消息或执行开始记录统计</span></dd></div>
        : <div><dt>{monitorPeriodLabel(session.period || 'all', session.range)} Tokens</dt><dd className="detail-token-usage" title={session.usageBasis}><strong>{usage.total === null ? '—' : `${usage.partial ? '≥ ' : ''}${usage.total.toLocaleString('en-US')}`}</strong><span>输入 {formatTokens(session.inputTokens)} · 输出 {formatTokens(session.outputTokens)}</span></dd></div>}
      <div><dt>缓存读取</dt><dd>{formatTokens(session.cachedInputTokens)}</dd></div>
      <div><dt>缓存写入</dt><dd>{formatTokens(session.cacheWriteTokens)}</dd></div>
      <div><dt>来源日志</dt><dd><ExplorerPath value={session.sourcePath} kind="file" missing="日志未在本机找到" onNotify={onNotify} />
        {copySourcePath && <IconButton label="复制会话路径" onClick={copySourcePath}><Copy size={13} /></IconButton>}
      </dd></div>
    </dl>
    <p className="monitor-status-note">{session.usageBasis}{session.subagentCount ? ` · ${session.subagentCount} 个子代理` : ''}{session.warnings?.length ? ` · ${session.warnings.join('；')}` : ''}</p>
    <div className="session-log-heading"><strong>{session.period === 'all' ? '近期执行记录' : `${monitorPeriodLabel(session.period, session.range)}执行记录`}</strong><span>本地日志 · 只读</span></div><div className="session-timeline">{session.logs.length ? session.logs.map((log, i) => <div className="log-event" key={`${log.timestamp}-${i}`}><div className="log-dot" /><div><div><strong>{log.title}</strong><time>{activityTime(log.timestamp)}</time></div>{log.body && <p>{log.body}</p>}</div></div>) : <p className="monitor-status-note">没有可用的执行事件。</p>}</div>
    </div>
    <div className="monitor-dialog-footer"><span><Eye size={12} />执行操作请回到原客户端</span><button className="button secondary" onClick={onClose}>关闭</button></div>
  </Modal>;
}

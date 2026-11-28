import { ArrowUpRight, LinkSimple } from '@phosphor-icons/react';
import { monitorAgents, sessionStates } from '../monitor-data';
import { AgentIcon, Modal, StatusIcon } from './Ui';

const agentName = ({ link, session }) => session?.sourceLabel || monitorAgents.find(agent => agent.id === link.agent)?.name || link.agent;

function LinkedSessionStatus({ session, loading }) {
  if (!session) return <span className="muted">{loading ? '读取中' : '会话暂不可用'}</span>;
  const state = sessionStates[session.status] || sessionStates.unknown;
  return <span className={`todo-linked-status ${state.color}`} title={session.statusReason}>
    <StatusIcon status={session.status} size={11} />{state.label}
  </span>;
}

export function TodoSessionsButton({ items, loading, onClick }) {
  if (!items?.length) return null;
  const single = items.length === 1 ? items[0] : null;
  const running = items.filter(({ session }) => session?.status === 'running').length;
  const unread = items.filter(item => item.unread).length;
  return <button type="button" className="todo-session-button" data-unread={unread > 0 || undefined}
    title={unread ? `${unread} 条会话完成待查看` : '查看关联会话'} aria-haspopup="dialog" onClick={onClick}>
    <LinkSimple size={12} />
    <span>查看会话{single ? '' : ` ${items.length}`}</span>
    {single ? <>
      <span className="todo-session-agent"><AgentIcon agent={single.link.agent} size={11} /><span>{agentName(single)}</span></span>
      <LinkedSessionStatus session={single.session} loading={loading} />
    </> : running > 0 && <span className="green">{running} 运行中</span>}
    {unread > 0 && <span className="todo-session-unread" role="img" aria-label={`${unread} 条会话完成待查看`} />}
  </button>;
}

export function TodoSessionsDialog({ title, items, loading, onOpenSession, onClose }) {
  return <Modal title="关联会话" onClose={onClose}>
    <p className="session-todo-subject" title={title}>{title}</p>
    <ul className="todo-session-list">
      {items.map(item => {
        const { link, session } = item;
        const content = <>
          <AgentIcon agent={link.agent} size={17} />
          <span className="todo-session-list-copy">
            <strong title={session?.title || link.title}>{session?.title || link.title}</strong>
            <small title={session?.latest}>{session?.latest ? `${agentName(item)} · ${session.latest}` : agentName(item)}</small>
          </span>
          <LinkedSessionStatus session={session} loading={loading} />
          {session && <ArrowUpRight size={13} />}
        </>;
        return <li key={link.sessionId}>{session
          ? <button type="button" onClick={() => onOpenSession(session)}>{content}</button>
          : <div>{content}</div>}
        </li>;
      })}
    </ul>
  </Modal>;
}

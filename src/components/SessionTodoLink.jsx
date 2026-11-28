import { useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, LinkSimple, LinkSimpleBreak, MagnifyingGlass } from '@phosphor-icons/react';
import { taskStates } from '../data';
import { Modal, StatusIcon } from './Ui';

export function SessionTodoMenu({ x, y, linked, onChoose, onUnlink, onDismiss }) {
  const menuRef = useRef(null);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;

  useLayoutEffect(() => {
    const menu = menuRef.current;
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(6, Math.min(x, window.innerWidth - width - 6))}px`;
    menu.style.top = `${Math.max(6, Math.min(y, window.innerHeight - height - 6))}px`;
    menu.querySelector('button').focus({ preventScroll: true });

    const outside = event => {
      if (!menu.contains(event.target)) dismissRef.current(false);
    };
    const viewportChanged = () => dismissRef.current(true);
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', viewportChanged);
    window.addEventListener('scroll', viewportChanged, true);
    window.addEventListener('blur', viewportChanged);
    return () => {
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', viewportChanged);
      window.removeEventListener('scroll', viewportChanged, true);
      window.removeEventListener('blur', viewportChanged);
    };
  }, [x, y, linked]);

  const onKeyDown = event => {
    const { key } = event;
    if (key === 'Escape' || key === 'Tab') {
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
    } else if (['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(key)) {
      event.preventDefault();
      const items = [...event.currentTarget.querySelectorAll('button')];
      const active = items.indexOf(document.activeElement);
      const next = key === 'Home' ? 0 : key === 'End' ? items.length - 1 : (active + items.length + (key === 'ArrowDown' ? 1 : -1)) % items.length;
      items[next]?.focus({ preventScroll: true });
    }
  };

  return createPortal(
    <div ref={menuRef} role="menu" aria-label="会话操作" className="session-context-menu" onKeyDown={onKeyDown} onContextMenu={event => event.preventDefault()}>
      <button type="button" role="menuitem" tabIndex={-1} onClick={onChoose}><LinkSimple size={15} />{linked ? '更换关联 Todo' : '关联到 Todo'}</button>
      {linked && <button type="button" role="menuitem" tabIndex={-1} onClick={onUnlink}><LinkSimpleBreak size={15} />解除关联</button>}
    </div>,
    document.body,
  );
}

export function SessionTodoDialog({ session, choices, linkedId, onChoose, onClose }) {
  const [query, setQuery] = useState('');
  const search = query.trim().toLocaleLowerCase();
  const matches = choices.filter(todo => `${todo.title} ${todo.projectName}`.toLocaleLowerCase().includes(search));

  return <Modal title={linkedId ? '更换关联 Todo' : '关联到 Todo'} onClose={onClose} className="session-todo-dialog">
    <p className="session-todo-subject" title={session.title}>{session.title}</p>
    {choices.length > 0 && <label className="session-todo-search"><MagnifyingGlass size={15} /><input aria-label="搜索 Todo 或项目" placeholder="搜索 Todo 或项目…" value={query} onChange={event => setQuery(event.target.value)} /></label>}
    {matches.length > 0 ? <div className="session-todo-options">{matches.map(todo => (
      <button type="button" key={todo.id} className="session-todo-option" aria-current={todo.id === linkedId || undefined} onClick={() => onChoose(todo.id)}>
        <StatusIcon status={todo.status} size={15} />
        <span><strong>{todo.title}</strong><small>{todo.projectName} · {taskStates[todo.status].label}</small></span>
        {todo.id === linkedId && <Check size={15} className="green" aria-hidden="true" />}
      </button>
    ))}</div> : <p className="session-todo-empty">{choices.length ? '没有匹配的 Todo' : '先在工作区新建一个 Todo，再关联此会话。'}</p>}
  </Modal>;
}

import { useEffect, useRef } from 'react';
import { Check, CheckCircle, Circle, Hand, PauseCircle, Pulse, Question, SpinnerGap, StopCircle, WarningCircle, X } from '@phosphor-icons/react';
import codexIcon from '../assets/agents/codex.png';
import codexDarkIcon from '../assets/agents/codex-dark.png';
import claudeIcon from '../assets/agents/claude.ico';
import dshIcon from '../assets/agents/dsh.png';
import antigravityIcon from '../assets/agents/antigravity.png';
import workbuddyIcon from '../assets/agents/workbuddy.svg';
import kimiIcon from '../assets/agents/kimi.png';
import zcodeIcon from '../assets/agents/zcode.png';
import qwenworkIcon from '../assets/agents/qwenwork.ico';
import minimaxIcon from '../assets/agents/minimax.png';
import traeIcon from '../assets/agents/trae.png';
import opencodeIcon from '../assets/agents/opencode.png';
import copilotIcon from '../assets/agents/copilot.png';
import cursorIcon from '../assets/agents/cursor.png';
import qwencodeIcon from '../assets/agents/qwencode.png';
import qoderIcon from '../assets/agents/qoder.png';

const agentIcons = {
  codex: codexIcon, claude: claudeIcon, dsh: dshIcon, antigravity: antigravityIcon,
  workbuddy: workbuddyIcon, kimi: kimiIcon, zcode: zcodeIcon, qwenwork: qwenworkIcon,
  minimax: minimaxIcon, trae: traeIcon, opencode: opencodeIcon, copilot: copilotIcon,
  cursor: cursorIcon, qwencode: qwencodeIcon, qoder: qoderIcon,
};

export function IconButton({ label, children, className = '', ...props }) {
  return <button type="button" className={`icon-button ${className}`} title={label} aria-label={label} {...props}>{children}</button>;
}
export function AgentIcon({ agent, size = 17 }) {
  return <span className={`agent-icon ${agent}`} aria-hidden="true" style={{ width: size, height: size }}>{agentIcons[agent] ? <><img className={agent === 'codex' ? 'agent-icon-light' : ''} src={agentIcons[agent]} width={size} height={size} alt="" />{agent === 'codex' && <img className="agent-icon-dark" src={codexDarkIcon} width={size} height={size} alt="" />}</> : <Question size={size} />}</span>;
}
export function StatusIcon({ status, size = 15 }) {
  if (status === 'parked') return <PauseCircle className="muted" size={size} />;
  const Icon = status === 'running' || status === 'doing' ? SpinnerGap : status === 'active' ? Pulse : status === 'waiting' ? Hand : status === 'error' ? WarningCircle : status === 'done' ? CheckCircle : status === 'unknown' ? Question : status === 'stopped' ? StopCircle : Circle;
  const color = ['running', 'doing', 'active'].includes(status) ? 'green' : status === 'waiting' ? 'amber' : status === 'error' ? 'red' : 'muted';
  return <Icon size={size} className={`${color} ${['running', 'doing'].includes(status) ? 'spin' : ''}`} weight={status === 'done' ? 'fill' : 'regular'} />;
}
export function Modal({ title, eyebrow, children, onClose, className = '' }) {
  const ref = useRef(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement;
    const panel = ref.current;
    (panel.querySelector('input:not(:disabled), textarea:not(:disabled), select:not(:disabled)') || panel.querySelector('button:not(:disabled)'))?.focus();
    const onKey = e => {
      if (e.key === 'Escape') {
        if (document.querySelector('[data-select-popup]') || document.querySelector('[data-image-preview]')) return;
        e.preventDefault(); e.stopPropagation(); closeRef.current();
      }
      if (e.key === 'Tab') {
        const elements = [...panel.querySelectorAll('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), select:not(:disabled), [tabindex="0"]')].filter(e => e.offsetParent !== null);
        const first = elements[0], last = elements[elements.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last?.focus(); }
        if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => { document.removeEventListener('keydown', onKey, true); previous?.focus(); };
  }, []);
  return <div className="modal-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section ref={ref} role="dialog" aria-modal="true" aria-label={title} className={`modal ${className}`}>
      <div className="modal-scroll">
        <header className="modal-heading"><div>{eyebrow && <p className="eyebrow">{eyebrow}</p>}<h2>{title}</h2></div><IconButton label="关闭弹窗" onClick={onClose}><X size={19} /></IconButton></header>
        {children}
      </div>
    </section>
  </div>;
}
export function Toast({ text, onClose }) {
  return <div role="status" className="toast"><CheckCircle size={18} weight="fill" /><span>{text}</span><IconButton label="关闭提示" onClick={onClose}><X size={14} /></IconButton></div>;
}
export function EmptyState({ icon: Icon = Check, title, description }) {
  return <div className="empty-state"><Icon size={27} weight="light" /><h3>{title}</h3>{description && <p>{description}</p>}</div>;
}

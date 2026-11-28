import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CalendarBlank, CaretDown, CaretLeft, CaretRight } from '@phosphor-icons/react';
import { monthDays, normalizeDeadline, shiftDay, shiftMonth, todayKey } from '../todo-metadata';

const weekdays = ['一', '二', '三', '四', '五', '六', '日'];
export function DeadlineField({ value, onChange, label = '截止日期', placeholder = '设置截止日期', required = false }) {
  const id = useId(), trigger = useRef(null), popup = useRef(null);
  const [open, setOpen] = useState(false), [active, setActive] = useState(value || todayKey()), [position, setPosition] = useState(null);
  const today = todayKey(), selected = normalizeDeadline(value), days = monthDays(active);
  const [year, month] = active.split('-').map(Number);
  const close = () => setOpen(false);
  const show = () => { setActive(selected || today); setPosition(null); setOpen(true); };
  const choose = date => { onChange(normalizeDeadline(date)); close(); };
  const move = date => { if (normalizeDeadline(date)) setActive(date); };
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = trigger.current.getBoundingClientRect(), height = popup.current.offsetHeight, width = Math.min(264, window.innerWidth - 16);
      const below = window.innerHeight - rect.bottom - 14, above = rect.top - 14;
      const top = below < height && above > below ? rect.top - height - 6 : rect.bottom + 6;
      setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - width - 8)), top: Math.max(8, Math.min(top, window.innerHeight - height - 8)), width });
    };
    place(); window.addEventListener('resize', place); window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open]);
  useEffect(() => {
    if (!open) return;
    const outside = event => { if (!trigger.current?.contains(event.target) && !popup.current?.contains(event.target)) close(); };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  const onKeyDown = event => {
    if (event.key === 'Tab') { close(); return; }
    if (event.key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (!['Enter', ' ', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown', 'Delete', 'Backspace'].includes(event.key)) return;
    event.preventDefault(); event.stopPropagation();
    if (event.key === 'Delete' || event.key === 'Backspace') { choose(null); return; }
    if (!open) { show(); return; }
    if (event.key === 'Enter' || event.key === ' ') { choose(active); return; }
    if (event.key === 'Home' || event.key === 'End') { const index = days.indexOf(active) % 7; move(shiftDay(active, event.key === 'Home' ? -index : 6 - index)); return; }
    if (event.key === 'PageUp' || event.key === 'PageDown') { move(shiftMonth(active, (event.key === 'PageUp' ? -1 : 1) * (event.shiftKey ? 12 : 1))); return; }
    move(shiftDay(active, { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key]));
  };
  return <div className="deadline-field">
    <span className="field-label" id={`${id}-label`}>{label}{!required && <small>可选</small>}</span>
    <button ref={trigger} type="button" className={`date-field-trigger ${selected ? 'has-date' : ''}`} role="combobox" aria-labelledby={`${id}-label`} aria-required={required || undefined} aria-haspopup="grid" aria-expanded={open} aria-controls={open ? `${id}-calendar` : undefined} aria-activedescendant={open ? `${id}-${active}` : undefined} onClick={() => open ? close() : show()} onKeyDown={onKeyDown} onBlur={event => { if (!popup.current?.contains(event.relatedTarget)) close(); }}><CalendarBlank size={15} /><span>{selected ? selected.replaceAll('-', '/') : placeholder}</span><CaretDown size={12} /></button>
    {open && createPortal(<div ref={popup} className="date-popup" data-select-popup="" style={position || { visibility: 'hidden' }} onMouseDown={event => event.preventDefault()}>
      <div className="date-month-heading"><button type="button" tabIndex={-1} aria-label="上个月" disabled={!normalizeDeadline(shiftMonth(active, -1))} onClick={() => move(shiftMonth(active, -1))}><CaretLeft size={14} /></button><strong>{year} 年 {month} 月</strong><button type="button" tabIndex={-1} aria-label="下个月" disabled={!normalizeDeadline(shiftMonth(active, 1))} onClick={() => move(shiftMonth(active, 1))}><CaretRight size={14} /></button></div>
      <div role="grid" id={`${id}-calendar`} aria-label={`${year} 年 ${month} 月`}><div className="date-weekdays" role="row">{weekdays.map(day => <span key={day} role="columnheader">{day}</span>)}</div>{Array.from({ length: 6 }, (_, week) => <div className="date-week" role="row" key={week}>{days.slice(week * 7, week * 7 + 7).map(day => <button type="button" tabIndex={-1} role="gridcell" id={`${id}-${day}`} key={day} aria-label={day} aria-selected={day === selected} aria-current={day === today ? 'date' : undefined} disabled={!normalizeDeadline(day)} data-outside={day.slice(0, 7) !== active.slice(0, 7) || undefined} data-active={day === active || undefined} onClick={() => choose(day)}>{Number(day.split('-').at(-1))}</button>)}</div>)}</div>
      <div className="date-shortcuts"><button type="button" tabIndex={-1} onClick={() => choose(today)}>今天</button><button type="button" tabIndex={-1} onClick={() => choose(shiftDay(today, 1))}>明天</button><button type="button" tabIndex={-1} onClick={() => choose(null)}>清除日期</button></div>
    </div>, document.body)}
  </div>;
}

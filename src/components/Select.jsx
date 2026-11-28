import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { CaretDown, Check } from '@phosphor-icons/react';

// Select-only combobox: focus stays on the trigger while the listbox is portalled
// outside scrolling panels. Each caller still owns its independent value.
export function Select({ label, value, onChange, options, icon, variant = 'field', className = '', align = 'start', menuMinWidth = 180, disabled = false }) {
  const id = useId();
  const triggerRef = useRef(null);
  const menuRef = useRef(null);
  const searchRef = useRef('');
  const searchTimerRef = useRef(null);
  const [open, setOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const [position, setPosition] = useState(null);
  const selectedIndex = options.findIndex(option => option.value === value);
  const selected = options[selectedIndex];

  const close = () => { setOpen(false); searchRef.current = ''; clearTimeout(searchTimerRef.current); };
  const show = (index = Math.max(0, selectedIndex)) => {
    if (disabled || !options.length) return;
    setActiveIndex(index); setPosition(null); setOpen(true);
  };
  const choose = index => {
    if (!options[index]) return;
    onChange(options[index].value); close();
  };

  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const rect = triggerRef.current.getBoundingClientRect();
      const inset = 8, gap = 6;
      const width = Math.min(Math.max(rect.width, menuMinWidth), window.innerWidth - inset * 2);
      const below = window.innerHeight - rect.bottom - inset - gap;
      const above = rect.top - inset - gap;
      const desiredHeight = Math.min(menuRef.current.scrollHeight, 300);
      const upward = below < desiredHeight && above > below;
      const maxHeight = Math.max(0, Math.min(300, upward ? above : below));
      const height = Math.min(desiredHeight, maxHeight);
      setPosition({
        width, maxHeight,
        left: Math.max(inset, Math.min(align === 'end' ? rect.right - width : rect.left, window.innerWidth - width - inset)),
        top: upward ? rect.top - gap - height : rect.bottom + gap,
        placement: upward ? 'top' : 'bottom',
      });
    };
    place();
    window.addEventListener('resize', place);
    window.addEventListener('scroll', place, true);
    return () => { window.removeEventListener('resize', place); window.removeEventListener('scroll', place, true); };
  }, [open, align, menuMinWidth, options.length]);

  useEffect(() => {
    if (!open) return;
    const outside = event => {
      if (!triggerRef.current?.contains(event.target) && !menuRef.current?.contains(event.target)) close();
    };
    document.addEventListener('pointerdown', outside, true);
    return () => document.removeEventListener('pointerdown', outside, true);
  }, [open]);
  useEffect(() => {
    if (!open) return;
    menuRef.current?.querySelector(`[data-option-index="${activeIndex}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeIndex]);
  useEffect(() => () => clearTimeout(searchTimerRef.current), []);

  const onKeyDown = event => {
    const { key } = event;
    if (key === 'Tab') { close(); return; }
    if (key === 'Escape' && open) { event.preventDefault(); event.stopPropagation(); close(); return; }
    if (['ArrowDown', 'ArrowUp', 'Home', 'End', 'Enter', ' '].includes(key)) {
      event.preventDefault(); event.stopPropagation();
      if (!open) { show(key === 'End' ? options.length - 1 : key === 'Home' ? 0 : Math.max(0, selectedIndex)); return; }
      if (key === 'Enter' || key === ' ') choose(activeIndex);
      else setActiveIndex(index => key === 'Home' ? 0 : key === 'End' ? options.length - 1 : Math.max(0, Math.min(options.length - 1, index + (key === 'ArrowDown' ? 1 : -1))));
      return;
    }
    if (key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
      event.preventDefault(); event.stopPropagation();
      const character = key.toLocaleLowerCase();
      const previous = searchRef.current;
      const query = previous === character ? character : previous + character;
      searchRef.current = query;
      clearTimeout(searchTimerRef.current);
      searchTimerRef.current = setTimeout(() => { searchRef.current = ''; }, 700);
      const start = open ? activeIndex : selectedIndex;
      const index = options.findIndex((_, offset) => {
        const candidate = options[(Math.max(start, -1) + 1 + offset) % options.length];
        return `${candidate.label} ${candidate.keywords || ''}`.toLocaleLowerCase().startsWith(query);
      });
      const match = index < 0 ? Math.max(0, start) : (Math.max(start, -1) + 1 + index) % options.length;
      if (open) setActiveIndex(match); else show(match);
    }
  };

  return <div className={`custom-select select-${variant} ${className}`}>
    <button ref={triggerRef} type="button" role="combobox" aria-label={label} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? `${id}-listbox` : undefined} aria-activedescendant={open && options[activeIndex] ? `${id}-option-${activeIndex}` : undefined} disabled={disabled} className="select-trigger" data-open={open || undefined} onClick={() => open ? close() : show()} onKeyDown={onKeyDown} onBlur={event => { if (!menuRef.current?.contains(event.relatedTarget)) close(); }}>
      {(icon || selected?.icon) && <span className="select-icon" aria-hidden="true">{icon || selected.icon}</span>}
      <span className="select-value" title={selected?.label}>{selected?.label || label}</span><CaretDown size={12} className="select-caret" aria-hidden="true" />
    </button>
    {open && createPortal(<div ref={menuRef} id={`${id}-listbox`} role="listbox" aria-label={label} data-select-popup="" data-placement={position?.placement} className="select-menu" style={position ? { left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight } : { visibility: 'hidden' }} onMouseDown={event => event.preventDefault()}>
      {options.map((option, index) => <div id={`${id}-option-${index}`} key={option.value} role="option" aria-label={option.label} aria-selected={option.value === value} data-option-index={index} data-active={index === activeIndex || undefined} className="select-option" onPointerMove={() => setActiveIndex(index)} onClick={() => choose(index)}>
        {option.icon && <span className="select-icon" aria-hidden="true">{option.icon}</span>}<span className="select-option-copy"><span>{option.label}</span>{option.description && <small>{option.description}</small>}</span><Check size={13} className="select-check" aria-hidden="true" />
      </div>)}
    </div>, document.body)}
  </div>;
}

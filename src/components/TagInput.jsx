import { useId, useState } from 'react';
import { Plus, Tag, X } from '@phosphor-icons/react';
import { MAX_TAG_LENGTH, MAX_TAGS, normalizeTags } from '../todo-metadata';

export function TagInput({ value = [], onChange, suggestions = [], label = '标签' }) {
  const id = useId(), [draft, setDraft] = useState('');
  const tags = normalizeTags(value);
  const available = normalizeTags(suggestions).filter(tag => !tags.some(selected => selected.toLocaleLowerCase() === tag.toLocaleLowerCase())).slice(0, 5);
  const add = text => { if (!text.trim()) return; onChange(normalizeTags([...tags, ...normalizeTags(text)])); setDraft(''); };
  return <div className="tag-field">
    <label className="field-label" htmlFor={id}>{label}<small>可选</small></label>
    <div className="tag-input-shell">{tags.map(tag => <span className="tag-edit-chip" key={tag}><Tag size={11} /><span>{tag}</span><button type="button" aria-label={`移除标签：${tag}`} onClick={() => onChange(tags.filter(item => item !== tag))}><X size={11} /></button></span>)}
      {tags.length < MAX_TAGS && <input id={id} aria-label={`添加${label}`} placeholder={tags.length ? '添加标签…' : '输入标签，按 Enter 添加'} value={draft} maxLength={MAX_TAG_LENGTH} onChange={event => setDraft(event.target.value)} onBlur={() => add(draft)} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (['Enter', ',', '，', ';', '；'].includes(event.key)) { event.preventDefault(); event.stopPropagation(); add(draft); }
        if (event.key === 'Backspace' && !draft && tags.length) onChange(tags.slice(0, -1));
      }} onPaste={event => { const text = event.clipboardData.getData('text'); if (/[,，;；\n]/.test(text)) { event.preventDefault(); add(`${draft}${text}`); } }} />}
      {draft.trim() && <button type="button" className="tag-add" aria-label={`添加标签：${draft.trim()}`} onMouseDown={event => event.preventDefault()} onClick={() => add(draft)}><Plus size={13} /></button>}
    </div>
    {available.length > 0 && tags.length < MAX_TAGS && <div className="tag-suggestions">{available.map(tag => <button type="button" key={tag} onClick={() => add(tag)}><Plus size={10} />{tag}</button>)}</div>}
  </div>;
}

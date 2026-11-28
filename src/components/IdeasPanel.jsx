import { useEffect, useState } from 'react';
import { CaretDown, CaretUp, Check, Lightbulb, NotePencil, PencilSimple, Trash } from '@phosphor-icons/react';
import { localTime } from '../data';
import { EmptyState, IconButton, Modal } from './Ui';

export function IdeasPanel({ ideas, onChange, collapsed, onToggle, onNotify }) {
  const [draft, setDraft] = useState(() => { try { return localStorage.getItem('orbit-idea-draft-v2') || ''; } catch { return ''; } });
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  useEffect(() => { try { localStorage.setItem('orbit-idea-draft-v2', draft); } catch { /* Storage may be unavailable. */ } }, [draft]);
  const saveIdea = e => {
    e.preventDefault();
    if (!draft.trim()) return;
    onChange([{ id: crypto.randomUUID(), text: draft.trim(), createdAt: new Date().toISOString() }, ...ideas]);
    setDraft(''); onNotify('想法已记下');
  };
  const editIdea = idea => { setEditing(idea); setEditText(idea.text); setConfirmDelete(false); };
  return <section className={`ideas-panel ${collapsed ? 'is-collapsed' : ''}`} aria-label="想法记录">
    <header className="ideas-heading"><div><Lightbulb size={20} className="idea-symbol" /><h2>想法</h2><span className="section-count">{ideas.length}</span></div><div><IconButton label={collapsed ? '展开想法区' : '收起想法区'} aria-expanded={!collapsed} onClick={onToggle}>{collapsed ? <CaretUp size={15} /> : <CaretDown size={15} />}</IconButton></div></header>
    {!collapsed && <div className="ideas-body"><div className="idea-list">{ideas.length ? ideas.map(idea => <article className="idea-card" key={idea.id}>
      <button className="idea-content" onClick={() => editIdea(idea)} title="查看和编辑这条想法">{idea.text}</button>
      <footer><span><NotePencil size={11} />{localTime(idea.updatedAt || idea.createdAt)}{idea.updatedAt ? ' · 已编辑' : ''}</span><IconButton label={`编辑想法：${idea.text.slice(0, 18)}`} onClick={() => editIdea(idea)}><PencilSimple size={12} /></IconButton></footer>
    </article>) : <EmptyState icon={Lightbulb} title="一个念头，也值得留下" description="这里的想法会单独保存，不会加入 Todo。" />}</div>
    <form className="idea-composer" onSubmit={saveIdea}><textarea aria-label="记录新想法" placeholder="记录想法…" value={draft} onChange={e => setDraft(e.target.value)} rows={2} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) saveIdea(e); }} /><div><span><kbd>Ctrl + Enter</kbd></span><button type="submit" className="save-idea" disabled={!draft.trim()}><Check size={13} />保存想法</button></div></form></div>}
    {editing && <Modal title="编辑想法" eyebrow="留住念头，不急着行动" onClose={() => setEditing(null)}>
      <form onSubmit={e => { e.preventDefault(); if (editText.trim()) { onChange(ideas.map(i => i.id === editing.id ? { ...i, text: editText.trim(), updatedAt: new Date().toISOString() } : i)); setEditing(null); onNotify('想法已更新'); } }}>
        <label className="field-label" htmlFor="edit-idea">想法内容</label><textarea className="form-input idea-editor" id="edit-idea" value={editText} onChange={e => setEditText(e.target.value)} rows={6} />
        <div className="modal-footer"><button type="button" className="text-button red" onClick={() => { if (confirmDelete) { onChange(ideas.filter(i => i.id !== editing.id)); setEditing(null); onNotify('想法已删除'); } else setConfirmDelete(true); }}><Trash size={14} />{confirmDelete ? '确认删除想法' : '删除想法'}</button><div><button type="button" className="button secondary" onClick={() => setEditing(null)}>取消</button><button type="submit" className="button primary" disabled={!editText.trim()}>保存修改</button></div></div>
      </form>
    </Modal>}
  </section>;
}

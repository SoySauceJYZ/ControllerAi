import { useEffect, useRef, useState } from 'react';
import { CaretDown, CaretUp, Check, ImageSquare, Lightbulb, NotePencil, PencilSimple, Plus, Trash, X } from '@phosphor-icons/react';
import { localTime } from '../data';
import { IDEA_IMAGE_ACCEPT, IDEA_IMAGE_LIMIT, IDEA_STORAGE_BUDGET, compressIdeaImage } from '../idea-images';
import { EmptyState, IconButton, Modal } from './Ui';

export function ImagePreview({ image, onClose }) {
  useEffect(() => {
    const onKey = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } };
    document.addEventListener('keydown', onKey, true);
    return () => document.removeEventListener('keydown', onKey, true);
  }, [onClose]);
  return <div className="image-preview-backdrop" data-image-preview role="dialog" aria-modal="true" aria-label="查看图片" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <img src={image.dataUrl} alt="想法图片" />
    <IconButton label="关闭图片预览" className="image-preview-close" onClick={onClose} autoFocus><X size={18} /></IconButton>
  </div>;
}

export function IdeasPanel({ ideas, onChange, collapsed, onToggle, onNotify }) {
  const [draft, setDraft] = useState(() => { try { return localStorage.getItem('orbit-idea-draft-v2') || ''; } catch { return ''; } });
  const [draftImages, setDraftImages] = useState([]);
  const [editing, setEditing] = useState(null);
  const [editText, setEditText] = useState('');
  const [editImages, setEditImages] = useState([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [preview, setPreview] = useState(null);
  const [busy, setBusy] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const fileRef = useRef(null);
  const editFileRef = useRef(null);
  useEffect(() => { try { localStorage.setItem('orbit-idea-draft-v2', draft); } catch { /* Storage may be unavailable. */ } }, [draft]);
  const commit = next => {
    if (JSON.stringify(next).length > IDEA_STORAGE_BUDGET) { onNotify('想法存储空间不足，请删除部分图片后再保存'); return false; }
    onChange(next); return true;
  };
  const attachImages = async (files, current, apply) => {
    const list = [...files].filter(file => file && file.type.startsWith('image/'));
    if (!list.length || busy) return;
    const room = IDEA_IMAGE_LIMIT - current.length;
    if (room <= 0) { onNotify(`每条想法最多 ${IDEA_IMAGE_LIMIT} 张图片`); return; }
    setBusy(true);
    const added = [];
    for (const file of list.slice(0, room)) {
      try { added.push(await compressIdeaImage(file)); }
      catch (error) { onNotify(error.message); }
    }
    setBusy(false);
    if (added.length) apply([...current, ...added]);
    if (list.length > room) onNotify(`每条想法最多 ${IDEA_IMAGE_LIMIT} 张图片`);
  };
  const pasteImages = (e, current, apply) => {
    const files = [...e.clipboardData.items].filter(item => item.kind === 'file').map(item => item.getAsFile()).filter(Boolean);
    if (files.length) { e.preventDefault(); attachImages(files, current, apply); }
  };
  const saveIdea = e => {
    e.preventDefault();
    if (busy || (!draft.trim() && !draftImages.length)) return;
    const idea = { id: crypto.randomUUID(), text: draft.trim(), createdAt: new Date().toISOString() };
    if (draftImages.length) idea.images = draftImages;
    if (!commit([idea, ...ideas])) return;
    setDraft(''); setDraftImages([]); onNotify('想法已记下');
  };
  const editIdea = idea => { setEditing(idea); setEditText(idea.text); setEditImages(idea.images || []); setConfirmDelete(false); };
  const saveEdit = e => {
    e.preventDefault();
    if (busy || (!editText.trim() && !editImages.length)) return;
    const next = ideas.map(i => {
      if (i.id !== editing.id) return i;
      const updated = { ...i, text: editText.trim(), updatedAt: new Date().toISOString() };
      if (editImages.length) updated.images = editImages; else delete updated.images;
      return updated;
    });
    if (!commit(next)) return;
    setEditing(null); onNotify('想法已更新');
  };
  return <section className={`ideas-panel ${collapsed ? 'is-collapsed' : ''}`} aria-label="想法记录">
    <header className="ideas-heading"><div><Lightbulb size={20} className="idea-symbol" /><h2>想法</h2><span className="section-count">{ideas.length}</span></div><div><IconButton label={collapsed ? '展开想法区' : '收起想法区'} aria-expanded={!collapsed} onClick={onToggle}>{collapsed ? <CaretUp size={15} /> : <CaretDown size={15} />}</IconButton></div></header>
    {!collapsed && <div className="ideas-body"><div className="idea-list">{ideas.length ? ideas.map(idea => <article className="idea-card" key={idea.id}>
      <button className="idea-content" onClick={() => editIdea(idea)} title="查看和编辑这条想法">{idea.text || '图片想法'}</button>
      {idea.images?.length > 0 && <div className="idea-thumbs">{idea.images.map(image => <button key={image.id} type="button" className="idea-thumb" title="查看图片" onClick={() => setPreview(image)}><img src={image.dataUrl} alt="" loading="lazy" decoding="async" /></button>)}</div>}
      <footer><span><NotePencil size={11} />{localTime(idea.updatedAt || idea.createdAt)}{idea.updatedAt ? ' · 已编辑' : ''}</span><IconButton label={`编辑想法：${(idea.text || '图片想法').slice(0, 18)}`} onClick={() => editIdea(idea)}><PencilSimple size={12} /></IconButton></footer>
    </article>) : <EmptyState icon={Lightbulb} title="一个念头，也值得留下" description="这里的想法会单独保存，不会加入 Todo。" />}</div>
    <form className={`idea-composer ${dragOver ? 'drag-over' : ''}`} onSubmit={saveIdea}
      onDragOver={e => { if (e.dataTransfer.types.includes('Files')) { e.preventDefault(); setDragOver(true); } }}
      onDragLeave={() => setDragOver(false)}
      onDrop={e => { e.preventDefault(); setDragOver(false); attachImages(e.dataTransfer.files, draftImages, setDraftImages); }}>
      <textarea aria-label="记录新想法" placeholder="记录想法，可粘贴或拖入图片…" value={draft} onChange={e => setDraft(e.target.value)} rows={2} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.nativeEvent.isComposing) saveIdea(e); }} onPaste={e => pasteImages(e, draftImages, setDraftImages)} />
      {draftImages.length > 0 && <div className="idea-draft-images">{draftImages.map(image => <span key={image.id} className="idea-draft-thumb"><img src={image.dataUrl} alt="待保存的想法图片" /><IconButton label="移除图片" onClick={() => setDraftImages(draftImages.filter(i => i.id !== image.id))}><X size={11} /></IconButton></span>)}</div>}
      <div className="idea-composer-bar"><span><IconButton label="添加图片" disabled={busy || draftImages.length >= IDEA_IMAGE_LIMIT} onClick={() => fileRef.current?.click()}><ImageSquare size={15} /></IconButton><kbd>Ctrl + Enter</kbd></span><button type="submit" className="save-idea" disabled={busy || (!draft.trim() && !draftImages.length)}><Check size={13} />{busy ? '处理图片…' : '保存想法'}</button></div>
      <input ref={fileRef} type="file" accept={IDEA_IMAGE_ACCEPT} multiple hidden onChange={e => { attachImages(e.target.files, draftImages, setDraftImages); e.target.value = ''; }} />
    </form></div>}
    {editing && <Modal title="编辑想法" eyebrow="留住念头，不急着行动" onClose={() => setEditing(null)}>
      <form onSubmit={saveEdit}>
        <label className="field-label" htmlFor="edit-idea">想法内容</label><textarea className="form-input idea-editor" id="edit-idea" value={editText} onChange={e => setEditText(e.target.value)} rows={6} onPaste={e => pasteImages(e, editImages, setEditImages)} />
        <div className="idea-edit-images">
          {editImages.map(image => <span key={image.id} className="idea-edit-thumb"><button type="button" title="查看图片" onClick={() => setPreview(image)}><img src={image.dataUrl} alt="想法图片" /></button><IconButton label="移除图片" onClick={() => setEditImages(editImages.filter(i => i.id !== image.id))}><X size={12} /></IconButton></span>)}
          {editImages.length < IDEA_IMAGE_LIMIT && <button type="button" className="idea-add-image" disabled={busy} onClick={() => editFileRef.current?.click()}><Plus size={14} />{busy ? '处理中…' : '添加图片'}</button>}
        </div>
        <input ref={editFileRef} type="file" accept={IDEA_IMAGE_ACCEPT} multiple hidden onChange={e => { attachImages(e.target.files, editImages, setEditImages); e.target.value = ''; }} />
        <div className="modal-footer"><button type="button" className="text-button red" onClick={() => { if (confirmDelete) { onChange(ideas.filter(i => i.id !== editing.id)); setEditing(null); onNotify('想法已删除'); } else setConfirmDelete(true); }}><Trash size={14} />{confirmDelete ? '确认删除想法' : '删除想法'}</button><div><button type="button" className="button secondary" onClick={() => setEditing(null)}>取消</button><button type="submit" className="button primary" disabled={busy || (!editText.trim() && !editImages.length)}>保存修改</button></div></div>
      </form>
    </Modal>}
    {preview && <ImagePreview image={preview} onClose={() => setPreview(null)} />}
  </section>;
}
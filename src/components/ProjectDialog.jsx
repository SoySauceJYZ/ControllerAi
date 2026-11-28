import { useState } from 'react';
import { Check, FolderSimple, PencilSimple, Plus, Trash, X } from '@phosphor-icons/react';
import { projectFor } from '../data';
import { normalizeTags } from '../todo-metadata';
import { IconButton, Modal } from './Ui';
import { DeadlineField } from './DeadlineField';
import { TagInput } from './TagInput';
import { MetadataBadges } from './MetadataBadges';

export function ProjectDialog({ projects, todos, initialProjectId, tagSuggestions = [], today, onCreate, onUpdate, onDelete, onSelect, onClose }) {
  const initial = projects.find(project => project.id === initialProjectId);
  const [editingId, setEditingId] = useState(initial?.id || null);
  const [name, setName] = useState(initial?.name || '');
  const [deadline, setDeadline] = useState(initial?.deadline || null);
  const [tags, setTags] = useState(initial?.tags || []);
  const [error, setError] = useState('');
  const [removing, setRemoving] = useState(null);
  const edit = project => { setEditingId(project?.id || null); setName(project?.name || ''); setDeadline(project?.deadline || null); setTags(project?.tags || []); setError(''); };
  const save = event => {
    event.preventDefault();
    const value = name.trim();
    if (!value) return;
    if (projects.some(project => project.id !== editingId && project.name.toLocaleLowerCase() === value.toLocaleLowerCase())) return setError('已存在同名项目，换一个名称试试。');
    if (editingId) onUpdate({ id: editingId, name: value, deadline, tags: normalizeTags(tags) });
    else onCreate({ name: value, deadline, tags: normalizeTags(tags) });
    edit(null);
  };
  return <Modal title="项目管理" onClose={onClose} className="project-dialog">
    <form className="project-details-form" onSubmit={save}>
      <div className="project-form-heading"><strong>{editingId ? '编辑项目' : '新建项目'}</strong>{editingId && <IconButton label="取消编辑项目" onClick={() => edit(null)}><X size={14} /></IconButton>}</div>
      <label className="field-label" htmlFor="project-name">项目名称</label>
      <input className="form-input" id="project-name" aria-label="项目名称" placeholder="例如：工作、个人网站" maxLength={40} value={name} disabled={editingId === 'default'} onChange={event => { setName(event.target.value); setError(''); }} />
      <div className="project-extra-fields"><DeadlineField value={deadline} onChange={setDeadline} label="项目截止日期" /><TagInput value={tags} onChange={setTags} suggestions={tagSuggestions} /></div>
      {error && <p className="project-name-error" role="alert">{error}</p>}
      <div className="project-form-actions">{editingId && <button className="button secondary" type="button" onClick={() => edit(null)}>取消</button>}<button className="button primary" type="submit" disabled={!name.trim()}>{editingId ? <Check size={13} /> : <Plus size={13} />}{editingId ? '保存修改' : '创建项目'}</button></div>
    </form>
    <div className="project-management-list">{projects.map(project => <div className={`project-management-row ${project.id === editingId ? 'is-editing' : ''}`} key={project.id}>
      <button className="project-management-main" aria-label={`切换到项目：${project.name}`} onClick={() => { onSelect(project.id); onClose(); }}><FolderSimple size={19} style={{ color: project.color }} /><span><strong>{project.name}{project.id === 'default' && <small>默认</small>}</strong><span>{todos.filter(todo => projectFor(todo.project, projects).id === project.id).length} 个 Todo</span><MetadataBadges deadline={project.deadline} tags={project.tags} today={today} limit={2} /></span></button>
      <IconButton label={`编辑项目：${project.name}`} onClick={() => edit(project)}><PencilSimple size={14} /></IconButton>
      {project.id !== 'default' && <IconButton label={`删除项目：${project.name}`} onClick={() => setRemoving(project)}><Trash size={14} /></IconButton>}
    </div>)}</div>
    {removing && <div className="delete-project-confirm"><p>删除「{removing.name}」？其中的 Todo 会移入默认项目，不会删除。</p><div><button className="button secondary" onClick={() => setRemoving(null)}>取消</button><button className="button secondary red" onClick={() => { onDelete(removing.id); if (editingId === removing.id) edit(null); setRemoving(null); }}>删除并归入默认</button></div></div>}
  </Modal>;
}

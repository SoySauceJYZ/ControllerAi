import { useState } from 'react';
import { Check, Flag, FolderSimple, LinkSimpleBreak, Plus, Trash } from '@phosphor-icons/react';
import { priorities, taskStates } from '../data';
import { AgentIcon, IconButton, Modal, StatusIcon } from './Ui';
import { monitorAgents } from '../monitor-data';
import { Select } from './Select';
import { DeadlineField } from './DeadlineField';
import { TagInput } from './TagInput';

const statusOptions = Object.entries(taskStates).map(([value, state]) => ({
  value, label: state.label, icon: <StatusIcon status={value} size={14} />,
}));

export function TodoStatusSelect({ title, value, onChange }) {
  return <Select
    label={title ? `${title}，当前状态${taskStates[value].label}，点击调整` : 'Todo 状态'}
    value={value}
    onChange={onChange}
    options={statusOptions}
    variant={title ? 'quiet' : 'field'}
    className={title ? `todo-status-select status-${value}` : ''}
    align={title ? 'end' : 'start'}
    menuMinWidth={title ? 136 : 180}
  />;
}

export function TodoDialog({ task, projects, tagSuggestions = [], defaultProject = 'default', linkedSessions = [], onUnlinkSession, onClose, onSave, onDelete }) {
  const [title, setTitle] = useState(task?.title || '');
  const [description, setDescription] = useState(task?.description || '');
  const [priority, setPriority] = useState(task?.priority || 'medium');
  const [project, setProject] = useState(task?.project || defaultProject);
  const [status, setStatus] = useState(task?.status || 'todo');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deadline, setDeadline] = useState(task?.deadline || null);
  const [tags, setTags] = useState(task?.tags || []);
  return <Modal title={task ? 'Todo 详情' : '新建 Todo'} eyebrow="一件事，一个清楚的下一步" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); if (title.trim()) onSave({ ...task, title: title.trim(), description: description.trim(), priority, project, status, deadline, tags }); }}>
      <label className="field-label" htmlFor="todo-title">要做什么 <span>*</span></label>
      <input id="todo-title" className="form-input title-input" placeholder="记下一件需要完成的事" value={title} maxLength={160} onChange={e => setTitle(e.target.value)} required />
      <label className="field-label" htmlFor="todo-description">补充描述 <small>可选</small></label>
      <textarea id="todo-description" className="form-input" placeholder="背景、注意事项，或你期望的结果…" rows={4} value={description} onChange={e => setDescription(e.target.value)} />
      <div className="form-grid"><div><span className="field-label">状态</span><TodoStatusSelect value={status} onChange={setStatus} /></div><div><span className="field-label">项目</span><Select label="Todo 项目" value={project} onChange={setProject} options={projects.map(p => ({ value: p.id, label: p.name, icon: <FolderSimple size={14} style={{ color: p.color }} /> }))} /></div><div><span className="field-label">优先级</span><Select label="Todo 优先级" value={priority} onChange={setPriority} options={Object.entries(priorities).map(([value, item]) => ({ value, label: item.label, icon: <Flag size={13} className={item.color} /> }))} /></div></div>
      <div className="todo-extra-fields"><DeadlineField value={deadline} onChange={setDeadline} label="Todo 截止日期" /><TagInput value={tags} onChange={setTags} suggestions={tagSuggestions} /></div>
      {linkedSessions.length > 0 && <section className="todo-linked-sessions" aria-label="关联会话">
        <span className="field-label">关联会话</span>
        <ul>{linkedSessions.map(link => <li key={link.sessionId}>
          <AgentIcon agent={link.agent} size={15} />
          <span><strong title={link.title}>{link.title}</strong><small>{monitorAgents.find(agent => agent.id === link.agent)?.name || link.agent}</small></span>
          <IconButton label={`解除与「${link.title}」的关联`} onClick={() => onUnlinkSession(link.sessionId)}><LinkSimpleBreak size={15} /></IconButton>
        </li>)}</ul>
      </section>}
      <div className="modal-footer">{task ? <button type="button" className={`text-button ${confirmDelete ? 'red' : 'muted'}`} onClick={() => { if (confirmDelete) onDelete(task.id); else setConfirmDelete(true); }}><Trash size={14} />{confirmDelete ? '确认删除 Todo' : '删除 Todo'}</button> : <span className="muted small">仅记录到你的待办列表</span>}<div><button type="button" className="button secondary" onClick={onClose}>取消</button><button type="submit" className="button primary" disabled={!title.trim()}>{task ? <Check size={14} /> : <Plus size={14} />}{task ? '保存修改' : '添加 Todo'}</button></div></div>
    </form>
  </Modal>;
}

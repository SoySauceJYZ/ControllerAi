import { CalendarBlank, Tag } from '@phosphor-icons/react';
import { deadlineInfo, normalizeTags } from '../todo-metadata';

export function MetadataBadges({ deadline, tags, done = false, today, limit = 3 }) {
  const due = deadlineInfo(deadline, { done, today }), labels = normalizeTags(tags);
  if (!due && !labels.length) return null;
  return <span className="metadata-badges">
    {due && <span className={`deadline-badge ${due.tone}`} title={`截止日期：${due.date}`}><CalendarBlank size={11} /><time dateTime={due.date}>{due.label}</time></span>}
    {labels.slice(0, limit).map(tag => <span className="tag-badge" key={tag} title={tag}><Tag size={10} /><span>{tag}</span></span>)}
    {labels.length > limit && <span className="tag-overflow" title={labels.slice(limit).join('、')} aria-label={`其他标签：${labels.slice(limit).join('、')}`}>+{labels.length - limit}</span>}
  </span>;
}

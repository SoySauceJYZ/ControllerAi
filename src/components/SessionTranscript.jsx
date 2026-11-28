import { useEffect, useState } from 'react';
import { ArrowsClockwise, Copy } from '@phosphor-icons/react';
import { activityTime } from '../monitor-data';
import { IconButton } from './Ui';
import { SessionMarkdown } from './SessionMarkdown';

const failures = {
  unavailable: '本机暂时没有可读取的会话日志。',
  changed: '会话日志已更新，请重新加载。',
  error: '暂时无法读取对话，请重试。',
};

function TranscriptAttachment({ attachment }) {
  const [failed, setFailed] = useState(false);
  if (!attachment.src || failed) return <div className="transcript-file">
    {attachment.name}{attachment.image && <span> · 原图不可用</span>}
  </div>;
  return <figure className="transcript-image">
    <img src={attachment.src} alt={attachment.name} width={attachment.width} height={attachment.height}
      onError={() => setFailed(true)} loading="lazy" decoding="async" />
    <figcaption>{attachment.name}</figcaption>
  </figure>;
}

export function SessionTranscript({ sessionId, onNotify, onCopySourcePath }) {
  const [request, setRequest] = useState({ cursor: null });
  const [loading, setLoading] = useState(true);
  const [messages, setMessages] = useState([]);
  const [next, setNext] = useState(null);
  const [failure, setFailure] = useState('');
  const load = cursor => { setLoading(true); setFailure(''); setRequest({ cursor }); };

  useEffect(() => {
    let current = true;
    const read = async () => {
      let result;
      try { result = await window.orbitMonitor.readTranscript(sessionId, request.cursor); }
      catch { result = { status: 'error' }; }
      if (!current) return;
      if (result.status === 'ok') {
        setMessages(previous => {
          if (!request.cursor) return result.messages;
          const loaded = new Set(previous.map(message => message.id));
          return [...result.messages.filter(message => !loaded.has(message.id)), ...previous];
        });
        setNext(result.next);
      } else setFailure(failures[result.status] || failures.error);
      setLoading(false);
    };
    read();
    return () => { current = false; };
  }, [sessionId, request]);

  return <section className="session-transcript" aria-label="对话内容" aria-busy={loading}>
    <div className="transcript-toolbar">
      <span>本地消息 · 只读</span>
      <div className="transcript-actions">
        {onCopySourcePath && <button type="button" className="button secondary" onClick={onCopySourcePath}><Copy size={13} />复制会话路径</button>}
        <IconButton label="刷新对话" onClick={() => load(null)} disabled={loading}><ArrowsClockwise size={14} /></IconButton>
      </div>
    </div>
    {next && !failure && <button type="button" className="button secondary transcript-older" disabled={loading} onClick={() => load(next)}>加载更早消息</button>}
    {failure && <p role="status" className="transcript-feedback">{failure}</p>}
    {loading && <p role="status" className="transcript-feedback">正在读取对话…</p>}
    {!loading && !failure && !messages.length && <p className="transcript-feedback">本机日志中没有可显示的对话内容。</p>}
    <div className="transcript-messages">
      {messages.map(message => <article className={`transcript-message transcript-${message.role}`} key={message.id}>
        <header><strong>{message.role === 'user' ? '你' : '助手'}</strong><time dateTime={message.timestamp || undefined} title={message.timestamp || undefined}>{activityTime(message.timestamp)}</time></header>
        {message.text && <SessionMarkdown text={message.text} onNotify={onNotify} />}
        {message.questions?.map(({ question, answer }, index) => <div className="transcript-reply" key={index}>
          <p>{question}</p>
          <SessionMarkdown text={answer} onNotify={onNotify} />
        </div>)}
        {message.attachments?.length > 0 && <div className="transcript-attachments">
          {message.attachments.map((attachment, index) => <TranscriptAttachment key={`${index}-${attachment.name}`} attachment={attachment} />)}
        </div>}
        {message.truncated && <small>此消息较长，已截取开头。</small>}
      </article>)}
    </div>
  </section>;
}

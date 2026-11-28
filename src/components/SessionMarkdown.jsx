import { memo, useId, useMemo } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { safeWebUrl } from '../../desktop/web-link.mjs';

const plugins = [remarkGfm];
const markdownTable = ({ node, ...props }) => <div className="markdown-table-scroll" role="region" aria-label="表格" tabIndex={0}><table {...props} /></div>;
const markdownImage = ({ alt }) => <span className="markdown-image-label">{alt ? `[图片：${alt}]` : '[图片]'}</span>;

export const SessionMarkdown = memo(function SessionMarkdown({ text, onNotify }) {
  const id = useId();
  const prefix = `message-${id}-`;
  const components = useMemo(() => ({
    table: markdownTable,
    img: markdownImage,
    a: ({ href, children, title }) => {
      if (href?.startsWith(`#${prefix}`)) return <a href={href} title={title}>{children}</a>;
      const url = safeWebUrl(href);
      if (!url) return <span>{children}</span>;
      const follow = async event => {
        const open = window.orbitMonitor?.openWebLink;
        if (!open) return;
        event.preventDefault();
        try { if (await open(url)) return; } catch { /* The desktop bridge closed. */ }
        onNotify('暂时无法打开链接');
      };
      return <a href={url} title={title} target="_blank" rel="noopener noreferrer" onClick={follow}>{children}</a>;
    },
  }), [onNotify, prefix]);
  return <div className="transcript-markdown">
    <Markdown skipHtml remarkPlugins={plugins} remarkRehypeOptions={{ clobberPrefix: prefix }} components={components}>{text}</Markdown>
  </div>;
});

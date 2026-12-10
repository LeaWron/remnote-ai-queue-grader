import React from 'react';

// Deliberately supports text formatting only: raw HTML and links remain escaped text.
function inline(text: string, depth = 0): React.ReactNode {
  if (depth >= 8) return text;
  const pattern = /`([^`\n]+)`|\*\*([^\n]+?)\*\*|\*([^*\n]+)\*/g;
  const nodes: React.ReactNode[] = [];
  let cursor = 0;
  for (const match of text.matchAll(pattern)) {
    nodes.push(text.slice(cursor, match.index));
    const key = match.index;
    nodes.push(match[1] !== undefined ? <code key={key}>{match[1]}</code> : match[2] !== undefined ? <strong key={key}>{inline(match[2], depth + 1)}</strong> : <em key={key}>{inline(match[3], depth + 1)}</em>);
    cursor = match.index! + match[0].length;
  }
  nodes.push(text.slice(cursor));
  return nodes;
}
function blocks(content: string): React.ReactNode[] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const nodes: React.ReactNode[] = [];
  const special = (line: string) => /^\s*$|^\s*```|^#{1,4}\s|^\s*>|^\s*(?:[-*]|\d+\.)\s+/.test(line);
  for (let i = 0; i < lines.length;) {
    const line = lines[i], key = i;
    if (!line.trim()) { i++; continue; }
    if (/^\s*```/.test(line)) {
      const code: string[] = []; i++;
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) code.push(lines[i++]);
      if (i < lines.length) i++;
      nodes.push(<pre key={key}><code>{code.join('\n')}</code></pre>); continue;
    }
    const heading = line.match(/^(#{1,4})\s+(.+)$/);
    if (heading) { nodes.push(React.createElement(`h${heading[1].length}`, { key }, inline(heading[2]))); i++; continue; }
    if (/^\s*>/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>/.test(lines[i])) quote.push(lines[i++].replace(/^\s*>\s?/, ''));
      nodes.push(<blockquote key={key}>{/* Flatten nested quote markers to bound recursion. */}{blocks(quote.join('\n').replace(/^(?:\s*>\s*)+/gm, ''))}</blockquote>); continue;
    }
    const list = line.match(/^\s*([-*]|\d+\.)\s+(.+)$/);
    if (list) {
      const ordered = /\d/.test(list[1]);
      const items: React.ReactNode[] = [];
      while (i < lines.length) {
        const item = lines[i].match(/^\s*([-*]|\d+\.)\s+(.+)$/);
        if (!item || /\d/.test(item[1]) !== ordered) break;
        items.push(<li key={i}>{inline(item[2])}</li>); i++;
      }
      nodes.push(ordered ? <ol key={key} start={parseInt(list[1], 10)}>{items}</ol> : <ul key={key}>{items}</ul>); continue;
    }
    const paragraph = [line]; i++;
    while (i < lines.length && !special(lines[i])) paragraph.push(lines[i++]);
    nodes.push(<p key={key}>{inline(paragraph.join('\n'))}</p>);
  }
  return nodes;
}
export function Markdown({ content }: { content: string }) {
  return <div className="markdown">{blocks(content)}</div>;
}

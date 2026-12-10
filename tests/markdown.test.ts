import { test } from 'node:test';
import assert from 'node:assert/strict';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { Markdown } from '../src/components/Markdown';
const render = (content: string) => renderToStaticMarkup(React.createElement(Markdown, { content }));
test('Markdown 标题、列表、引用、段落和内联格式', () => {
  const html = render('# 一级\n## 二级\n### 三级\n#### 四级\n\n- **重点**\n* *斜体*\n\n1. `code`\n2. 第二项\n\n> 引用\n\n段落一\n\n段落二');
  for (const tag of ['h1','h2','h3','h4','ul','ol','li','strong','em','code','blockquote','p']) assert.match(html, new RegExp(`<${tag}(?:>| )`));
  assert.match(html, /<strong>重点<\/strong>/); assert.match(html, /<em>斜体<\/em>/); assert.match(html, /<p>段落一<\/p><p>段落二<\/p>/);
});
test('代码块保留换行，不解释内部 Markdown；未闭合代码块也可渲染', () => {
  assert.match(render('```ts\nconst x = 1;\n**raw**\n```'), /<pre><code>const x = 1;\n\*\*raw\*\*<\/code><\/pre>/);
  assert.match(render('```\n未闭合'), /<pre><code>未闭合<\/code><\/pre>/);
});
test('不执行 HTML/事件/脚本，行内和代码块均转义', () => {
  const html = render('<script>alert(1)</script>\n\n**<img src=x onerror=alert(1)>**\n\n`<svg onload=alert(1)>`\n\n```\n</code><script>evil()</script>\n```');
  assert.doesNotMatch(html, /<script|<img|<svg/); assert.match(html, /&lt;script&gt;/); assert.match(html, /&lt;img/);
});
test('空文本、CRLF、多重引用和有序列表起点', () => {
  assert.equal(render(''), '<div class="markdown"></div>');
  const html = render('> > 引用\r\n\r\n3. 三\r\n4. 四');
  assert.match(html, /<blockquote><p>引用<\/p><\/blockquote>/); assert.match(html, /<ol start="3">/);
});

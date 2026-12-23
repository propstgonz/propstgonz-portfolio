import assert from 'node:assert/strict';
import test from 'node:test';
import { renderDoc, renderInline, renderMarkdown } from './render.ts';

test('a lone <br> splits paragraphs and the markdown below still works', () => {
  const html = renderMarkdown('one\n<br>\n<br>\n**two**');
  assert.match(html, /<p>one<\/p>\s*<p><strong>two<\/strong><\/p>/);
});

test('text right below an HTML block is still markdown', () => {
  const html = renderMarkdown('<a href="https://x.test">\n  <img src="https://x.test/a.png">\n</a>\n**yes**');
  assert.match(html, /<\/a>\s*<p><strong>yes<\/strong><\/p>/);
});

test('headings go one level down, also the HTML ones', () => {
  const html = renderMarkdown('# a\n\n<h2> b</h2>\n<br>\n## c');
  assert.match(html, /<h2>a<\/h2>/);
  assert.match(html, /<h3> b<\/h3>/);
  assert.match(html, /<h3>c<\/h3>/);
});

test('tables', () => {
  const html = renderMarkdown('| a | b |\n|---|---|\n| 1 | 2 |');
  assert.match(html, /<table>[\s\S]*<th>a<\/th>[\s\S]*<td>2<\/td>[\s\S]*<\/table>/);
});

test('images: only http(s), lazy', () => {
  const html = renderMarkdown('![ok](https://x.test/a.png)\n\n![no](data:image/png;base64,AAAA)\n\n![no](a.png)');
  assert.match(html, /<img src="https:\/\/x\.test\/a\.png" alt="ok" loading="lazy" \/>/);
  assert.equal(html.match(/<img/g)?.length, 1);
  assert.match(renderMarkdown('<img src="https://x.test/a.png">'), /alt=""/);
});

test('external links get rel', () => {
  assert.match(renderMarkdown('[x](https://x.test)'), /rel="noopener noreferrer"/);
});

test('nothing executable survives', () => {
  const html = renderMarkdown(
    [
      '<script>alert(1)</script>',
      '<style>body{}</style>',
      '<iframe src="https://x.test"></iframe>',
      '<img src="https://x.test/a.png" onerror="alert(1)">',
      '[a](javascript:alert(1)) <a href="JavaScript&#58;alert(1)" onclick="x()">b</a>',
      '<a href="data:text/html,x">c</a>',
    ].join('\n\n'),
  );
  assert.doesNotMatch(html, /<script|<style|<iframe|alert\(1\)|onerror|onclick|javascript:|data:/i);
});

test('<br> inside a code block stays', () => {
  const html = renderMarkdown('```\n<br>\n<img src=x>\n```');
  assert.equal(html.trim(), '<pre><code>&lt;br&gt;\n&lt;img src=x&gt;\n</code></pre>');
});

test('the FAQ span and links survive inline', () => {
  const html = renderInline('ip <span id="client-ip">loading…</span> <a href="https://x.test" target="_blank">y</a>');
  assert.equal(
    html,
    'ip <span id="client-ip">loading…</span> <a href="https://x.test" target="_blank" rel="noopener noreferrer">y</a>',
  );
});

test('documentation: ## stay h2, each with its own id', () => {
  const { html, sections } = renderDoc(
    '## Run it\n\n### Sub\n\n## Run it\n\n## Run it 2\n\n## Q&A: "why" `x<y`\n\n```\n## not a title\n```',
  );
  assert.deepEqual(
    sections.map((s) => [s.id, s.title]),
    [
      ['doc-run-it', 'Run it'],
      ['doc-run-it-2', 'Run it'],
      ['doc-run-it-2-2', 'Run it 2'],
      ['doc-q-a-why-x-y', 'Q&A: "why" x<y'],
    ],
  );
  assert.match(html, /<h2 id="doc-run-it">Run it<\/h2>\s*<h3>Sub<\/h3>/);
  assert.equal(html.match(/<h2/g)?.length, 4);
});

test('documentation: # is not a second h1, ids from the markdown are dropped', () => {
  const { html } = renderDoc('# Title\n\n<h2 id="main" onclick="x()">a</h2>\n\n<script>alert(1)</script>');
  assert.match(html, /<h2 id="doc-title">Title<\/h2>/);
  assert.match(html, /<h2 id="doc-a">a<\/h2>/);
  assert.doesNotMatch(html, /<h1|<script|onclick|id="main"/);
});

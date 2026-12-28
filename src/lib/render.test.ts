import assert from 'node:assert/strict';
import test from 'node:test';
import { renderChat, renderDoc, renderInline } from './render.ts';

const render = (markdown: string) => renderDoc(markdown).html;

test('a lone <br> splits paragraphs and the markdown below still works', () => {
  const html = render('one\n<br>\n<br>\n**two**');
  assert.match(html, /<p>one<\/p>\s*<p><strong>two<\/strong><\/p>/);
});

test('text right below an HTML block is still markdown', () => {
  const html = render('<a href="https://x.test">\n  <img src="https://x.test/a.png">\n</a>\n**yes**');
  assert.match(html, /<\/a>\s*<p><strong>yes<\/strong><\/p>/);
});

test('the only h1 is the title of the page, also with HTML headings', () => {
  const html = render('# a\n\n<h2> b</h2>\n<br>\n### c');
  assert.match(html, /<h2 id="doc-a">a<\/h2>/);
  assert.match(html, /<h2 id="doc-b"> b<\/h2>/);
  assert.match(html, /<h3>c<\/h3>/);
});

test('tables', () => {
  const html = render('| a | b |\n|---|---|\n| 1 | 2 |');
  assert.match(html, /<table>[\s\S]*<th>a<\/th>[\s\S]*<td>2<\/td>[\s\S]*<\/table>/);
});

test('images: only http(s) or from this site, lazy', () => {
  const html = render('![ok](https://x.test/a.png)\n\n![no](data:image/png;base64,AAAA)\n\n![no](a.png)');
  assert.match(html, /<img src="https:\/\/x\.test\/a\.png" alt="ok" loading="lazy" \/>/);
  assert.equal(html.match(/<img/g)?.length, 1);
  assert.match(render('<img src="https://x.test/a.png">'), /alt=""/);
  assert.match(render('![own](/img/a.webp)'), /<img src="\/img\/a\.webp"/);
  assert.doesNotMatch(render('![no](//x.test/a.png)\n\n<img src="/\\x.test/a.png">'), /<img/);
});

test('external links get rel', () => {
  assert.match(render('[x](https://x.test)'), /rel="noopener noreferrer"/);
});

test('nothing executable survives', () => {
  const html = render(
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
  const html = render('```\n<br>\n<img src=x>\n```');
  assert.match(html, /&#x3C;br>|&lt;br&gt;/);
  assert.doesNotMatch(html, /<br|<img/);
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

test('documentation: code blocks keep their text, with the language and a copy button', () => {
  const { html } = renderDoc('```bash\necho "<b>&amp;</b>" # hi\n```\n\n```nope\na < b\n```\n\n```\nplain\n```');
  const text = html.replace(/<[^>]*>/g, '').replace(/&#x3C;/g, '<').replace(/&#x26;|&amp;/g, '&');
  assert.match(text, /bashCopyecho "<b>&amp;<\/b>" # hi/);
  assert.match(html, /var\(--code-token-comment\)/);
  assert.match(text, /nopeCopya < b/);
  assert.match(text, /Copyplain/);
  assert.equal(html.match(/<button type="button" data-copy>/g)?.length, 3);
});

test('documentation: a flow block is one list per line', () => {
  const { html } = renderDoc('```flow\nBrowser -> Traefik -> <b>web</b>\nBrowser -> bucket\n```');
  assert.equal(
    html.trim(),
    '<ol class="flow"><li>Browser</li><li>Traefik</li><li>&lt;b&gt;web&lt;/b&gt;</li></ol><ol class="flow"><li>Browser</li><li>bucket</li></ol>',
  );
});

test('documentation: alerts, with the text on the same paragraph or on the next one', () => {
  const { html } = renderDoc('> [!WARNING]\n> Plain **HTTP**.\n\n> [!NOTE]\n>\n> Later.\n\n> A quote [!NOTE]');
  assert.match(html, /<blockquote class="alert warning"><p class="alert-title">Warning<\/p><p>Plain <strong>HTTP<\/strong>\.<\/p>/);
  assert.match(html, /<blockquote class="alert note"><p class="alert-title">Note<\/p><p>Later\.<\/p>/);
  assert.match(html, /<blockquote>\s*<p>A quote \[!NOTE\]<\/p>/);
});

test('documentation: a line in italics under a picture or a table is a caption, a word is not', () => {
  const table = '| a |\n|---|\n| b |';
  assert.match(renderDoc('![x](/img/x.webp)\n\n*From above*').html, /<p class="caption">From above<\/p>/);
  assert.match(renderDoc(`${table}\n\n*In euros*`).html, /<\/table><\/div><p class="caption">In euros<\/p>/);
  assert.doesNotMatch(renderDoc(`${table}\n\nThis is *not* one.\n\n${table}\n\n*a* and *b*\n\n*Alone*`).html, /caption/);
});

test('documentation: nothing executable gets in through the new blocks', () => {
  const { html } = renderDoc(
    [
      '```bash"onclick="alert(1)\n<img src=x onerror=alert(1)>\n```',
      '```flow\n<img src=x onerror=alert(1)> -> <script>alert(1)</script>\n```',
      '<pre><code class="language-bash evil" onclick="alert(1)"><img src=x onerror=alert(1)>&lt;script&gt;alert(1)&lt;/script&gt;</code></pre>',
      '<pre><code class="language-flow"><b onclick="x()">a</b> -&gt; &lt;script&gt;</code></pre>',
      '> [!NOTE]\n> <script>alert(1)</script><button data-copy onclick="x()">b</button>',
      '| <script>alert(1)</script> |\n|---|\n| <div class="code" onclick="x()">c</div> |',
    ].join('\n\n'),
  );
  // what is left are tags the renderer writes itself, or escaped text
  const tags = html.match(/<[^>]*>/g) ?? [];
  assert.doesNotMatch(tags.join('\n'), /script|onclick|onerror|evil|<img|<b[ >]/i);
  assert.equal(html.match(/<button/g)?.length, 2);
});

const chat = (markdown: string) =>
  renderChat(markdown, (href) => (href === '/projects' || href === 'https://ok.test/' ? href : undefined));

test('chat: only allowed links stay, the others keep their text', () => {
  const html = chat('[a](/projects) [b](/panel) [c](javascript:alert(1)) [d](https://ok.test/) <a href="//evil.test" onclick="x()">e</a>');
  assert.match(html, /<a href="\/projects">a<\/a> <span>b<\/span>/);
  assert.match(html, /<a href="https:\/\/ok\.test\/" rel="noopener noreferrer">d<\/a> <span>e<\/span>/);
  assert.equal(html.match(/<a /g)?.length, 2);
  assert.doesNotMatch(html, /href="(?!\/projects|https:\/\/ok)|onclick/);
});

test('chat: no images, ids, scripts or h1 and h2', () => {
  const html = chat(
    '# a\n\n## b\n\n![x](/img/x.webp) <img src="https://x.test/a.png" onerror="alert(1)">\n\n<script>alert(1)</script>\n\n<span id="client-ip" onclick="x()">s</span>',
  );
  assert.match(html, /<h3>a<\/h3>\s*<h3>b<\/h3>/);
  assert.doesNotMatch(html, /<img|<script|onerror|onclick|alert|<h[12]| id=/);
});

test('chat: code with colours and tables, as in a document', () => {
  const html = chat('```bash\n# hi\n```\n\n| a |\n|---|\n| b |');
  assert.match(html, /<div class="code"><p><span translate="no">bash<\/span><button type="button" data-copy>Copy<\/button>/);
  assert.match(html, /var\(--code-token-comment\)/);
  assert.match(html, /<div class="table-box"><table>/);
});

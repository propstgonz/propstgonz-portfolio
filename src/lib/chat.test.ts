import assert from 'node:assert/strict';
import test from 'node:test';
import type { Site } from './backend';
import { allowedLink, answerReader, blockChanges, cardsOf, event, ndjson, siteIndex, translateCards } from './chat.ts';

const site = {
  content: {
    rigs: [{ id: 'tower', name: 'Tower', role: 'daily driver' }],
    socials: [{ href: 'mailto:me@x.test' }, { href: 'https://github.test/me' }],
    tools: [{ name: 'Docker', href: 'https://docker.test' }, { name: 'none' }],
    links: [{ items: [{ href: 'https://read.test/a?b=1#c' }, { href: 'javascript:alert(1)' }] }],
  },
  projects: [
    { slug: 'homelab', name: 'Homelab', tagline: 'At home', hasDoc: true, repo: 'https://github.test/me/homelab' },
    { slug: 'web', name: 'Web', tagline: 'This site', hasDoc: false, live: 'https://web.test' },
  ],
  posts: [{ slug: 'año', title: 'Un año', description: 'Resumen' }],
} as unknown as Site;

test('siteIndex: sections, projects, docs that exist, rigs and posts', () => {
  const index = siteIndex(site);
  assert.deepEqual([...index.keys()], [
    '/', '/projects', '/rigs', '/blog', '/stack', '/faq', '/links', '/changelog', '/contact',
    '/projects/homelab', '/projects/homelab/docs', '/projects/web', '/posts/a%C3%B1o', '/rigs/tower',
  ]);
  assert.equal(index.get('/')!.title, 'about me');
  assert.equal(index.get('/rigs/tower')!.text, 'daily driver');
  assert.equal(index.get('/posts/a%C3%B1o')!.lang, 'es');
  assert.equal(siteIndex({ ...site, posts: null }).has('/posts/a%C3%B1o'), false);
});

test('allowedLink: pages of the index, however they are written', () => {
  const allowed = allowedLink(site);
  for (const href of ['/projects/homelab', '/projects/homelab/', '/projects/homelab#run', '/projects/homelab?x=1', 'https://propstgonz.baronette.es/projects/homelab/'])
    assert.equal(allowed(href), '/projects/homelab', href);
  assert.equal(allowed('/'), '/');
  assert.equal(allowed('/posts/año'), '/posts/a%C3%B1o');
});

test('allowedLink: external addresses only if the content has them', () => {
  const allowed = allowedLink(site);
  for (const href of ['mailto:me@x.test', 'https://github.test/me/homelab', 'https://read.test/a?b=1#c'])
    assert.equal(allowed(href), href);
  assert.equal(allowed('https://docker.test'), 'https://docker.test/');
  assert.equal(allowed('https://web.test/'), 'https://web.test/');
});

test('allowedLink: everything else gets nothing', () => {
  const allowed = allowedLink(site);
  for (const href of [
    '', '#top', 'projects', 'javascript:alert(1)', 'data:text/html,x', '//evil.test', '/\\evil.test', '//evil.test/projects',
    '/panel', '/api/chat', '/projects/invented', '/projects/web/docs', '/projects/homelab/../../panel',
    'https://evil.test/projects', 'https://propstgonz.baronette.es.evil.test/', 'https://github.test/other', 'https://[',
  ])
    assert.equal(allowed(href), undefined, href);
});

test('cards: unknown refs and repeats out, a project and its docs are one', () => {
  const index = siteIndex(site);
  const refs = ['/projects/homelab/docs', '/panel', '/projects/homelab', '/projects/homelab', '/faq'];
  assert.deepEqual(cardsOf(index, refs).map((c) => c.href), ['/projects/homelab', '/faq']);
  assert.deepEqual(cardsOf(index, ['/projects/homelab/docs']).map((c) => c.href), ['/projects/homelab/docs']);
  assert.deepEqual(cardsOf(index, undefined), []);
});

test('cards: translated where there is a translation, the original otherwise', async () => {
  const pages = cardsOf(siteIndex(site), ['/projects/homelab', '/posts/a%C3%B1o']);
  const cards = await translateCards(pages, 'es-ES', async (segments) => {
    assert.deepEqual(segments, [{ text: 'Homelab', lang: 'en' }, { text: 'At home', lang: 'en' }]);
    return [null, 'En casa'];
  });
  assert.deepEqual(cards.map((c) => [c.title, c.text, 'lang' in c]), [['Homelab', 'En casa', false], ['Un año', 'Resumen', false]]);
  const failed = await translateCards(pages, 'de', async () => Promise.reject(new Error('down')));
  assert.equal(failed[0].title, 'Homelab');
  assert.equal((await translateCards(pages, 'de', async () => null))[1].text, 'Resumen');
});

const same = (markdown: string) => markdown.trim();

test('blocks: only what changed is sent', () => {
  const changes = blockChanges(same);
  assert.deepEqual(changes('One'), [{ i: 0, html: 'One' }]);
  assert.deepEqual(changes('One\n\nTw'), [{ i: 1, html: 'Tw' }]);
  assert.deepEqual(changes('One\n\nTwo'), [{ i: 1, html: 'Two' }]);
  assert.deepEqual(changes('One\n\nTwo\n\n'), []);
});

test('blocks: an unfinished code block and a growing list stay one block', () => {
  const changes = blockChanges(same);
  changes('Text\n\n```bash\nls');
  assert.deepEqual(changes('Text\n\n```bash\nls\n\ncd /'), [{ i: 1, html: '```bash\nls\n\ncd /' }]);
  const list = blockChanges(same);
  list('- a');
  assert.deepEqual(list('- a\n\n- b'), [{ i: 0, html: '- a\n\n- b' }]);
});

test('blocks: one that is gone is emptied, and references resolve', () => {
  const changes = blockChanges(same);
  changes('x\n\ny');
  assert.deepEqual(changes('x'), [{ i: 1, html: '' }]);

  const reader = answerReader(allowedLink(site));
  reader.read(new TextEncoder().encode('{"text":"[p][1]\\n\\n[1]: /projects"}\n'));
  assert.match(reader.changes()[0].html, /<a href="\/projects">p<\/a>/);
});

const bytes = new TextEncoder().encode(
  '{"text":"Año — `ls`\\n\\n"}\n{"text":"[x](/panel)"}\n{"end":true,"basis":"mixed","refs":["/faq"],"truncated":false}\n',
);

test('NDJSON and the answer: cut at every position, the same result', () => {
  const whole = ndjson()(bytes);
  assert.equal(whole.length, 3);
  for (let at = 0; at <= bytes.length; at++) {
    const read = ndjson();
    assert.deepEqual([...read(bytes.slice(0, at)), ...read(bytes.slice(at))], whole, `cut at ${at}`);

    const reader = answerReader(() => undefined);
    const blocks: string[] = [];
    let ending;
    for (const piece of [bytes.slice(0, at), bytes.slice(at)]) {
      ending ??= reader.read(piece);
      for (const { i, html } of reader.changes()) blocks[i] = html;
    }
    assert.equal(reader.text(), 'Año — `ls`\n\n[x](/panel)');
    assert.equal(blocks.join(''), '<p>Año — <code>ls</code></p>\n<p><span>x</span></p>\n');
    assert.deepEqual(ending, { end: true, basis: 'mixed', refs: ['/faq'], truncated: false });
  }
});

test('an error line ends the answer, and events are one line of data', () => {
  const reader = answerReader(() => undefined);
  assert.deepEqual(reader.read(new TextEncoder().encode('{"text":"a"}\n{"error":"unavailable"}\n')), { error: 'unavailable' });
  assert.equal(event({ i: 0, html: 'a\nb' }), 'data: {"i":0,"html":"a\\nb"}\n\n');
});

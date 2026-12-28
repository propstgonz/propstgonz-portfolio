import assert from 'node:assert/strict';
import test from 'node:test';
import { apply, extract, markUntranslated } from './localize.ts';

const page = (body: string, head = '') =>
  `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">${head}</head><body>${body}</body></html>`;

/** Translates with `change` and gives back the inside of <body>. */
function translate(body: string, change: (text: string) => string | null, target = 'de') {
  const html = page(body);
  const found = extract(html, target);
  const out = apply(html, found, found.segments.map((s) => change(s.text)));
  return out && /<body>([\s\S]*)<\/body>/.exec(out)![1];
}
const texts = (body: string, target = 'de') => extract(page(body), target).segments.map((s) => s.text);
const upper = (text: string) => text.replace(/(<\/?x?\d+\/?>)|([^<]+|<)/g, (_, tag, rest) => tag ?? rest.toUpperCase());

test('an identity translation leaves every byte but the language', () => {
  const html = page(
    `\n  <p>Fish &amp; chips,   <a href='/a?b=1&amp;c=2' title="x > y">here</a>.\n  </p>\n  <img src=x.png alt="A &quot;dog&quot;">`,
    '<title>Hi &amp; bye</title><meta name="description" content="About">',
  );
  const found = extract(html, 'de');
  const out = apply(html, found, found.segments.map((s) => s.text));
  assert.equal(out, html.replace('<html lang="en">', '<html data-translated lang="de">'));
});

test('inline elements are numbered, and can change places', () => {
  const body = '<p>Read <a href="/one" id="a">the <em>docs</em></a> or <code>rm &lt;file&gt;</code><br>now</p>';
  assert.deepEqual(texts(body), ['Read <1>the <2>docs</2></1> or <x3>rm <file></x3><4/>now']);
  assert.equal(
    translate(body, () => '<4/>Jetzt <x3>anything <b></x3> oder <1><2>Doku</2> lesen</1>'),
    '<p><br>Jetzt <code>rm &lt;file&gt;</code> oder <a href="/one" id="a"><em>Doku</em> lesen</a></p>',
  );
});

test('entities, a lone "<" and the white space around', () => {
  assert.deepEqual(texts('<p>\n  a &lt; b &amp;&nbsp;c \n</p>'), ['a < b &\u00a0c']);
  assert.equal(translate('<p>\n  a &lt; b \n</p>', () => ' x < y & "z" '), '<p>\n  x &lt; y &amp; &quot;z&quot; \n</p>');
  assert.equal(translate('<p>one<!-- c --> two</p>', upper), '<p>ONE<!-- c --> TWO</p>');
});

test('code, pre, scripts and translate="no" are not touched', () => {
  const body =
    '<pre><code>let a</code></pre><script>var x = "<p>no</p>"</script><style>a{}</style><svg><title>no</title></svg>' +
    '<p translate="no">Ubuntu</p><p><code>npm</code></p><div translate="no"><img alt="no"></div>' +
    '<textarea placeholder="Write">typed</textarea><p>Hi <span translate="no">Docker</span></p>';
  assert.deepEqual(texts(body), ['Write', 'Hi <x1>Docker</x1>']);
  assert.equal(
    translate(body, upper),
    body.replace('"Write"', '"WRITE"').replace('Hi <span', 'HI <span'),
  );
});

test('attributes keep their quotes, also inside a segment', () => {
  const body = `<p>See <a href="/x" title='It is'>this</a> <img alt="A dog" src="d.png"></p><input data-t-sent="Sent!">`;
  assert.equal(
    translate(body, upper),
    `<p>SEE <a href="/x" title='IT IS'>THIS</a> <img alt="A DOG" src="d.png"></p><input data-t-sent="SENT!">`,
  );
  assert.equal(
    translate('<a title=\'t\' href="/">x</a>', () => `d'or "`),
    '<a title=\'d&#39;or &quot;\' href="/">d\'or &quot;</a>',
  );
  const head = '<meta property="og:title" content="Me"><meta property="og:url" content="https://x.test">';
  const found = extract(page('', head), 'de');
  assert.deepEqual(found.segments.map((s) => s.text), ['Me']);
});

test('a menu of links gives one segment per link', () => {
  const body = '<nav>\n <a href="/a">Projects</a> · <a href="/b"><b>Blog</b><span>3</span></a>\n</nav>';
  assert.deepEqual(texts(body), ['Projects', 'Blog']);
  assert.deepEqual(texts('<p>Loose<div>Block</div>More <a href="/">x<div>y</div></a></p>'), ['Loose', 'Block', 'More', 'x', 'y']);
});

test('a Spanish block in an English page', () => {
  const html = page('<p>Hello</p><div lang="es"><p title="Aviso">Hola</p></div>', '<title lang="es">Entrada</title>');
  const sources = (target: string) => extract(html, target).segments.map((s) => `${s.lang}:${s.text}`).sort();
  assert.deepEqual(sources('es'), ['en:Hello']);
  assert.deepEqual(sources('en'), ['es:Aviso', 'es:Entrada', 'es:Hola']);
  assert.deepEqual(sources('de'), ['en:Hello', 'es:Aviso', 'es:Entrada', 'es:Hola']);

  const run = (target: string) => {
    const found = extract(html, target);
    return apply(html, found, found.segments.map((s) => upper(s.text)))!;
  };
  assert.match(run('es'), /<html data-translated lang="es">.*<p>HELLO<\/p><div lang="es"><p title="Aviso">Hola<\/p>/);
  assert.match(run('en'), /<title lang="en">ENTRADA<\/title>.*<p>Hello<\/p><div lang="en"><p title="AVISO">HOLA<\/p>/);
  assert.match(run('de'), /<div lang="de">/);
});

test('a hostile translation never gives markup', () => {
  const body = '<p>Go <a href="/x" id="go">here</a> <img src="a.png" alt="pic"></p>';
  const broken = [
    'no tags at all',
    '<1>here</1>',
    '<1>a</1><1>b</1><2/>',
    '<1>a</1><2/><2/>',
    '<1>a<2/>',
    'a</1><1><2/>',
    '<x1>a</x1><2/>',
    '<1/><2/>',
    '<1>a</1><2/><3/>',
    null,
  ];
  for (const bad of broken) assert.equal(translate(body, (t) => (t === 'pic' ? t : bad)), null, String(bad));

  const hostile = '" onload="alert(1)"><script>alert(1)</script>';
  const out = translate(body, (t) => (t === 'pic' ? hostile : `<1>${hostile}</1><2/>`))!;
  assert.ok(!out.includes('<script'));
  assert.equal(out.match(/<[a-z]+/g)!.join(), '<p,<a,<img');
  assert.match(out, /<a href="\/x" id="go">&quot; onload=&quot;/);
  assert.match(out, /alt="&quot; onload=&quot;alert\(1\)&quot;&gt;&lt;script&gt;/);
});

test('rtl languages, nothing to translate, and the mark', () => {
  const html = page('<p>Hi</p>');
  assert.match(apply(html, extract(html, 'ar'), ['مرحبا'])!, /<html data-translated dir="rtl" lang="ar">/);
  assert.equal(apply(html, extract(html, 'en'), []), html);
  assert.match(markUntranslated(html, 'de'), /<html data-untranslated="de" lang="en">/);
});

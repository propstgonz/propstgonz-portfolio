import assert from 'node:assert/strict';
import test from 'node:test';
import { languages, normalize, pickLanguage } from './languages.ts';

test('normalize: the language alone, except Chinese and Portuguese', () => {
  const cases = {
    de: 'de', 'DE-at': 'de', 'en-US': 'en', iw: 'he',
    zh: 'zh-Hans', 'zh-CN': 'zh-Hans', 'zh-TW': 'zh-Hant', 'zh-HK': 'zh-Hant', 'zh-Hant-CN': 'zh-Hant',
    pt: 'pt-BR', 'pt-BR': 'pt-BR', 'pt-PT': 'pt-PT', 'pt-AO': 'pt-PT',
  };
  for (const [tag, expected] of Object.entries(cases)) assert.equal(normalize(tag), expected, tag);
  for (const bad of ['', '*', 'x-klingon', 'original', 'zz', 'und', 'de_DE', '../de', 'a'.repeat(10_000), undefined, 3]) {
    assert.equal(normalize(bad), undefined, String(bad).slice(0, 20));
  }
});

test('pickLanguage: the cookie, then Accept-Language by q', () => {
  assert.equal(pickLanguage('de-DE,de;q=0.9,en;q=0.8'), 'de');
  assert.equal(pickLanguage('en;q=0.5, fr;q=0.9'), 'fr');
  assert.equal(pickLanguage('de;q=0, *, x-klingon, it;q=0.1'), 'it');
  assert.equal(pickLanguage('de', 'fr'), 'fr');
  assert.equal(pickLanguage('de', 'original'), undefined);
  assert.equal(pickLanguage('de', 'x-klingon'), 'de');
  assert.equal(pickLanguage(null), undefined);
  assert.equal(pickLanguage('*'), undefined);
  assert.equal(pickLanguage('de,'.repeat(10_000)), undefined);
});

test('the options of the picker: each in its own language, once', () => {
  const byTag = new Map(languages.map((l) => [l.tag, l.name]));
  assert.equal(byTag.size, languages.length);
  assert.equal(byTag.get('de'), 'Deutsch');
  assert.equal(byTag.get('es'), 'Español');
  for (const tag of ['en', 'zh-Hans', 'zh-Hant', 'pt-BR', 'pt-PT', 'ar']) assert.ok(byTag.has(tag), tag);
  for (const tag of ['zh', 'pt', 'iw']) assert.ok(!byTag.has(tag), tag);
  for (const { tag } of languages) assert.equal(normalize(tag), tag);
});

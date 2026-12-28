import assert from 'node:assert/strict';
import test from 'node:test';
import { linkedPaths, pagePaths, sitemapPaths } from './items.ts';
import type { Computer, PostSummary, Project } from '../types/content';

test('sitemapPaths: docs only when there are, slugs encoded', () => {
  const projects = [{ slug: 'a&b', hasDoc: true }, { slug: 'plain', hasDoc: false }] as Project[];
  const paths = sitemapPaths(projects, [{ slug: 'año' }] as PostSummary[]);
  assert.deepEqual(paths.slice(9), ['/projects/a%26b', '/projects/a%26b/docs', '/projects/plain', '/posts/a%C3%B1o']);
});

test('pagePaths: the sitemap, then the rigs', () => {
  const paths = pagePaths([], [], [{ id: 'main pc' }] as Computer[]);
  assert.deepEqual(paths, [...sitemapPaths([], []), '/rigs/main%20pc']);
});

test('linkedPaths: only pages of the site, each once, in the order of the page', () => {
  const html =
    '<link rel="icon" href="/favicon.svg"><a href="/projects">a</a><a data-href="/faq" href="/#top">b</a>' +
    '<a class="x" href="/contact?from=home">c</a><a href="/projects#web">d</a><a href="https://x.y/blog">e</a>';
  assert.deepEqual(linkedPaths(html, ['/', '/contact', '/projects', '/blog', '/faq']), ['/projects', '/', '/contact']);
});

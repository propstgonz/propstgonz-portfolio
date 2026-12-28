import assert from 'node:assert/strict';
import test from 'node:test';
import { pagePaths, sitemapPaths } from './items.ts';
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

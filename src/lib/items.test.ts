import assert from 'node:assert/strict';
import test from 'node:test';
import { sitemapPaths } from './items.ts';
import type { PostSummary, Project } from '../types/content';

test('sitemapPaths: docs only when there are, slugs encoded', () => {
  const projects = [{ slug: 'a&b', hasDoc: true }, { slug: 'plain', hasDoc: false }] as Project[];
  const paths = sitemapPaths(projects, [{ slug: 'año' }] as PostSummary[]);
  assert.deepEqual(paths.slice(9), ['/projects/a%26b', '/projects/a%26b/docs', '/projects/plain', '/posts/a%C3%B1o']);
});

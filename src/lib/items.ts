// Projects and posts as the columns and the lists show them
import type { Computer, PostSummary, Project } from '../types/content';
import { thumbSrc } from './thumbs.ts';

export interface Item {
  id: string;
  label: string;
  href: string;
  summary?: string;
  image?: string;
  /** Number of things inside a folder */
  count?: number;
  /** The label is a name: never translated */
  name?: boolean;
  /** Language of the label and the summary, if not the site's */
  lang?: string;
}

export const projectItems = (projects: Project[]): Item[] =>
  projects.map((p) => ({
    id: p.slug,
    label: p.name,
    name: true,
    summary: p.tagline,
    href: `/projects/${p.slug}`,
    image: p.image && thumbSrc(p.slug, p.image, 'project'),
  }));

export const postItems = (posts: PostSummary[]): Item[] =>
  posts.map((p) => ({
    id: p.slug,
    label: p.title,
    lang: 'es',
    summary: p.description,
    href: `/posts/${p.slug}`,
    image: p.image?.url && thumbSrc(p.slug, p.image.url, 'post'),
  }));

export const projectLinks = (p: Project) =>
  [
    { href: p.repo, label: 'Source code' },
    { href: p.extraRepo, label: 'Backend code' },
    { href: p.live, label: 'Live site' },
  ].filter((l): l is { href: string; label: string } => !!l.href);

/** Every public page, for the sitemap */
export const sitemapPaths = (projects: Project[], posts: PostSummary[]) => [
  '/', '/projects', '/rigs', '/blog', '/stack', '/faq', '/links', '/changelog', '/contact',
  ...projects.flatMap((p) => {
    const card = `/projects/${encodeURIComponent(p.slug)}`;
    return p.hasDoc ? [card, `${card}/docs`] : [card];
  }),
  ...posts.map((p) => `/posts/${encodeURIComponent(p.slug)}`),
];

/** The public pages and those of the rigs, which the sitemap leaves out */
export const pagePaths = (projects: Project[], posts: PostSummary[], rigs: Computer[]) => [
  ...sitemapPaths(projects, posts),
  ...rigs.map((r) => `/rigs/${encodeURIComponent(r.id)}`),
];

/** Those of `paths` that a page links to, in the order of its links */
export function linkedPaths(html: string, paths: string[]): string[] {
  const links = new Set([...html.matchAll(/\shref="([^"?#]+)/g)].map((match) => match[1]));
  return [...links].filter((link) => paths.includes(link));
}

/** '2026-02-03' → '3 de febrero de 2026' */
export const longDate = (date: string) =>
  new Date(date).toLocaleDateString('es-ES', { dateStyle: 'long', timeZone: 'UTC' });

/** '2026-08-01' → 'August 2026' */
export const monthYear = (date: string) =>
  new Date(date).toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });

// Projects and posts as the columns and the lists show them
import type { PostSummary, Project } from '../types/content';
import { thumbSrc } from './thumbs';

export interface Item {
  id: string;
  label: string;
  href: string;
  summary?: string;
  image?: string;
  /** Number of things inside a folder */
  count?: number;
}

export const projectItems = (projects: Project[]): Item[] =>
  projects.map((p) => ({
    id: p.slug,
    label: p.name,
    summary: p.tagline,
    href: `/projects/${p.slug}`,
    image: p.image && thumbSrc(p.slug, p.image, 'project'),
  }));

export const postItems = (posts: PostSummary[]): Item[] =>
  posts.map((p) => ({
    id: p.slug,
    label: p.title,
    summary: p.description,
    href: `/posts/${p.slug}`,
    image: p.image?.url && thumbSrc(p.slug, p.image.url, 'post'),
  }));

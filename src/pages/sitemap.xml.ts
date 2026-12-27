import type { APIRoute } from 'astro';
import { loadSite } from '../lib/backend';
import { sitemapPaths } from '../lib/items';

const escapes: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' };

export const GET: APIRoute = async ({ site, url }) => {
  const { projects, posts } = await loadSite();
  // loadSite goes on without posts: better a 500 than a sitemap with half the site
  if (!posts) throw new Error('No posts for the sitemap');

  const urls = sitemapPaths(projects, posts).map((path) => {
    const href = new URL(path, site ?? url.origin).href;
    return `  <url><loc>${href.replace(/[&<>"']/g, (c) => escapes[c])}</loc></url>`;
  });
  const xml = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...urls,
    '</urlset>',
    '',
  ].join('\n');

  return new Response(xml, { headers: { 'content-type': 'application/xml; charset=utf-8' } });
};

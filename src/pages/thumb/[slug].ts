import type { APIRoute } from 'astro';
import { getPosts, getProjects } from '../../lib/backend';
import { isRemote, thumbnail } from '../../lib/thumbs';

// The address of the picture always comes from the backend, never from the visitor
export const GET: APIRoute = async ({ params, url, redirect }) => {
  const image = url.searchParams.has('project')
    ? (await getProjects()).find((p) => p.slug === params.slug)?.image
    : (await getPosts()).find((p) => p.slug === params.slug)?.image?.url;
  if (!image || !isRemote(image)) return new Response(null, { status: 404 });

  try {
    return new Response(new Uint8Array(await thumbnail(image)), {
      headers: { 'Content-Type': 'image/webp', 'Cache-Control': 'public, max-age=86400' },
    });
  } catch (err) {
    console.error('[thumb]', err);
    return redirect(new URL(image).href);
  }
};

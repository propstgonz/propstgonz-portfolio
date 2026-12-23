// Small copies of the pictures of posts and projects, kept in memory (see pages/thumb/[slug].ts)
import { createHash } from 'node:crypto';
import sharp from 'sharp';

const MAX_BYTES = 15 * 1024 * 1024;
const MAX_KEPT = 100;

export const isRemote = (image: string) => /^https?:\/\//i.test(image);

/** Address of the small version of a picture. Files of this site are used as they are. */
export function thumbSrc(slug: string, image: string, kind: 'post' | 'project'): string {
  if (!isRemote(image)) return image;
  // changes with the picture, so browsers don't keep showing the old one
  const version = createHash('sha1').update(image).digest('hex').slice(0, 8);
  return `/thumb/${encodeURIComponent(slug)}?${kind === 'project' ? 'project&' : ''}v=${version}`;
}

async function shrink(url: string): Promise<Buffer> {
  const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
  if (!res.ok || !res.body) throw new Error(`${url} answered ${res.status}`);

  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body) {
    size += chunk.length;
    // leaving the loop also stops the download
    if (size > MAX_BYTES) throw new Error(`${url} is over 15 MB`);
    chunks.push(chunk);
  }

  return sharp(Buffer.concat(chunks))
    .rotate()
    .resize(224, 224, { fit: 'inside', withoutEnlargement: true })
    .webp()
    .toBuffer();
}

// the promise is kept, not the result: visitors arriving together share one download
const kept = new Map<string, Promise<Buffer>>();

export function thumbnail(url: string): Promise<Buffer> {
  let small = kept.get(url);
  if (!small) {
    small = shrink(url);
    small.catch(() => kept.delete(url));
    kept.set(url, small);
    if (kept.size > MAX_KEPT) kept.delete(kept.keys().next().value!);
  }
  return small;
}

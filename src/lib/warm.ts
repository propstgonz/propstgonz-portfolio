// Keeps the languages chosen in the panel translated: it asks the server itself for
// every page, as a browser waiting for a translation does. What is already stored costs
// nothing. The middleware imports it, so the rounds start with the first request.
import { env, getContent, getPosts, getProjects } from './backend';
import { sitemapPaths } from './items';
import { LANG_COOKIE, normalize } from './languages';

const SOON_MS = 60_000;
const EVERY_MS = 60 * 60_000;

let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;

/** A round in a minute: after a change from the panel, before anyone asks. */
export function warmSoon(): void {
  clearTimeout(timer);
  timer = setTimeout(round, SOON_MS);
  timer.unref();
}

async function round(): Promise<void> {
  if (running) {
    again = true;
    return;
  }
  running = true;
  let translated = 0;
  try {
    const [content, projects, posts] = await Promise.all([getContent(), getProjects(), getPosts()]);
    if (!content.features?.translate) return;
    const paths = [
      ...sitemapPaths(projects, posts),
      ...content.rigs.map((rig) => `/rigs/${encodeURIComponent(rig.id)}`),
    ];
    const languages = new Set(content.features.languages.map(normalize).filter((l) => l !== undefined));

    for (const lang of languages) {
      let failed = 0;
      // one after another: nobody is waiting
      for (const path of paths) {
        const res = await fetch(`http://127.0.0.1:${env('PORT') || 4321}${path}`, {
          headers: { 'x-translate': '1', cookie: `${LANG_COOKIE}=${lang}` },
          signal: AbortSignal.timeout(130_000),
        });
        await res.arrayBuffer();
        if (res.status === 429) return;
        if (res.status === 204 && ++failed === 2) break;
        if (res.headers.has('x-translated')) translated++;
      }
    }
  } catch (err) {
    console.error('[warm]', (err as Error).message);
  } finally {
    running = false;
    if (translated) console.log(`[warm] translated ${translated} pages`);
    if (again) {
      again = false;
      warmSoon();
    }
  }
}

warmSoon();
setInterval(round, EVERY_MS).unref();

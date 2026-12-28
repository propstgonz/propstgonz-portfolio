// Translations ready before anyone asks for them: every page in the languages chosen in
// the panel, and the pages a translated one links to. The texts of all those pages go
// together and each one once, so what they share is only asked for the first time.
import { env, getContent, getPosts, getProjects, translate, type Translation } from './backend';
import { linkedPaths, pagePaths } from './items';
import { LANG_COOKIE, normalize } from './languages';
import { extract } from './localize';

const SOON_MS = 60_000;
// as long as the backend waits after a failure of Gemini
const RETRY_MS = 2 * 60_000;
const EVERY_MS = 60 * 60_000;
// three full batches of the backend, which are the ones it asks for at the same time
const CHUNK = 120;

let running = false;
let again = false;
let timer: ReturnType<typeof setTimeout> | undefined;
/** Language and path → until when there is no need to prepare it */
const ready = new Map<string, number>();

const allPaths = async () => {
  const [content, projects, posts] = await Promise.all([getContent(), getProjects(), getPosts()]);
  return pagePaths(projects, posts, content.rigs);
};

/** Asks for the texts of these pages that have no translation yet. False if any is still missing. */
async function prepare(paths: string[], lang: string, ip: string): Promise<boolean> {
  try {
    const texts = new Map<string, Translation['segments'][number]>();
    for (const path of paths) {
      // the page as it was written; with x-translate it does not count as a visit
      const res = await fetch(`http://127.0.0.1:${env('PORT') || 4321}${path}`, {
        headers: { 'x-translate': '1', cookie: `${LANG_COOKIE}=original` },
        signal: AbortSignal.timeout(10_000),
      });
      const html = await res.text();
      if (!res.ok) continue;
      for (const { text, lang: written } of extract(html, lang).segments) {
        const key = `${written} ${text}`;
        if (!texts.has(key)) texts.set(key, { text, lang: written, page: path });
      }
    }

    const segments = [...texts.values()];
    const stored = await translate({ lang, segments }, ip);
    if (!stored.texts) return false;
    const missing = segments.filter((_, i) => stored.texts![i] === null);

    let done = 0;
    // one chunk after another, so that a visitor's page never queues behind all of them
    for (let i = 0; i < missing.length; i += CHUNK) {
      const res = await translate({ lang, segments: missing.slice(i, i + CHUNK), wait: true }, ip);
      const arrived = res.texts?.filter((text) => text !== null).length;
      // over a limit, or Gemini is failing
      if (!arrived) break;
      done += arrived;
    }
    if (done) console.log(`[warm] ${lang}: ${done} texts of ${paths.length} pages`);
    return done === missing.length;
  } catch (err) {
    console.error('[warm]', lang, (err as Error).message);
    return false;
  }
}

/** The pages that this one links to, while the visitor reads it. */
export async function prepareLinked(html: string, lang: string, ip: string): Promise<void> {
  const known = await allPaths().catch(() => []);
  const paths = linkedPaths(html, known).filter((path) => (ready.get(`${lang} ${path}`) ?? 0) < Date.now());
  if (!paths.length) return;
  const note = (ms: number) => {
    for (const path of paths) ready.set(`${lang} ${path}`, Date.now() + ms);
  };
  // before starting, or the next page would ask for the same ones
  note(EVERY_MS);
  if (!(await prepare(paths, lang, ip))) note(RETRY_MS);
}

/** A round in a minute: after a change from the panel, before anyone asks. */
export function warmSoon(): void {
  ready.clear();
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
  try {
    const { features } = await getContent();
    if (!features?.translate) return;
    const paths = await allPaths();
    const languages = new Set(features.languages.map(normalize).filter((lang) => lang !== undefined));
    // the loopback address: no visitor is waiting, so the careful model and no limit per IP
    for (const lang of languages) await prepare(paths, lang, '127.0.0.1');
  } catch (err) {
    console.error('[warm]', (err as Error).message);
  } finally {
    running = false;
    if (again) {
      again = false;
      warmSoon();
    }
  }
}

warmSoon();
setInterval(round, EVERY_MS).unref();

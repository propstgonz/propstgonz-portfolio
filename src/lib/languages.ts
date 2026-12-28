// The languages the site can be translated to: what is asked for → the one used.
export const LANG_COOKIE = 'propstgonz-lang';

// longer than any real tag or header is somebody trying things
const MAX_TAG = 35;
const MAX_HEADER = 1000;

/** Any language tag → the one we use; undefined if it is not a real language. */
export function normalize(tag: unknown): string | undefined {
  if (typeof tag !== 'string' || tag.length > MAX_TAG) return;
  let locale: Intl.Locale;
  try {
    locale = new Intl.Locale(tag.trim());
  } catch {
    return;
  }
  const { language } = locale;
  const named = new Intl.DisplayNames(['en'], { type: 'language', fallback: 'none' }).of(language);
  if (!named || !Intl.DateTimeFormat.supportedLocalesOf([language]).length) return;
  // only the language, except where one is not enough
  if (language === 'zh') return (locale.script ?? locale.maximize().script) === 'Hant' ? 'zh-Hant' : 'zh-Hans';
  if (language === 'pt') return (locale.region ?? 'BR') === 'BR' ? 'pt-BR' : 'pt-PT';
  return language;
}

/** The language picked by hand or, without one, the browser's. Undefined: don't translate. */
export function pickLanguage(acceptLanguage: string | null | undefined, cookie?: string): string | undefined {
  if (cookie === 'original') return;
  const picked = normalize(cookie);
  if (picked) return picked;
  if (!acceptLanguage || acceptLanguage.length > MAX_HEADER) return;

  return acceptLanguage
    .split(',')
    .map((entry) => {
      const [tag, ...params] = entry.split(';');
      const q = params.map((p) => p.trim()).find((p) => p.startsWith('q='));
      return { tag: tag.trim(), q: q ? Number(q.slice(2)) : 1 };
    })
    .filter((e) => e.q > 0)
    .sort((a, b) => b.q - a.q)
    .map((e) => normalize(e.tag))
    .find(Boolean);
}

function options(): { tag: string; name: string }[] {
  const letters = 'abcdefghijklmnopqrstuvwxyz';
  const tags = ['zh-Hans', 'zh-Hant', 'pt-BR', 'pt-PT'];
  for (const a of letters) {
    // normalize gives back the code itself only for a current two-letter one
    for (const b of letters) if (normalize(a + b) === a + b) tags.push(a + b);
  }
  return tags
    .map((tag) => {
      const [first, ...rest] = new Intl.DisplayNames([tag], { type: 'language' }).of(tag)!;
      return { tag, name: first.toLocaleUpperCase(tag) + rest.join('') };
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'en'));
}

/** The options of the picker, each in its own language. */
// pure: the browser's bundle only wants LANG_COOKIE
export const languages = /* @__PURE__ */ options();

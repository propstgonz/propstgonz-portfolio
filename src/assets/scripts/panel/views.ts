// The screens of the content: a section, the list of posts or projects, and one of them
import { api, json } from './api';
import { ask, button, h, tag } from './dom';
import { editor, leave } from './editor';
import { control, group, type Field } from './fields';

export interface Section {
  label: string;
  kind: 'object' | 'list';
  title?: string;
  fields: Field[];
}

type Item = { slug: string; draft?: boolean; [field: string]: unknown };
export type Kind = 'posts' | 'projects';

// the address of each kind in the panel
const HASH = { posts: '#blog', projects: '#proyectos' };

export const title = (text: string, ...extra: HTMLElement[]) =>
  h(
    'div',
    { className: 'flex flex-wrap items-center gap-3 mb-4' },
    h('h1', { className: 'font-mono text-lg font-semibold m-0 mr-auto min-w-0 wrap-anywhere' }, text),
    ...extra,
  );

type Counts = Record<'requests' | 'errors' | 'input' | 'output', number>;

/** What Gemini was used in the last 30 days: only the days with something. */
async function aiUsage() {
  const days = await api<{ day: string; chat: Counts; translate: Counts; languages: Record<string, number> }[]>('ai-usage');
  const row = (cell: 'th' | 'td', ...cells: string[]) =>
    h('tr', {}, ...cells.map((text) => h(cell, { className: 'text-left font-normal py-1.5 pr-5 border-b border-b1' }, text)));
  const used = ({ requests, errors, input, output }: Counts) =>
    requests ? `${requests} (${errors} con error), ${(input + output).toLocaleString('es-ES')} tokens` : '—';
  const rows = days
    .filter(({ chat, translate }) => chat.requests || translate.requests)
    .map(({ day, chat, translate, languages }) =>
      row('td', day, used(chat), used(translate), Object.entries(languages).map(([l, n]) => `${l} ${n}`).join(', ')),
    );
  return h(
    'div',
    { className: 'mt-8 overflow-x-auto text-sm' },
    h('h2', { className: 'font-mono font-semibold mb-2' }, 'Consumo de los últimos 30 días'),
    rows.length
      ? h('table', {}, h('thead', {}, row('th', 'Día', 'Asistente', 'Traducción', 'Peticiones por idioma')), h('tbody', {}, ...rows))
      : h('p', { className: 'panel-help' }, 'Todavía no se ha usado.'),
  );
}

/** A whole section of the content (about, faq...): one form, one save. */
export async function sectionView(name: string, section: Section) {
  const content = await api<Record<string, unknown>>('content');
  const form =
    section.kind === 'object'
      ? group(section.fields, content[name] as Record<string, unknown>)
      : control({ name, label: '', type: 'list', fields: section.fields, title: section.title }, content[name] ?? []);

  return h(
    'div',
    {},
    title(section.label),
    editor([form.el], () => api(`content/${name}`, { method: 'PUT', ...json({ value: form.value() }) })),
    name === 'ai' && (await aiUsage()),
  );
}

const state = (draft: unknown) => (draft ? tag('Borrador', 'tag-amber') : tag('Publicado', 'tag-green'));

/** All posts or all projects. Projects can be moved up and down. */
export async function itemsView(kind: Kind, section: Section, reload: () => void) {
  const items = await api<Item[]>(kind);
  const error = h('p', { className: 'panel-error', role: 'alert' });

  const move = async (index: number, step: -1 | 1) => {
    const slugs = items.map((i) => i.slug);
    [slugs[index], slugs[index + step]] = [slugs[index + step], slugs[index]];
    try {
      await api('projects-order', { method: 'PUT', ...json({ slugs }) });
      reload();
    } catch (err) {
      error.textContent = (err as Error).message;
    }
  };

  const rows = items.map((item, i) =>
    h(
      'li',
      { className: 'flex items-center gap-1' },
      h(
        'a',
        {
          href: `${HASH[kind]}/${item.slug}`,
          className: 'card flex flex-1 min-w-0 flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 min-h-11 no-underline text-text hover:border-amber-d',
        },
        h('span', { className: 'font-mono text-sm flex-1 min-w-40 wrap-anywhere' }, String(item[section.title!] ?? item.slug)),
        typeof item.pubDate === 'string' && h('span', { className: 'panel-help' }, item.pubDate),
        state(item.draft),
      ),
      kind === 'projects' && button('↑', () => move(i, -1), 'btn-small', { disabled: i === 0, 'aria-label': 'Subir' }),
      kind === 'projects' && button('↓', () => move(i, 1), 'btn-small', { disabled: i === items.length - 1, 'aria-label': 'Bajar' }),
    ),
  );

  return h(
    'div',
    { className: 'pb-10' },
    title(section.label, h('a', { href: `${HASH[kind]}/+`, className: 'btn-primary no-underline' }, '+ Nuevo')),
    error,
    rows.length
      ? h('ul', { className: 'flex flex-col gap-2 list-none m-0 p-0' }, ...rows)
      : h('p', { className: 'panel-help' }, 'Todavía no hay nada.'),
  );
}

// "¡Hola, mundo!" → "hola-mundo"
const slugify = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}_]+/gu, '-')
    .slice(0, 80)
    .replace(/^-+|-+$/g, '');

/** One post or project. slug is null while it is new. */
export async function itemView(kind: Kind, section: Section, slug: string | null) {
  let item: Item | undefined;
  if (slug === null) {
    // today, in the browser's time zone
    item = { slug: '', draft: true, pubDate: kind === 'posts' ? new Date().toLocaleDateString('sv-SE') : undefined };
  } else {
    item = (await api<Item[]>(kind)).find((i) => i.slug === slug);
    if (!item) throw new Error('No existe: puede que se haya borrado.');
  }

  // the draft box goes on top, the rest in the order of the schema
  const form = group(section.fields.filter((f) => f.name !== 'draft'), item);
  const draft = h('input', { type: 'checkbox', checked: item.draft === true, className: 'w-5 h-5 accent-amber' });

  const inputOf = (name: string) => {
    const label = section.fields.find((f) => f.name === name)!.label;
    return form.el.querySelector<HTMLInputElement>(`[data-field="${label}"] input`)!;
  };
  const slugInput = inputOf('slug');
  if (slug === null) {
    // proposed from the title until it is written by hand
    const name = inputOf(section.title!);
    let typed = false;
    slugInput.addEventListener('input', () => (typed = true));
    name.addEventListener('input', () => {
      if (!typed && !slugInput.readOnly) slugInput.value = slugify(name.value);
    });
  }

  const heading = title('Nuevo');
  const published = h('span', {});
  const link = h('a', { target: '_blank', className: 'btn-small no-underline' }, 'Ver en la web ↗');
  const remove = button('Borrar', async () => {
    const name = inputOf(section.title!).value || slug;
    const sure = await ask(`«${name}» se quitará de la web. La copia queda en la papelera del servidor.`, 'Borrar');
    if (!sure) return;
    try {
      const { warning } = await api(`${kind}/${slug}`, { method: 'DELETE' });
      leave();
      if (warning) await ask(warning, 'Vale', 'Cerrar');
      location.hash = HASH[kind];
    } catch (err) {
      await ask((err as Error).message, 'Vale', 'Cerrar');
    }
  }, 'btn-small btn-danger');

  // what the badge and the link say is what is saved, not what is on the form
  const showSaved = (isDraft: boolean) => {
    if (slug !== null) heading.querySelector('h1')!.textContent = inputOf(section.title!).value;
    slugInput.readOnly = slug !== null;
    remove.hidden = slug === null;
    published.replaceChildren(slug === null ? tag('Sin guardar') : state(isDraft));
    link.hidden = slug === null || isDraft;
    link.href = kind === 'posts' ? `/posts/${slug}` : `/projects/${slug}`;
  };
  heading.append(published, link, remove);
  showSaved(item.draft === true);

  const save = async () => {
    const value: Record<string, unknown> = { ...form.value(), draft: draft.checked };
    const body = json(value);
    const result = slug === null
      ? await api(kind, { method: 'POST', ...body })
      : await api(`${kind}/${slug}`, { method: 'PUT', ...body });
    if (slug === null) {
      slug = value.slug as string;
      // same screen, now with its own address
      history.replaceState(null, '', `${HASH[kind]}/${slug}`);
    }
    showSaved(value.draft as boolean);
    return result;
  };

  return h(
    'div',
    {},
    h('a', { href: HASH[kind], className: 'inline-block py-2 font-mono text-xs text-text3 hover:text-amber' }, `← ${section.label}`),
    heading,
    editor(
      [
        h(
          'label',
          { className: 'card flex items-center gap-2.5 px-3 min-h-11 cursor-pointer font-mono text-sm' },
          draft,
          'Borrador (no se ve en la web)',
        ),
        form.el,
      ],
      save,
    ),
  );
}

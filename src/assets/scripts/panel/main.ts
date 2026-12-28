// The panel: menu, what each address shows, and leaving without losing changes
import { api, logIn } from './api';
import { ask, h } from './dom';
import { isDirty, leave, trySave } from './editor';
import { messagesView, unreadCount } from './messages';
import { reportsView } from './reports';
import { itemsView, itemView, sectionView, type Kind, type Section } from './views';

const view = document.getElementById('view')!;
const menu = document.getElementById('menu')!;
const KINDS: Record<string, Kind> = { blog: 'posts', proyectos: 'projects' };

const unread = h('span', { className: 'ml-1.5 px-1.5 rounded-full bg-amber text-bg font-bold', hidden: true });
const showUnread = (count: number) => {
  unread.textContent = String(count);
  unread.hidden = !count;
};

let schema: Record<string, Section>;
let renders = 0;

function screen(page: string, rest: string) {
  if (page === 'mensajes') return messagesView(rest, showUnread);
  if (page === 'reportes') return reportsView(rest);
  const kind = KINDS[page];
  if (kind) {
    return rest
      ? itemView(kind, schema[kind], rest === '+' ? null : rest)
      : itemsView(kind, schema[kind], render);
  }
  if (Object.hasOwn(schema, page)) return sectionView(page, schema[page]);
  throw new Error('Esa pantalla no existe.');
}

async function render() {
  const turn = ++renders;
  leave();
  const [page, ...rest] = (decodeURIComponent(location.hash.slice(1)) || 'mensajes').split('/');
  menu.querySelectorAll('a').forEach((a) => {
    a.ariaCurrent = a.hash === `#${page}` ? 'page' : null;
  });
  view.replaceChildren(h('p', { className: 'panel-help' }, 'Cargando…'));
  let content: HTMLElement;
  try {
    content = await screen(page, rest.join('/'));
  } catch (err) {
    content = h('p', { className: 'panel-error', role: 'alert' }, (err as Error).message);
  }
  // another address was opened while this one was loading
  if (turn === renders) view.replaceChildren(content);
}

async function start() {
  if (document.body.dataset.session === 'no') await logIn();
  schema = await api<Record<string, Section>>('schema');
  const link = (hash: string, ...label: (string | HTMLElement)[]) =>
    h('a', { href: `#${hash}`, className: 'panel-nav' }, ...label);
  const sections = Object.keys(schema).filter((name) => !Object.values(KINDS).includes(name as Kind));
  menu.replaceChildren(
    link('mensajes', 'Mensajes', unread),
    link('reportes', 'Reportes'),
    ...Object.entries(KINDS).map(([hash, kind]) => link(hash, schema[kind].label)),
    ...sections.map((name) => link(name, schema[name].label)),
  );
  unreadCount().then(showUnread, () => {});
  await render();
}

window.addEventListener('hashchange', async (event) => {
  if (!schema) return;
  if (isDirty()) {
    const target = location.hash;
    // stay where the changes are while asking
    history.replaceState(null, '', event.oldURL);
    if (!(await ask('Hay cambios sin guardar.', 'Salir sin guardar', 'Seguir editando'))) return;
    history.replaceState(null, '', target || '#');
  }
  render();
});

window.addEventListener('beforeunload', (event) => {
  if (isDirty()) event.preventDefault();
});

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
    event.preventDefault();
    trySave();
  }
});

document.getElementById('logout')!.addEventListener('click', async () => {
  await fetch('/api/panel/logout', { method: 'POST' });
  location.reload();
});

start().catch((err) => {
  view.replaceChildren(h('p', { className: 'panel-error', role: 'alert' }, (err as Error).message));
});

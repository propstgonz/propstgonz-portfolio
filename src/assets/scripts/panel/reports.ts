// The weekly visit reports: the totals of every week and, while its visits are kept, the
// same report that goes by mail
import { api } from './api';
import { h, table } from './dom';
import { title } from './views';

interface Week {
  id: string; // its Monday
  views: number;
  visitors: number;
  newVisitors?: number;
  bots?: number;
  lan?: number;
  sentAt?: string;
  detail: boolean;
}

interface Report {
  range: string;
  tables: { title: string; note?: string; head?: string[]; rows?: (string | number)[][] }[];
}

const day = (id: string, plus = 0) => {
  const date = new Date(`${id}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + plus);
  return date;
};
const name = (id: string) =>
  new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
    .formatRange(day(id), day(id, 6));

const sent = (week: Week) => {
  if (week.sentAt) return new Date(week.sentAt).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' });
  return day(week.id, 7).getTime() > Date.now() ? 'en curso' : 'sin enviar';
};

async function listView() {
  const weeks = await api<Week[]>('reports');
  return h(
    'div',
    { className: 'flex flex-col gap-4 pb-10' },
    title('Reportes'),
    h('p', { className: 'panel-help' }, 'El de cada semana llega por correo el lunes a partir de las 08:00.'),
    table(
      ['Semana', 'Visitas', 'Visitantes', 'Nuevos', 'Bots', 'Red local', 'Correo'],
      weeks.map((week) => [
        week.detail ? h('a', { href: `#reportes/${week.id}`, className: 'text-amber' }, name(week.id)) : name(week.id),
        week.views,
        week.visitors,
        week.newVisitors ?? '—',
        week.bots ?? '—',
        week.lan ?? '—',
        sent(week),
      ]),
    ),
  );
}

export async function reportsView(id: string) {
  if (!id) return listView();
  const { range, tables } = await api<Report>(`reports/${id}`);
  return h(
    'article',
    { className: 'flex flex-col gap-6 pb-10' },
    h('a', { href: '#reportes', className: 'self-start py-2 font-mono text-xs text-text3 hover:text-amber' }, '← Reportes'),
    title(range),
    ...tables.map(({ title: name, note, head, rows = [] }) =>
      h(
        'section',
        {},
        h('h2', { className: 'font-mono font-semibold mb-2' }, name),
        note && h('p', { className: 'panel-help' }, note),
        head && (rows.length ? table(head, rows) : h('p', { className: 'panel-help' }, 'Nada.')),
      ),
    ),
  );
}

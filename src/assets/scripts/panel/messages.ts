// Messages of the contact form. Everything here was written by strangers: it is only
// ever shown as text
import { api, json } from './api';
import { ask, button, h, tag } from './dom';
import { title } from './views';

interface Message {
  id: string;
  at: string;
  name: string;
  email: string;
  message: string;
  read: boolean;
  file?: { name: string; size: number };
}

interface Inbox {
  messages: Message[];
  used: number;
  max: number;
}

function size(bytes: number): string {
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(units.length - 1, Math.floor(Math.log(bytes || 1) / Math.log(1024)));
  return `${(bytes / 1024 ** i).toLocaleString('es-ES', { maximumFractionDigits: 1 })} ${units[i]}`;
}

const date = (at: string) => new Date(at).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short' });

const loadInbox = () => api<Inbox>('messages');

export async function unreadCount(): Promise<number> {
  return (await loadInbox()).messages.filter((m) => !m.read).length;
}

const setRead = (id: string, read: boolean) => api(`messages/${id}`, { method: 'PUT', ...json({ read }) });

function listView({ messages, used, max }: Inbox) {
  return h(
    'div',
    { className: 'flex flex-col gap-4 pb-10' },
    title('Mensajes'),
    h(
      'div',
      { className: 'flex flex-col gap-1.5' },
      h('label', { className: 'panel-label', htmlFor: 'used' }, `Espacio de adjuntos: ${size(used)} de ${size(max)}`),
      h('progress', { id: 'used', className: 'w-full h-2 accent-amber', value: used, max }),
    ),
    messages.length
      ? h(
          'ul',
          { className: 'flex flex-col gap-2 list-none m-0 p-0' },
          ...messages.map((m) =>
            h(
              'li',
              {},
              h(
                'a',
                {
                  href: `#mensajes/${m.id}`,
                  className: `card block px-3 py-2.5 no-underline text-text hover:border-amber-d ${m.read ? '' : 'border-l-4 border-l-amber'}`,
                },
                h(
                  'span',
                  { className: 'flex flex-wrap items-center gap-x-3 gap-y-1' },
                  h('span', { className: `font-mono text-sm mr-auto wrap-anywhere ${m.read ? '' : 'font-bold'}` }, m.name),
                  !m.read && tag('Sin leer', 'tag-amber'),
                  m.file && tag(`Adjunto ${size(m.file.size)}`, 'tag-cyan'),
                  h('span', { className: 'panel-help' }, date(m.at)),
                ),
                h('span', { className: 'block text-sm text-text2 truncate' }, m.message),
              ),
            ),
          ),
        )
      : h('p', { className: 'panel-help' }, 'No hay mensajes.'),
  );
}

export async function messagesView(id: string, onUnread: (count: number) => void) {
  const inbox = await loadInbox();
  const message = inbox.messages.find((m) => m.id === id);
  if (message && !message.read) {
    await setRead(message.id, true);
    message.read = true;
  }
  onUnread(inbox.messages.filter((m) => !m.read).length);

  if (!id) return listView(inbox);
  if (!message) throw new Error('Ese mensaje ya no existe.');

  const { name, email, file } = message;
  const error = h('p', { className: 'panel-error', role: 'alert' });
  const attempt = (action: () => Promise<unknown>) => async () => {
    error.textContent = '';
    try {
      await action();
    } catch (err) {
      error.textContent = (err as Error).message;
    }
  };

  const download = attempt(async () => {
    // log in again first if the session expired, or the download would save the error
    await api('me');
    h('a', { href: `/api/panel/messages/${id}/file`, download: '' }).click();
  });

  const unread = attempt(async () => {
    await setRead(id, false);
    location.hash = '#mensajes';
  });

  const remove = attempt(async () => {
    const what = file ? 'el mensaje y su adjunto' : 'el mensaje';
    if (!(await ask(`Se borrará ${what} de «${name}». Es definitivo: no hay papelera.`, 'Borrar para siempre'))) return;
    await api(`messages/${id}`, { method: 'DELETE' });
    location.hash = '#mensajes';
  });

  return h(
    'article',
    { className: 'flex flex-col gap-4 pb-10' },
    h('a', { href: '#mensajes', className: 'self-start py-2 font-mono text-xs text-text3 hover:text-amber' }, '← Mensajes'),
    title(name),
    h('p', { className: 'm-0 font-mono text-sm text-text2 wrap-anywhere' }, `${email} · ${date(message.at)}`),
    h('p', { className: 'card p-4 m-0 text-base whitespace-pre-wrap wrap-anywhere' }, message.message),
    file
      ? h(
          'div',
          { className: 'card p-4 flex flex-wrap items-center gap-3' },
          h('span', { className: 'font-mono text-sm mr-auto min-w-0 wrap-anywhere' }, `${file.name} (${size(file.size)})`),
          button('Descargar', download),
          h('p', { className: 'w-full m-0 text-sm text-amber' }, 'Lo ha enviado un desconocido: no abras nada que no esperes.'),
        )
      : '',
    h(
      'div',
      { className: 'flex flex-wrap gap-2' },
      h(
        'a',
        {
          className: 'btn-primary no-underline',
          // the address is encoded so it cannot add fields to the mail
          href: `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${encodeURIComponent('Re: tu mensaje en propstgonz.baronette.es')}`,
        },
        'Responder',
      ),
      button('Marcar como no leído', unread),
      button('Borrar', remove, 'btn-small btn-danger'),
    ),
    error,
  );
}

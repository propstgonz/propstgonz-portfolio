// Draws a form from the fields of GET /admin/schema. Nothing here knows any section.
import { api, json, upload } from './api';
import { button, h, newId, tag } from './dom';

export interface Field {
  name: string;
  label: string;
  type:
    | 'text' | 'textarea' | 'markdown' | 'url' | 'image' | 'color' | 'date'
    | 'checkbox' | 'select' | 'strings' | 'list' | 'object';
  required?: boolean;
  max?: number;
  options?: string[];
  fields?: Field[];
  help?: string;
  /** In a list: the field each row is known by */
  title?: string;
}

export interface Control {
  el: HTMLElement;
  value: () => unknown;
}

/** Tells the view that something changed without typing (add, move, remove, upload). */
const changed = (el: HTMLElement) => el.dispatchEvent(new Event('input', { bubbles: true }));

const isEmpty = (value: unknown) =>
  value === '' || value === undefined || (Array.isArray(value) && !value.length);

/** The fields of an object, one under another. Empty ones are left out of the value. */
export function group(fields: Field[], data: Record<string, unknown> = {}) {
  const controls = fields.map((field) => [field, control(field, data[field.name])] as const);
  return {
    el: h('div', { className: 'flex flex-col gap-4' }, ...controls.map(([, c]) => c.el)),
    value: () =>
      Object.fromEntries(
        controls.map(([field, c]) => [field.name, c.value()]).filter(([, value]) => !isEmpty(value)),
      ),
  };
}

// label + input + help + place for an error. data-field lets an error find it
function wrap(field: Field, input: HTMLElement, ...extra: HTMLElement[]) {
  const id = (input.id ||= newId());
  return h(
    'div',
    { className: 'flex flex-col gap-1.5 min-w-0', 'data-field': field.label },
    h('label', { className: 'panel-label', htmlFor: id }, field.label + (field.required ? ' *' : '')),
    input,
    ...extra,
    field.help ? h('p', { className: 'panel-help' }, field.help) : '',
  );
}

export function control(field: Field, value: unknown): Control {
  const text = typeof value === 'string' ? value : '';

  switch (field.type) {
    case 'textarea': {
      const input = h('textarea', { className: 'field', rows: 4, value: text });
      return { el: wrap(field, input), value: () => input.value };
    }
    case 'markdown':
      return markdown(field, text);
    case 'image':
      return image(field, text);
    case 'checkbox': {
      const input = h('input', { type: 'checkbox', checked: value === true, className: 'w-5 h-5 accent-amber' });
      return {
        el: h(
          'label',
          { className: 'flex items-center gap-2.5 min-h-10 cursor-pointer font-mono text-sm', 'data-field': field.label },
          input,
          field.label,
        ),
        value: () => input.checked,
      };
    }
    case 'select': {
      const options = field.required ? field.options! : ['', ...field.options!];
      const input = h('select', { className: 'field' }, ...options.map((o) => h('option', { value: o }, o || '—')));
      if (text) input.value = text;
      return { el: wrap(field, input), value: () => input.value };
    }
    case 'color': {
      const input = h('input', { className: 'field', value: text, placeholder: '#d99058' });
      const picker = h('input', {
        type: 'color',
        value: /^#[0-9a-f]{6}$/i.test(text) ? text : '#d99058',
        className: 'w-12 h-11 shrink-0 bg-transparent cursor-pointer',
        'aria-label': `Elegir ${field.label}`,
        oninput: () => (input.value = picker.value),
      });
      const el = wrap(field, input);
      // the picker goes beside the text box, which keeps the label
      const row = h('div', { className: 'flex gap-2' });
      input.replaceWith(row);
      row.append(input, picker);
      return { el, value: () => input.value.trim() };
    }
    case 'object': {
      const inner = group(field.fields!, value as Record<string, unknown>);
      return {
        el: h(
          'fieldset',
          { className: 'border border-b1 rounded-xl p-3 m-0 min-w-0', 'data-field': field.label },
          h('legend', { className: 'panel-label px-1' }, field.label),
          inner.el,
        ),
        value: inner.value,
      };
    }
    case 'strings':
    case 'list':
      return list(field, Array.isArray(value) ? value : []);
    default: {
      // url is a plain text input: paths like /icons/a.svg are valid too
      const input = h('input', { className: 'field', type: field.type === 'date' ? 'date' : 'text', value: text });
      return { el: wrap(field, input), value: () => input.value.trim() };
    }
  }
}

// A list of texts or of objects: add, remove, move up and down
function list(field: Field, values: unknown[]): Control {
  const rows = new Map<Element, () => unknown>();
  const items = h('ol', { className: 'flex flex-col gap-2 list-none m-0 p-0', 'data-items': '' });

  function row(value: unknown, open: boolean) {
    let body: HTMLElement;
    let get: () => unknown;

    if (field.type === 'strings') {
      const input = h('textarea', {
        className: 'field',
        rows: 2,
        value: typeof value === 'string' ? value : '',
        'aria-label': field.label,
      });
      body = input;
      get = () => input.value.trim();
    } else {
      const inner = group(field.fields!, value as Record<string, unknown>);
      const title = h('span', { className: 'truncate' });
      const badge = h('span', { className: 'shrink-0' });
      // the collapsed row shows its first text and whether it is hidden
      const summarise = () => {
        const data = inner.value();
        const first = data[field.title ?? ''] ?? Object.values(data).find((v) => typeof v === 'string');
        title.textContent = typeof first === 'string' ? first : 'Sin título';
        badge.replaceChildren(data.hidden === true ? tag('Oculta', 'tag-red') : '');
      };
      body = h(
        'details',
        { className: 'card px-3 min-w-0', open, oninput: summarise, onchange: summarise },
        h('summary', { className: 'flex items-center gap-2 min-h-11 cursor-pointer font-mono text-sm' }, title, badge),
        h('div', { className: 'pt-2 pb-3' }, inner.el),
      );
      summarise();
      get = inner.value;
    }

    const move = (step: -1 | 1) => {
      const other = step < 0 ? li.previousElementSibling : li.nextElementSibling;
      if (!other) return;
      if (step < 0) other.before(li);
      else other.after(li);
      changed(items);
    };
    const actions = h(
      'div',
      { className: 'flex gap-1 justify-end' },
      button('↑', () => move(-1), 'btn-small', { 'aria-label': 'Subir' }),
      button('↓', () => move(1), 'btn-small', { 'aria-label': 'Bajar' }),
      button('Quitar', () => {
        rows.delete(li);
        li.remove();
        changed(items);
      }, 'btn-small btn-danger'),
    );
    const li: HTMLLIElement = h(
      'li',
      { className: 'grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-1 items-start min-w-0', 'data-item': '' },
      body,
      actions,
    );
    rows.set(li, get);
    return li;
  }

  items.append(...values.map((v) => row(v, false)));
  const add = button('+ Añadir', () => {
    const li = row(field.type === 'strings' ? '' : {}, true);
    items.append(li);
    li.querySelector<HTMLElement>('input, textarea, select')?.focus();
    changed(items);
  }, 'btn-small self-start');

  return {
    el: h(
      'fieldset',
      { className: 'flex flex-col gap-2 border-0 p-0 m-0 min-w-0', 'data-field': field.label },
      h('legend', { className: 'panel-label mb-1.5' }, field.label + (field.required ? ' *' : '')),
      items,
      add,
      field.help ? h('p', { className: 'panel-help' }, field.help) : '',
    ),
    value: () => [...items.children].map((li) => rows.get(li)!()),
  };
}

// Sends the images to the bucket and says how it goes under the field
function uploader(status: HTMLElement, done: (url: string, file: File) => void) {
  return async (files: Iterable<File> | null | undefined) => {
    for (const file of files ?? []) {
      status.className = 'panel-help';
      status.textContent = `Subiendo ${file.name}…`;
      try {
        done(await upload(file), file);
        status.textContent = '';
      } catch (err) {
        status.className = 'panel-error';
        status.textContent = (err as Error).message;
      }
    }
  };
}

function filePicker(send: (files: FileList | null) => void) {
  const picker = h('input', {
    type: 'file',
    accept: 'image/*',
    hidden: true,
    onchange: () => {
      send(picker.files);
      picker.value = '';
    },
  });
  return picker;
}

// Paste or drop an image on the element
function acceptImages(el: HTMLElement, send: (files: Iterable<File>) => void) {
  const take = (event: Event, files: FileList | undefined) => {
    const images = [...(files ?? [])].filter((f) => f.type.startsWith('image/'));
    if (!images.length) return;
    event.preventDefault();
    send(images);
  };
  el.addEventListener('paste', (e) => take(e, e.clipboardData?.files));
  el.addEventListener('drop', (e) => take(e, e.dataTransfer?.files));
}

function image(field: Field, text: string): Control {
  const input = h('input', { className: 'field', value: text, placeholder: 'https://… o sube una imagen' });
  const thumb = h('img', { alt: '', className: 'h-20 max-w-40 object-contain rounded-lg border border-b1 bg-b1' });
  const show = () => {
    thumb.hidden = !input.value.trim();
    if (!thumb.hidden) thumb.src = input.value.trim();
  };
  input.addEventListener('input', show);
  show();

  const status = h('p', { role: 'status' });
  const send = uploader(status, (url) => {
    input.value = url;
    show();
    changed(input);
  });
  const picker = filePicker(send);
  acceptImages(input, send);

  return {
    el: wrap(
      field,
      input,
      h(
        'div',
        { className: 'flex flex-wrap items-end gap-3' },
        thumb,
        button('Subir imagen', () => picker.click()),
        picker,
      ),
      status,
    ),
    value: () => input.value.trim(),
  };
}

function markdown(field: Field, text: string): Control {
  const area = h('textarea', {
    className: 'field font-mono leading-relaxed min-h-40',
    rows: field.max && field.max <= 500 ? 4 : 16,
    value: text,
  });
  const preview = h('div', { className: 'prose-post border border-b1 rounded-lg p-3 min-h-40', hidden: true });
  const status = h('p', { role: 'status' });

  const send = uploader(status, (url) => {
    area.setRangeText(`![](${url})`, area.selectionStart, area.selectionEnd, 'end');
    changed(area);
  });
  const picker = filePicker(send);
  acceptImages(area, send);

  const show = async (previewing: boolean) => {
    write.ariaPressed = String(!previewing);
    look.ariaPressed = String(previewing);
    area.hidden = previewing;
    preview.hidden = !previewing;
    if (!previewing) return;
    preview.textContent = 'Cargando…';
    try {
      const { html } = await api<{ html: string }>('preview', { method: 'POST', ...json({ markdown: area.value }) });
      // the only innerHTML of the panel: the server has already sanitised it
      preview.innerHTML = html;
    } catch (err) {
      preview.textContent = (err as Error).message;
    }
  };
  const write = button('Escribir', () => show(false), 'btn-small', { ariaPressed: 'true' });
  const look = button('Vista previa', () => show(true), 'btn-small', { ariaPressed: 'false' });

  const el = wrap(
    field,
    area,
    preview,
    h(
      'div',
      { className: 'flex flex-wrap gap-1' },
      write,
      look,
      button('Insertar imagen', () => {
        show(false);
        picker.click();
      }, 'btn-small ml-auto'),
      picker,
    ),
    status,
  );
  return { el, value: () => area.value };
}

/**
 * Puts the message of the backend under the field it names, such as
 * "Preguntas frecuentes, elemento 2, campo «Pregunta»: es obligatorio".
 */
export function showError(root: HTMLElement, message: string): void {
  root.querySelectorAll('[data-error]').forEach((el) => el.remove());
  const [where, ...problem] = message.split(': ');
  let target: Element = root;
  for (const part of where.split(', ')) {
    const item = /^elemento (\d+)$/.exec(part)?.[1];
    const label = /^campo «(.+)»$/.exec(part)?.[1];
    let next: Element | null | undefined;
    if (item) next = target.querySelector('[data-items]')?.children[Number(item) - 1];
    if (label) next = target.querySelector(`[data-field="${CSS.escape(label)}"]`);
    if (next) target = next;
  }
  if (target === root || !problem.length) return;

  for (let el: Element | null = target; el; el = el.parentElement) {
    if (el instanceof HTMLDetailsElement) el.open = true;
  }
  target.querySelector('details')?.setAttribute('open', '');
  target.append(h('p', { className: 'panel-error', 'data-error': '' }, problem.join(': ')));
  target.querySelector<HTMLElement>('input, textarea, select')?.focus();
  target.scrollIntoView({ block: 'center' });
}

// Builds elements without innerHTML: text always stays text

type Child = Node | string | false | null | undefined;

/** h('button', { className: 'btn', onclick: save }, 'Guardar') */
export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Record<string, unknown> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined) continue;
    if (key.startsWith('on')) el.addEventListener(key.slice(2), value as EventListener);
    else if (key in el) Reflect.set(el, key, value);
    else el.setAttribute(key, String(value));
  }
  el.append(...children.filter((c): c is Node | string => c !== false && c != null));
  return el;
}

export const button = (label: string, onclick: () => void, className = 'btn-small', more = {}) =>
  h('button', { type: 'button', className, onclick, ...more }, label);

export const tag = (text: string, color = '') => h('span', { className: `tag ${color}` }, text);

let ids = 0;
export const newId = () => `f${++ids}`;

/** A question in a <dialog>. True if the answer is yes. */
export function ask(question: string, yes: string, no = 'Cancelar'): Promise<boolean> {
  const dialog = document.getElementById('ask') as HTMLDialogElement;
  document.getElementById('ask-text')!.textContent = question;
  document.getElementById('ask-yes')!.textContent = yes;
  document.getElementById('ask-no')!.textContent = no;
  dialog.returnValue = '';
  dialog.showModal();
  return new Promise((resolve) => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'yes'), { once: true });
  });
}

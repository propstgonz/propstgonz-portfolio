// The save bar: what is unsaved, saving, saved or wrong
import { showError } from './fields';
import { h } from './dom';

let dirty = false;
let edits = 0;
let saveCurrent: (() => void) | null = null;

export const isDirty = () => dirty;
export const trySave = () => saveCurrent?.();

/** Forget the form that is on screen. */
export function leave(): void {
  dirty = false;
  saveCurrent = null;
}

/** Puts a "Guardar" bar under the content. Typing inside it counts as a change. */
export function editor(content: HTMLElement[], save: () => Promise<{ warning?: string }>): HTMLElement {
  const status = h('p', { role: 'status', className: 'flex-1 min-w-0 m-0 font-mono text-sm' });
  const say = (text: string, color = 'text-text2') => {
    status.textContent = text;
    status.className = `flex-1 min-w-0 m-0 font-mono text-sm ${color}`;
  };
  const submit = h('button', { type: 'button', className: 'btn-primary', title: 'Ctrl+S' }, 'Guardar');
  const el = h(
    'div',
    {
      className: 'flex flex-col gap-4',
      oninput: () => {
        dirty = true;
        edits++;
        say('Cambios sin guardar', 'text-amber');
      },
    },
    ...content,
    h('div', { className: 'sticky bottom-0 flex items-center gap-3 py-3 bg-bg border-t border-b1' }, status, submit),
  );

  const run = async () => {
    if (submit.disabled) return;
    submit.disabled = true;
    const version = edits;
    say('Guardando…');
    el.querySelectorAll('[data-error]').forEach((e) => e.remove());
    // and the ones of an image upload, which keep their place (empty, they are hidden)
    el.querySelectorAll('.panel-error').forEach((e) => (e.textContent = ''));
    try {
      const { warning } = await save();
      // what was typed while saving is still unsaved
      if (edits === version) dirty = false;
      if (warning) say(warning, 'text-amber');
      else say(dirty ? 'Cambios sin guardar' : 'Guardado ✓', dirty ? 'text-amber' : 'text-green');
    } catch (err) {
      const { message } = err as Error;
      say(message, 'text-red');
      showError(el, message);
    } finally {
      submit.disabled = false;
    }
  };
  submit.addEventListener('click', run);
  saveCurrent = run;
  return el;
}

// Every request of the panel. An expired session asks to log in again and repeats the
// request, so what was being written stays on screen.

const dialog = document.getElementById('login') as HTMLDialogElement;
const form = dialog.querySelector('form')!;
const note = document.getElementById('login-note')!;
const error = document.getElementById('login-error')!;

let waiting: Promise<void> | null = null;
let hadSession = false;

export function logIn(): Promise<void> {
  return (waiting ??= new Promise((resolve) => {
    note.textContent = hadSession
      ? 'La sesión ha caducado. Entra otra vez: lo que estabas escribiendo sigue ahí.'
      : '';
    dialog.showModal();
    form.onsubmit = async (event) => {
      event.preventDefault();
      error.textContent = '';
      try {
        await api('login', { method: 'POST', ...json(Object.fromEntries(new FormData(form))) });
        form.reset();
        hadSession = true;
        waiting = null;
        dialog.close();
        resolve();
      } catch (err) {
        error.textContent = (err as Error).message;
      }
    };
  }));
}

// Escape does not get you past it
dialog.addEventListener('cancel', (event) => event.preventDefault());
dialog.addEventListener('close', () => {
  if (waiting) dialog.showModal();
});

export const json = (body: unknown) => ({
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

export async function api<T = { warning?: string }>(path: string, init?: RequestInit): Promise<T> {
  for (;;) {
    const res = await fetch(`/api/panel/${path}`, init).catch(() => {
      throw new Error('No hay conexión con el servidor');
    });
    if (res.status === 401 && path !== 'login') {
      await logIn();
      continue;
    }
    const data = res.status === 204 ? {} : await res.json().catch(() => ({}));
    if (!res.ok) throw new Error((data as { error?: string }).error ?? `Error ${res.status}`);
    if (path !== 'login') hadSession = true;
    return data as T;
  }
}

/** Uploads an image to the bucket and returns its address. */
export async function upload(file: File): Promise<string> {
  // the server cuts the connection on a longer one, and then its answer is lost
  if (file.size > 10 * 1024 * 1024) throw new Error('La imagen supera los 10 MB');
  const { url } = await api<{ url: string }>('upload', {
    method: 'POST',
    headers: {
      'content-type': file.type || 'application/octet-stream',
      'x-filename': encodeURIComponent(file.name),
    },
    body: file,
  });
  return url;
}

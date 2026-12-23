import type { Content, Post, PostSummary, Project, ProjectDetail } from '../types/content';

export function env(key: string): string | undefined {
  const fromProcess = typeof process !== 'undefined' ? process.env?.[key] : undefined;
  if (fromProcess) return fromProcess;
  return (import.meta.env as Record<string, string | undefined>)[key];
}

function call(path: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`${env('API_URL')}${path}`, {
    signal: AbortSignal.timeout(3000),
    ...init,
    headers: { 'x-api-key': env('API_KEY') ?? '', ...init.headers },
  });
}

// Several components of a page ask for the same data: one request every 5 seconds is
// enough. If the backend fails, the last good answer is served.
const CACHE_MS = 5000;
const saved = new Map<string, { value: unknown; until: number }>();
const loading = new Map<string, Promise<unknown>>();

async function load(path: string): Promise<unknown> {
  try {
    const res = await call(path);
    // a post or project that doesn't exist is an answer, not a failure
    if (res.status === 404 && /^\/(posts|projects)\//.test(path)) {
      saved.delete(path);
      return null;
    }
    if (!res.ok) throw new Error(`Backend ${path} answered ${res.status}`);
    const value: unknown = await res.json();
    saved.set(path, { value, until: Date.now() + CACHE_MS });
    return value;
  } catch (err) {
    const last = saved.get(path);
    if (!last) throw err;
    console.error(`[backend] ${path} failed, serving the last good answer:`, err);
    last.until = Date.now() + CACHE_MS;
    return last.value;
  }
}

function get<T>(path: string): Promise<T> {
  const last = saved.get(path);
  if (last && Date.now() < last.until) return Promise.resolve(last.value as T);

  let request = loading.get(path);
  if (!request) {
    request = load(path).finally(() => loading.delete(path));
    loading.set(path, request);
  }
  return request as Promise<T>;
}

export const getContent = () => get<Content>('/content');
export const getProjects = () => get<Project[]>('/projects');
export const getPosts = () => get<PostSummary[]>('/posts');
export const getPost = (slug: string) => get<Post | null>(`/posts/${encodeURIComponent(slug)}`);
export const getProject = (slug: string) =>
  get<ProjectDetail | null>(`/projects/${encodeURIComponent(slug)}`);

/** What the columns of every page need. Without posts the rest of the site still works. */
export async function loadSite() {
  const [content, projects, posts] = await Promise.all([
    getContent(),
    getProjects(),
    getPosts().catch(() => null),
  ]);
  return { content, projects, posts };
}
export type Site = Awaited<ReturnType<typeof loadSite>>;

export async function getCount(method: 'GET' | 'POST' = 'GET'): Promise<number> {
  const res = await call('/counter', { method });
  if (!res.ok) throw new Error(`Backend /counter answered ${res.status}`);
  return ((await res.json()) as { count: number }).count;
}

/** Hands the contact form to the backend without reading it. */
export function sendContact(body: ReadableStream | null, headers: Record<string, string>) {
  return call('/contact', {
    method: 'POST',
    body,
    headers,
    // needed to send a stream
    duplex: 'half',
    // a 25MB attachment plus SMTP takes longer than a read
    signal: AbortSignal.timeout(60_000),
  } as RequestInit);
}

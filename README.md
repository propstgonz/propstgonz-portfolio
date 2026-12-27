# propstgonz-web

My personal portfolio/site — built with [Astro](https://astro.build), server-rendered,
minimal dependencies by design. See [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) for
a detailed look at its API routes and at how it gets the content from
[propstgonz-portfolio-backend](https://github.com/propstgonz/propstgonz-portfolio-backend).

## Pages

The site is laid out as a file explorer: three columns and the path on top,
with arrow keys to move around. Posts and project documentation open as a full
page, under the same path. On phones there are no columns and the page scrolls
as any other.

| Route | What it is |
|---|---|
| `/` | Who I am and the latest projects, next to about me and the list of sections |
| `/contact` | The contact form, with attachments up to 3 GB |
| `/projects`, `/projects/[slug]` | Things I built: list and one card per project |
| `/projects/[slug]/docs` | Documentation of a project as a full page, with its index |
| `/rigs`, `/rigs/[id]` | My machines |
| `/blog`, `/posts/[slug]` | Post list and individual post |
| `/stack` | Tools I use |
| `/faq` | Frequently asked questions |
| `/links` | Sites I like, grouped by category |
| `/changelog` | What changed on the site |
| `/sitemap.xml` | Every public page, for search engines |
| `/panel` | Private panel, in Spanish, only from the LAN: edit the site and read the contact messages |

## Tech stack

- **Astro 6**, `output: 'server'`, `@astrojs/node` adapter (`standalone` mode)
- **Tailwind CSS 4** via `@tailwindcss/vite` — theme tokens and reusable
  component classes live in `src/styles/global.css` (`@theme` / `@layer components`)
- **marked** + **sanitize-html** for posts, project documentation and FAQ answers
- **shiki**, on the server, for the colours of the code blocks
- **sharp** for the thumbnails of posts and projects
- **pnpm** as the package manager
- No UI framework. Interactivity is plain, component-scoped `<script>`
  blocks — see "Component structure" below.
- No schema-validation library

## Project structure

```
src/
  types/        content.ts — the shape of what the backend sends
  components/   one responsibility per component (see below)
  layouts/      Layout.astro — <head>, ClientRouter; Explorer.astro — the columns; Document.astro — a full page of text
  pages/        routes + API routes (src/pages/api/)
  lib/          backend client, markdown renderer, thumbnails, LAN check, what counts as a visit
  assets/       client scripts (keyboard, attachment upload, typewriter; the panel in scripts/panel/)
public/         static files, including the stack logos (icons/stack/)
docs/
  ARCHITECTURE.md   API routes, backend contract, security notes
```

No content lives in this repo: texts, projects, posts and the click counter
all belong to the backend.

## Component structure

Every interactive piece of the page lives in its own `.astro` component
with its own scoped `<script>` — the vanilla-JS equivalent of an Astro
island, since there's no UI framework in this project. Notable ones:

- `Avatar.astro` / `Typewriter.astro` / `ConsentBanner.astro` — persisted
  across navigations (`transition:persist`) so they don't reset on every
  page change
- `ClickCounter.astro`, `ContForm.astro`, `IP.astro`, `Faq.astro` —
  re-initialize on every `astro:page-load` event so they keep working
  correctly across client-side navigations (View Transitions replace DOM
  nodes on every route change; see architecture doc for details)
- `ItemList.astro`, `Rows.astro`, `Thumb.astro` — the lists of the columns and
  the pictures, no scripts

## Environment variables

Copy `.env.example` to `.env`. `API_URL` and `API_KEY` are required: without
a reachable backend the pages show the error page. `LAN_NETWORKS` says who may
open `/panel`; empty, nobody can. Full reference in `docs/ARCHITECTURE.md`.

## Development

```bash
corepack enable
pnpm install
pnpm dev
pnpm test   # markdown renderer, thumbnails, attachment upload, LAN check, visits, sitemap
```

The whole site with its backend, database and images, in Docker:

```bash
docker compose -f docker-compose.local.yml up --build
```

What it needs next to this repo is written at the top of that file.

## Production (without Docker)

```bash
pnpm build
pnpm start
```

## Production (Docker + Traefik)

```bash
docker compose build --no-cache --pull
docker compose up -d --remove-orphans
```

The click counter is one shared number stored by the backend. It updates live
for every open tab via Server-Sent Events (`GET /api/counter/stream`) — click
it on one device and watch it move on another.

## The panel

`https://propstgonz.baronette.es/panel`, from the LAN or WireGuard only (anyone
else gets the normal 404). The user is created on the server, in the backend:
`docker exec -it propstgonz-backend node src/create-user.ts <name>`.

There you edit the content, the projects and the blog, upload images, and read,
download and delete the messages of the contact form.

## Visits

Every page view is counted on the server and stored by the backend: IP, date and
page. If the visitor accepted in the banner, also where they came from, browser,
system and a temporary session id. The backend emails a weekly summary.

This service shares the `traefik-net` Docker network with
[propstgonz-portfolio-backend](https://github.com/propstgonz/propstgonz-portfolio-backend)
— that network must already exist on the host (`docker network ls`) before
`docker compose up`, since it's declared `external: true` here rather than
created by this compose file. No port is published to the host: the only way
in is through Traefik, which also redirects `http` to `https`.

### CI/CD (Jenkins)

The `Jenkinsfile` pipeline has six stages: **Checkout → Preflight →
Snapshot previous image → Build → Deploy → Health check**.

1. **Checkout** — clones the repo, resolves the short commit SHA
   (`env.GIT_SHA`) via `git rev-parse` for use in every later log line.
2. **Preflight** — fails fast, before wasting time on a `--no-cache`
   build, if the Docker daemon isn't reachable, `.env` doesn't exist in
   the workspace (required by `env_file: .env`), or `docker-compose.yml`
   doesn't parse (`docker compose config -q`).
3. **Snapshot previous image** — if a `propstgonz-web:latest` image
   already exists on the host (i.e. this isn't the first deploy), tags
   it `propstgonz-web:rollback` before the build overwrites `:latest`.
   This is what makes automatic rollback possible: `docker-compose.yml`
   pins the service to the fixed tag `propstgonz-web:latest` instead of
   Compose's directory-derived default name, so this tag is stable
   across Jenkins workspaces.
4. **Build** — `docker compose build --no-cache --pull`, wrapped in
   `retry(2)` with a 10-minute timeout per attempt, so a transient
   registry/network hiccup doesn't fail an otherwise-good build.
5. **Deploy** — `docker compose up -d --remove-orphans`. If this command
   itself fails (bad compose file, port conflict, etc.), the pipeline
   logs the container output, rolls back to `:rollback` if one exists,
   and fails the build.
6. **Health check** — runs `docker exec propstgonz-web wget ...
   http://127.0.0.1:4321/` for up to 30 seconds, checking from inside the
   container itself rather than curling `localhost:4321` from the Jenkins
   agent (Jenkins commonly runs containerized, so its own "localhost" is
   not the host's — see `docs/ARCHITECTURE.md`). If the container stops or
   never answers 200, the pipeline retags `:rollback` back to `:latest`,
   redeploys it with `docker compose up -d --no-build`, and fails the build.
   `/` answers 500 while the backend is down, so that also fails the deploy.

Dangling (untagged) image layers are pruned in `post { always { ... } }`
so it runs regardless of outcome; `:latest` and `:rollback` are both
tagged, so this never deletes the rollback candidate. 
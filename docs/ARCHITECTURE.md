# Architecture

This document describes how the site's backend is structured, what each
server route does, and how it talks to the backend that holds all its data.
It assumes familiarity with Astro's SSR model.

## Runtime model

The site is **not static**. It's built with `output: 'server'` and the
`@astrojs/node` adapter in `standalone` mode, meaning the build produces a
self-contained Node HTTP server (`dist/server/entry.mjs`) rather than a
folder of pre-rendered HTML. Every request — page or API route — is
handled by that running Node process. This is required because:

- the content, posts and click counter come from the backend at request
  time, with a secret key the browser must not see,
- the contact form and the weekly report need a server.

There is no client-side framework (no React/Vue/Svelte). Interactivity is
implemented as small, self-contained `<script>` blocks scoped to individual
`.astro` components — the vanilla-JS equivalent of Astro islands. Each
interactive component re-initializes itself on the `astro:page-load` event
so it keeps working correctly across client-side navigations (see
"View Transitions" below).

## Pages

The site looks like a file explorer: the path on top, three columns below, a
footer. `src/layouts/Explorer.astro` draws all of it; each page in
`src/pages/` only fills the right column and says which section (and which
project, rig or post) it is.

| URL | left | middle | right |
|---|---|---|---|
| `/` | about me | home list | philosophy and the contact form |
| `/contact`, `/stack`, `/faq`, `/links`, `/changelog` | about me | home list | the section |
| `/projects`, `/blog`, `/rigs` | about me | home list | the whole folder |
| `/projects/[slug]`, `/rigs/[id]`, `/posts/[slug]` | home list | the folder | the item |
| `/projects/[slug]/docs` | projects | the `##` titles | the documentation |

An unknown project or rig is a 404; an unknown post redirects to `/blog`;
`/projects/[slug]/docs` without documentation redirects to the project.

They are ordinary links and work without JavaScript. On top of that,
`src/assets/scripts/explorer.ts` adds the keyboard (`↑` `↓` choose in the
middle column, `→` goes in, `←` and `Esc` go up, none of them while the focus
is in a field, a `summary` or the right column), keeps the scroll of each
column between pages and marks the section being read in the documentation.
Where `→` and `←` lead is decided on the server (`data-enter`, `data-up`).

Between 721 and 1040 px the left column is hidden. Up to 720 px there is one
column: `/` shows the home list, then philosophy and contact, then about me;
every other page shows only its content and a "go up" button.

## Thumbnails (`GET /thumb/[slug]`)

Post covers and project pictures that are full `http(s)` addresses are never
sent as they are to the lists: this route (`src/lib/thumbs.ts`) downloads the
picture (5 s, at most 15 MB, counted while it arrives), shrinks it to a 224 px
webp with `sharp` and keeps the last 100 in memory. The address of the picture
comes from the backend, looked up by slug (`?project` for projects); nothing
the visitor sends is fetched. `?v=` changes with the picture, so browsers keep
it for a day. If anything fails, it redirects to the original. Pictures that
are files of this site (`/img/...`, `/icons/...`) are used directly.

## Server routes (`src/pages/api/`)

All routes live under `src/pages/api/` and are plain Astro
[`APIRoute`](https://docs.astro.build/en/guides/endpoints/) handlers.
The ones that need data pass the request on to the backend (see "The backend").

### `GET|POST /api/counter`

Backs the click counter (`ClickCounter.astro`, drawn in the header and, for
phones, under about me). Both methods are passed to the
backend's `/counter`, which stores the number, and return `{ count }`. If the
backend fails they answer `502` and the number on screen stays as it was. The
client sends `POST` as `application/json` with an empty `{}` body.

### `GET /api/counter/stream`

Server-Sent Events endpoint that pushes the new count to every open tab
the moment anyone's `POST /api/counter` writes it, so the number goes up
live for every visitor watching, not just the one who clicked.
`ClickCounter.astro` opens exactly one `EventSource` per tab (guarded at
module scope so it survives client-side navigations) and looks the numbers up
again on every message, since View Transitions replace those nodes. It closes
the connection on `pagehide`: a page left behind stays in the browser's
memory, and over HTTP/1.1 six of them used up every connection to the site.

The route itself holds open connections with a `ReadableStream`, backed
by an in-process `EventEmitter` (`src/lib/counterEvents.ts`) that
`/api/counter`'s `POST` handler emits on after the backend confirms the click — no
external pub/sub, no polling, just callbacks held in the same Node
process for as long as this deployment only ever runs one instance of
the container. A 25-second heartbeat comment keeps the connection alive
through Traefik, which (like most proxies) will otherwise close an idle
connection after its own timeout; `docker-compose.yml`'s `no-buffer`
middleware is what lets chunks reach the browser as they're written
instead of sitting in Traefik's response buffer until it fills up.

### The contact form (`/api/contact`)

`ContForm.astro` first sends `{ name, email, message, file?: { name, size } }`
as JSON to `POST /api/contact`, which answers `201 { id, uploadToken? }`. The
attachment (up to 3 GB) then goes to `PUT /api/contact/:id/file` in 4 MB
pieces (`src/assets/scripts/upload.ts`), with `x-upload-token` and
`x-offset`; the answer `{ received, done }`, or `409 { received }`, says where
to go on from. No answer, `429` (the previous piece is still running) and 5xx
are retried for over 70 s, waiting longer each time; `507` (no room, also
halfway) and any other 4xx show the server's `error` at once. An empty file is
sent as a message without attachment.
Pieces keep every request short, because Traefik cuts long ones at 60 s. While
a file is going up, leaving the site makes the browser ask first.

### `POST /api/track`

Records one visit for the weekly metrics report (see "Visitor metrics
and consent" below). Only ever called by `ConsentBanner.astro`, and only
after the visitor has explicitly accepted — nothing calls this route,
and no IP is ever resolved or stored, for a visitor who declines or
hasn't answered yet. Resolves the caller's IP with the same
`resolveClientIp()` helper as `/api/whoami` (`src/lib/ip.ts`), records it
via `src/lib/metrics.ts`, and returns `{ ok: true }`. Like `/api/counter`,
requires a non-form `Content-Type` on the request for the same
CSRF-related reason — see "Bugs found and fixed" below.

## Visitor IP widget

The `IP` widget on the homepage and the "do you know what my IP is" FAQ
joke (`Faq.astro`'s `#client-ip` span) both call the same
`initIpDisplay()` helper (`src/assets/scripts/whoami.ts`), which fetches
`https://api.ipify.org?format=json` **directly from the browser**. This
has to run client-side: a server-side call to ipify would report this
server's own public IP, not the visitor's, since ipify only ever sees
whoever's TCP connection reaches it. There used to be an `/api/whoami`
route that resolved the IP server-side from proxy headers instead (no
third-party call at all) — that worked correctly in production behind
Traefik, but returned a loopback address in local dev with no reverse
proxy in front to set those headers. It was replaced with the direct
client-side ipify call so the widget behaves the same way in every
environment. The route itself is still there (`resolveClientIp()` in
`src/lib/ip.ts`, shared with `/api/track` below) — just no longer wired
into the IP widget's own display logic.

`initIpDisplay()` is gated behind the same consent as `/api/track` (see
"Visitor metrics and consent" below): it checks `localStorage`'s
`propstgonz-consent` before calling ipify at all, and shows "requires
consent" instead if the visitor hasn't accepted. This isn't about this
site's own server — it never sees this call — but handing the visitor's
IP to a third party (ipify.org) is still a form of IP collection, so it
waits for the same explicit accept rather than firing unconditionally on
every page load regardless of what the visitor chose.

## Visitor metrics and consent

`ConsentBanner.astro`, included once in `Layout.astro` so it's present
on every page, gates all visitor tracking behind an explicit opt-in — a
bottom banner asking to log the visitor's IP and visit count for basic
traffic stats. The choice is remembered in `localStorage`
(`propstgonz-consent`) so it's asked at most once per browser:

- **Accept** → calls `POST /api/track` for this visit, and every visit
  after, without asking again. The IP widget (previous section) also
  starts resolving and displaying the visitor's IP from this point on.
- **Decline** → never calls `/api/track`, ever, for that browser. No IP
  is resolved or stored for a visitor who declines — the route simply
  never runs. The IP widget stays showing "requires consent" instead of
  calling ipify.org.

Both buttons dispatch a `propstgonz:consent-changed` `CustomEvent` on
`window` after recording the choice, so any IP widget already on screen
updates immediately instead of only taking effect on the next
navigation — `IP.astro` and `Faq.astro` both listen for it alongside
their usual `astro:page-load` re-init.

The banner's script binds tracking to `astro:page-load`, so every page a
visitor opens is recorded, not just the first. An earlier version ran the
tracking call once at module scope instead, specifically to avoid counting
one visitor browsing several pages as several "visits" — but that also
meant no per-page data existed at all, which is what the weekly report now
reports on. Both numbers are kept instead: a random session id is stored in
`sessionStorage` and sent with every call, so `sessions` still counts one
per browser session while `page views` counts each page.

### What is collected

Everything below is sent only after the visitor accepts, and none of it
leaves the server. The banner text lists all of it, and it must be kept in
sync with this list — collecting anything the banner does not name breaks
the promise the visitor agreed to.

| Field | Source | Notes |
| --- | --- | --- |
| `ip` | `X-Forwarded-For` via `resolveClientIp` | Masked to the first two octets in the report |
| `path` | Client | Capped at 200 chars, forced to start with `/` |
| `referrer` | Client | Reduced to a bare hostname; the site's own host is marked `internal` and left out of the arrivals breakdown, so "direct" means a genuine no-referrer arrival rather than internal navigation |
| `browser` / `os` | `User-Agent` header | Coarse buckets only, parsed server-side |
| `session` | `sessionStorage` random id | Capped at 64 chars, stripped to `[\w-]` |

`path`, `referrer` and `session` come from the client and are therefore
untrusted: `/api/track` length-caps and sanitises all three before they
reach the metrics file, so a crafted request cannot bloat that file or
inject arbitrary text into the report email.

### Storage and the weekly report

`src/lib/metrics.ts` persists to a JSON file (`METRICS_FILE`, in a
bind-mounted directory — see `docker-compose.yml`) with three parts:

- `perIp` — a count plus first-seen and last-seen timestamps per IP.
  `firstSeen` is what distinguishes a new visitor from a returning one.
- `log` — every page view since the last weekly report, cleared once that
  report is actually sent.
- `previous` — the previous week's totals, kept only so the report can show
  a week-over-week change.

Both `log` and `perIp` are bounded (20000 entries and 5000 IPs, and `perIp`
entries expire after 180 days). Without those caps the file grows without
limit, which combined with a spoofable client IP was a disk-exhaustion
vector.

A `setInterval` inside that module, started as a side effect the first time
it is imported, checks hourly whether 7 days have passed since
`lastReportAt`. When they have, it emails `METRICS_REPORT_TO` (via
`nodemailer` and the `SMTP_*` settings) a plain-text report:
totals, new vs returning, top pages, referrers, browser/OS, a per-weekday
bar chart and the most frequent repeat visitors. It then clears `log` and
resets `lastReportAt`, so the next report only covers the week that just
elapsed. If sending fails for any reason, `log` and `lastReportAt` are left
untouched and the next hourly check retries with the same data rather than
silently losing a week's numbers.

That module is imported **lazily**, not at server startup. An earlier
version of this document claimed Astro's Node adapter loads every route
module up front to build its routing manifest; that is not what the built
output does — route chunks are imported on first use, so the timer only
starts once `/api/track` is first hit after a restart. This was verified by
booting the built server with a `lastReportAt` backdated 8 days: no report
was sent until a tracking request arrived, at which point it fired
immediately. The practical effect is benign — a week with no consenting
visitors has an empty `log` and nothing worth reporting anyway — but the
report is checked on traffic, not on a wall clock, and anything that needs
to run without traffic cannot live here.

No external cron, no extra container — just a periodic check against the
same JSON file every visit already writes to, living for as long as the
Node process does.

## The backend

All content comes from
[propstgonz-portfolio-backend](https://github.com/propstgonz/propstgonz-portfolio-backend),
reached over the internal Docker network (`API_URL`). Every request carries
`x-api-key: API_KEY`. All of it goes through `src/lib/backend.ts`.

| Backend route | Used by |
|---|---|
| `GET /content` | every page |
| `GET /projects` | every page (the columns), `/thumb` |
| `GET /projects/:slug` | `/projects/[slug]/docs` (markdown `doc`) |
| `GET /posts` | every page (the count and the blog lists), `/thumb` |
| `GET /posts/:slug` | `/posts/[slug]` (markdown body; 404 → back to `/blog`) |
| `GET`, `POST /counter` | `/api/counter` |
| `POST /contact`, `PUT /contact/:id/file` | `/api/contact` |

### Cache and failures

Reads are kept in memory for 5 seconds, so the several components of one page
cause a single request. Each read has a 3 s limit. If the backend fails, the
last good answer is served, however old it is. With nothing cached (just after
a restart, or a post nobody had opened) the page answers 500 with
`src/pages/500.astro`, which depends on nothing. The 404 page is shown without
its columns in that case. A failure of `/posts` alone only empties the blog.

Each page awaits its data (`loadSite()`) in its own frontmatter, before rendering. Keep it
that way: Astro streams the HTML, so an error thrown inside a component comes
too late for a 500 and just cuts the page.

### Markdown

`src/lib/render.ts` renders posts and FAQ answers with `marked` and then
filters the result with `sanitize-html`: only a fixed list of tags and
attributes survives (no scripts, styles, iframes, `on*`, `javascript:` or
`data:`). It also keeps what the existing posts rely on: a lone `<br>` line
separates paragraphs, headings go one level down, images must be `http(s)` and
load lazily, external links get `rel="noopener noreferrer"`. Project
documentation (`renderDoc`) keeps its heading levels (only `#` moves down) and
gives each `##` an id starting with `doc-` for the index. `pnpm test`
checks it.

## View Transitions and per-component re-initialization

The site uses Astro's `<ClientRouter />` (View Transitions) for SPA-like
navigation. This has one consequence every interactive component has to
account for: **DOM nodes are replaced on every navigation**, so any script
that captures a DOM reference once, at module scope, will end up holding a
reference to a *detached* node after the user navigates away and back.

The fix used consistently across this codebase (`ClickCounter.astro`,
`ContForm.astro`, `IP.astro`, `Faq.astro`): wrap all DOM queries and event
binding inside a `setup()` function and run it on every `astro:page-load`
event, so each navigation re-queries the *current* DOM. `explorer.ts` listens
on `document`, once.

`Avatar.astro` and `Typewriter.astro` are the deliberate exception: they are
marked `transition:persist` in `Explorer.astro`, so their running state (the
typewriter, the avatar video) survives across pages. `ConsentBanner.astro` is
persisted the same way in `Layout.astro`, for a different reason: it needs its
tracking check to run exactly once per browser session (see "Visitor metrics
and consent" above), and an undecided visitor who clicks a link keeps seeing
the same banner.

The columns are named after what they hold (`transition:name="c-projects"`),
so entering a folder slides the middle column to the left.

## Frontend design system

All visual decisions live in `src/styles/global.css`; components should use
its tokens and classes rather than arbitrary values.

- **Tokens (`@theme`).** A fixed type scale, the colour palette,
  `--container-page` (the width of the consent banner) and three shadow
  tokens instead of repeated `rgba()` literals. `text3` was lightened to
  `#8b94a3` so it passes WCAG AA at small sizes.
- **Fonts.** No webfonts. Monospace is the identity and is used for all UI
  chrome and short texts; system sans is reserved for long prose (`.prose`:
  posts, project cards, documentation), where mono gets tiring.
- **Component classes.** `.card`, `.btn-primary` / `.btn-secondary`,
  `.btn-cta` + `.btn-cta-arrow`, `.btn-icon`, `.tag-*`, `.field`, and the
  pieces of the explorer (`.app`, `.cols`, `.col`, `.items`, `.rows`, `.th`,
  ...) with the tablet and phone rules at the end of the file. Interactive
  states are colour/border changes only; no hover "lifts".
- **Section headers.** `SectionHeader.astro` renders the bar + title + rule
  pattern. It is an `h2` by default and `as="h1"` for the title of the right
  column, so every page has exactly one `h1`.
- **Accessibility baseline.** One global `:focus-visible` outline, a skip
  link to `#main` (every page's `<main>` carries that id), and a
  `prefers-reduced-motion` block that disables animations and view
  transitions; the typewriter then shows a static line and the avatar video
  never loads.
- **Shared consent constants.** `src/lib/consent.ts` exports the
  `localStorage` key and the `consent-changed` event name used by
  `ConsentBanner.astro` and `whoami.ts`, so the two can't drift apart.
- **Build date.** The footer's "last rebuild" used to evaluate `new Date()`
  on every SSR request, so it always showed today. It is now injected once
  at build time through Vite `define` (`import.meta.env.BUILD_DATE` in
  `astro.config.mjs`).
- **Social icons.** The SVG is only a CSS mask; the colour comes from the
  button, so a new icon matches the others.
- **Assets.** Images in `public/` are served as WebP/PNG/JPG sized for their
  display (the 404 animation went from a 2.9 MB GIF to an animated WebP,
  the 73 KB SVG-wrapped favicon to a 3 KB PNG). `og:image` and canonical
  URLs are absolute, built from `site` in `astro.config.mjs`.

## Environment variables

See `.env.example` for the full list. Summary:

| Variable | Used by | Required |
|---|---|---|
| `API_URL`, `API_KEY` | `src/lib/backend.ts` | Yes — Docker sets `API_URL`; the key must match the backend's |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS` | Weekly report | Only for the report |
| `METRICS_FILE` | `/api/track`, weekly report | No — falls back to a tmp path locally; Docker sets it to the bind-mounted host path in production |
| `METRICS_REPORT_TO` | Weekly report (`src/lib/metrics.ts`) | No — visits still get recorded for consenting visitors, the weekly email just never sends without it |

## Docker & the pnpm `onlyBuiltDependencies` fix

pnpm blocks native postinstall/build scripts of dependencies by default
and normally prompts interactively (`pnpm approve-builds`) to approve
them — which hangs a non-interactive Docker build. Two packages in this
project need their build scripts to run: `esbuild` (used internally by
Vite/Astro) and `sharp` (Astro's image library). Both are pre-approved statically via
`pnpm.onlyBuiltDependencies` in `package.json` (backed up by an
equivalent `.npmrc` entry), so `pnpm install --frozen-lockfile` completes
non-interactively in CI/Docker.

`sharp` (also used by `/thumb`) is listed as a **direct** dependency in `package.json`, not
just relied on as Astro's optional dependency — in pnpm's strict
`node_modules` layout, a transitive optional dependency isn't hoisted to
the top-level `node_modules/`, and the built `dist/server` bundle resolves
bare imports from there. Without the direct dependency, `astro:assets`'
image endpoint fails at runtime with `MissingSharp` even though the build
itself succeeds.

## Deploy safety: fixed image tag + automatic rollback

The Jenkins pipeline (`Jenkinsfile`) is designed around one failure mode
that matters more than any other for a personal site: **a bad deploy
should never leave the site down**. Two things make that possible:

1. **`docker-compose.yml` pins `image: propstgonz-web:latest`** instead
   of relying on Compose's default image name, which is derived from the
   project directory name. Without this, the built image's tag would
   silently change if Jenkins ever ran the job from a different
   workspace path (a new job, a renamed folder, a second agent) — and a
   rollback step tagging "the previous image" would have no stable name
   to target.
2. **The `Snapshot previous image` stage tags the current `:latest` as
   `:rollback` before `Build` overwrites it.** This costs nothing (it's
   a tag, not a copy) and means there's always a known-good image on the
   host to fall back to, right up until the moment a new one is confirmed
   working.

If `docker compose up` fails outright, or the container starts and then
exits before the health check's first successful poll, the pipeline
re-tags `:rollback` back onto `:latest` and runs
`docker compose up -d --no-build` — which reuses the already-tagged image
instead of rebuilding — then fails the build. The net effect: the commit
that broke things is clearly marked as failed in Jenkins, but the site
itself is back on the last version that worked, unattended. The one case
this can't help is the very first deploy on a fresh host, where there's
no previous image to snapshot — the pipeline logs that explicitly instead
of pretending a rollback happened.

This is deliberately narrower than a generic blue/green or canary setup:
there's only one host and one container, downtime during the brief
`docker compose up` swap is expected and acceptable, and the goal is
purely "don't stay down because of a bad commit," not zero-downtime
deploys.

### Why "crashed" and "slow to respond" are handled differently

The health check stage distinguishes two states that look similar from
the outside but mean very different things:

- **The container process exited.** Checked via
  `docker inspect -f '{{.State.Running}}'`. This can only mean the app
  itself failed to start — a thrown exception during boot, a missing
  required env var, a port already in use inside the container. There is
  nothing to wait for; retrying the HTTP probe would just fail forever.
  This triggers rollback.
- **The container is running but hasn't answered a request yet.** This
  covers a slow cold start or a brief moment where the Node process is up
  but not yet listening. The container is confirmed alive, so there's no
  reason to treat this as a failed deploy — it's logged as a warning
  (with the last 80 lines of container logs attached for whoever looks at
  the build) and the pipeline continues to `SUCCESS`.

The probe itself runs as `docker exec propstgonz-web wget ...
http://127.0.0.1:4321/` — from *inside* the container — rather than
curling `localhost:4321` from the Jenkins agent. Jenkins commonly runs
containerized itself, in which case its own "localhost" is a different
network namespace from the host's (and `docker-compose.yml` publishes no port), so a
plain `curl` from the agent would never reach the site no matter how healthy
the deploy is. `docker exec` sidesteps that entirely: it goes through the
same Docker socket every other `docker` command in this pipeline already
uses, and always lands inside the target container's own network
namespace regardless of where Jenkins itself happens to run.

Conflating these two in an earlier version of this pipeline (a single
`curl -sf ... || exit 1` after a fixed `sleep 10`) is what used to mark
genuinely successful deploys as failed on a slow cold start, while
providing no actual recovery for the case that matters — a container that
crashed outright.

## Bugs found and fixed after the first production deploy

These were found by actually cloning and reading
[propstgonz-portfolio-backend](https://github.com/propstgonz/propstgonz-portfolio-backend)
and comparing against real Jenkins deploy logs, rather than assumed —
kept here so the reasoning isn't lost the next time something looks
similar.

- **The blog silently never worked.** `getPosts()` assumed
  the posts endpoint returned a bare JSON array. The real backend wraps
  it in `{ status, data, timestamp }`, so `Array.isArray(body)` was always
  `false` and every post silently vanished. Fixed by unwrapping `.data`.
- **Post content fetches were always rejected.** The origin-check
  (SSRF guard) required a post's `url` to share the posts endpoint's own
  origin. In the real deployment, post content is served from a separate
  nginx "bucket" service on a different host entirely. Fixed with the
  configurable allow-list of content origins.
- **The click counter incremented by 2 per click** (and the contact form
  could double-submit on a fresh page load). `astro:page-load` fires on
  the *initial* page load too (since Astro 5.4.2), not just subsequent
  navigations — every affected component was calling `setup()` immediately
  **and** registering it as a listener for that same event, double-binding
  every handler the first time a page was opened. Fixed by relying solely
  on the `astro:page-load` listener everywhere.
- **Jenkins deploys failed at the health check stage.** `docker-compose.yml`
  never published port 4321 to the host, so `curl localhost:4321` from the
  Jenkins agent had nothing to connect to even though the container was
  healthy. Fixed by adding a `ports:` mapping.
- **Wrong Docker network name(s).** An earlier version of this file used
  `proxy` + `internal` as two separate external networks, guessed from a
  stale copy of the original `docker-compose.yml`. The actual host network
  is a single `traefik-net`, confirmed by reading the real backend's own
  `docker-compose.yml` (which only ever attaches to `traefik-net`).
- **The whole site felt slow, not just the blog.** The homepage's blog
  teaser used to fetch posts server-side (`await getPosts()`) as part of
  rendering `/`, so *every* visit to the homepage — and every client-side
  navigation back to it — waited on the blog backend, even though that
  data isn't essential to the page. Combined with the two contract bugs
  above (which made the fetch effectively pointless anyway), this was the
  main cause of "everything hangs on first load" and "navigating feels
  stuck." Fixed by moving that fetch to `/api/latest-posts`, called
  client-side after the page has already rendered — see the route's own
  section above.
- **The click counter didn't persist.** It wrote to a JSON file at a
  bind-mounted host path; if that path didn't exist yet, or had the wrong
  owner/permissions after a redeploy, writes failed silently and the count
  reset. This was first "fixed" by dropping server-side persistence
  entirely and moving the count to `localStorage` — which worked, but
  traded away the one thing that made it fun: a single shared number
  going up for every visitor, not a private per-browser count. The actual
  fix was to stop treating the host path as something that might or might
  not exist: the Jenkins `Preflight` stage now runs `mkdir -p` on
  `/media/raid/database/portfolio-counter` before every single deploy, so
  the bind mount always has somewhere to write, and `/api/counter` (see
  "Server routes" above) is back to being the source of truth.
- **The visitor IP showed a loopback/container address in local dev.**
  The IP widget used to resolve the visitor's IP server-side
  (`/api/whoami`) from proxy headers Traefik sets in production
  (`X-Forwarded-For`, `CF-Connecting-IP`, `X-Real-IP`), rejecting any
  candidate in a private/loopback range before accepting it. That worked
  correctly in production but, with no reverse proxy in front locally,
  had nothing to fall back on except the raw socket address —
  `127.0.0.1`/`::1`. Replaced with a direct client-side call to
  `api.ipify.org` (see "Visitor IP widget" above), which reports the
  browser's real public IP the same way in every environment, at the
  cost of depending on a third-party service.
- **Jenkins marked working deploys as failed.** The health check stage
  used to call `error()` on a failed `curl`, failing the whole pipeline
  even though `docker compose up` had already succeeded and the container
  was running — "failure" there was really just "health check couldn't
  confirm it yet," not "the deploy didn't happen." It's now informational
  only: it retries for up to 30 seconds and logs the outcome (including
  the container's recent logs on failure) but never fails the build by
  itself. `Build` and `Deploy` failing for real still fails the pipeline,
  as they should.
- **The health check never once succeeded, even on healthy deploys.**
  Every single attempt logged `HTTP 000` — curl's code for "couldn't
  connect at all" — while the container logs in that same build showed
  `@astrojs/node` had already started listening. Jenkins itself runs in
  its own container (`/var/jenkins_home/...`), so `curl localhost:4321`
  executed as a plain agent step was hitting the *Jenkins* container's
  loopback interface, not the host's — the published port was never
  reachable from there in the first place, regardless of how the deploy
  went. This was silent because the stage is informational-only by
  design (see above), so it just logged a warning on every build forever
  instead of ever actually confirming anything. Fixed by running the
  probe with `docker exec propstgonz-web wget ...` instead of curling
  from the agent — see "Why crashed and slow to respond are handled
  differently" above.
- **The click counter didn't work on the deployed site at all.** Every
  `POST /api/counter` returned `403 Cross-site POST form submissions are
  forbidden` — Astro's built-in CSRF protection (`security.checkOrigin`,
  on by default) treats a POST with no explicit non-form `Content-Type`
  as a `<form>` submission and requires its `Origin` header to exactly
  match the request's own computed origin. Behind Traefik, `@astrojs/node`
  doesn't read `X-Forwarded-Proto`, so it always computes its own origin
  as plain `http://...` even though Traefik terminates TLS and the
  browser's real `Origin` is `https://propstgonz.baronette.es` — scheme
  mismatch, request rejected, every time, for every visitor, regardless
  of what `Origin` header the browser actually sent. Confirmed directly
  against production: a bare POST failed, a POST with a matching `Origin`
  header *still* failed, but a POST with `Content-Type: application/json`
  succeeded immediately — that content type isn't something a plain HTML
  `<form>` can send, so Astro's form-submission heuristic doesn't apply
  the origin check to it at all. Fixed by having `ClickCounter.astro`
  send that header (and an empty JSON body) instead of trying to get
  Astro to trust the proxy's forwarded headers, which would have meant
  either a global `security.checkOrigin: false` (weakening CSRF
  protection for every route, not just this one) or configuring
  `@astrojs/node` to trust `X-Forwarded-*`, which it doesn't currently
  support doing.

  **Superseded.** That per-caller workaround only ever covered the callers
  that adopted it. The contact form still sent a real `FormData` object, so
  `POST /api/sendMail` kept returning `403` for every visitor — the same
  bug, still live, just somewhere nobody had looked. The fix now sits in
  one place: `security.checkOrigin` is off in `astro.config.mjs`, and
  `src/middleware.ts` performs the equivalent check against
  `X-Forwarded-Proto` instead of the socket. CSRF protection is not
  weakened — the middleware still rejects a cross-site `Origin`, a missing
  `Origin`, and an `Origin` that disagrees with the `Host` (all three
  verified returning `403`). Trusting `X-Forwarded-Proto` is sound here
  because CSRF defends against browsers, and a browser cannot set that
  header or forge `Origin`.

- **The contact form never sent anything, for two independent reasons.**
  The first was the CSRF `403` above, which blocked the request before
  `nodemailer` ran at all. Behind it sat a second, separate bug: the route
  read its SMTP settings as `import.meta.env.SMTP_HOST` and friends. Vite
  substitutes `import.meta.env.KEY` *statically at build time*, and `.env`
  is listed in `.dockerignore`, so the builder stage compiled with no
  values at all and baked `undefined` into `dist/`. At runtime
  `docker-compose`'s `env_file` populated the real `process.env`, but the
  compiled code no longer read it. `createTransport` therefore always got
  `host: undefined`. Every other module had already moved to `process.env`
  (`counter.ts`, `metrics.ts`) or to the `env()` helper in `lib/api.ts` (now `lib/backend.ts`);
  `sendMail.ts` was the one file that never got either. Fixed by exporting
  `env()` and using it here too. `env()` now reads `process.env` *first*
  and falls back to `import.meta.env`, rather than the other way round, so
  runtime configuration always wins over anything that leaked into the
  image at build time — the previous order let a value present on the build
  machine permanently shadow the deployed one.

- **`X-Forwarded-For` was read from the wrong end.** `resolveClientIp` took
  the *first* entry of the chain, plus `CF-Connecting-IP` and `X-Real-IP`.
  Traefik *appends* the address it actually saw, so everything to the left
  of the last entry is supplied by the client and freely spoofable, and
  neither of the other two headers is set by any proxy in this deployment —
  they were pure user input. Any visitor could forge their IP, poisoning
  the visitor metrics and growing `perIp` without bound. Fixed in the
  shared helper (`src/lib/ip.ts`), which covers `/api/track`, `/api/whoami`
  and the new rate limiter at once.

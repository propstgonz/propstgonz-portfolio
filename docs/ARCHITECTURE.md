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
- the contact form, the panel and the visit count need a server.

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
project or rig) it is. Long texts, posts and project documentation, are a full
page instead: `src/layouts/Document.astro` draws the path, the title, the cover,
the index and the links to the previous and the next one.

| URL | left | middle | right |
|---|---|---|---|
| `/` | whoami | home list | who I am and the first three projects |
| `/contact`, `/stack`, `/faq`, `/links`, `/changelog` | whoami | home list | the section |
| `/projects`, `/blog`, `/rigs` | whoami | home list | the whole folder |
| `/projects/[slug]`, `/rigs/[id]` | home list | the folder | the item |
| `/projects/[slug]/docs`, `/posts/[slug]` | no columns: a full page | | |

An unknown project or rig is a 404; an unknown post, or a slug that is not
letters, numbers, `-` and `_`, redirects to `/blog`;
`/projects/[slug]/docs` without documentation redirects to the project.

They are ordinary links and work without JavaScript. On top of that,
`src/assets/scripts/explorer.ts` adds the keyboard (`↑` `↓` choose in the
middle column, `→` goes in, `←` and `Esc` go up, none of them while the focus
is in a field, a `summary` or the right column; on a phone `↑` `↓` scroll the
page) and keeps the scroll of each column between pages. In a document only `←`
and `Esc` do something: they go back to the card. Where `→` and `←` lead is
decided on the server (`data-enter`, `data-up`). The index of a document marks
the section being read; that script is in `Document.astro`.

Between 721 and 1040 px there are two columns: whoami goes under the home
list, and on the pages that do not have it the left column is hidden. Up to
720 px there is one column and the page itself scrolls: `/` shows who I am, the
home list, the projects and then whoami; every other page shows only its
content and a "go up" button, with the path fixed on top. The consent banner is
`sticky` at the bottom, so it never covers the end of the page.

## Thumbnails (`GET /thumb/[slug]`)

Post covers and project pictures that are full `http(s)` addresses are never
sent as they are to the lists: this route (`src/lib/thumbs.ts`) downloads the
picture (5 s, at most 15 MB, counted while it arrives), shrinks it to a 224 px
webp with `sharp` and keeps the last 100 in memory. The address of the picture
comes from the backend, looked up by slug (`?project` for projects); nothing
the visitor sends is fetched. `?v=` changes with the picture, so browsers keep
it for a day. If anything fails, it redirects to the original. Pictures that
are files of this site (`/img/...`, `/icons/...`) are used directly.
The post page itself shows the original cover under the title.

## Server routes (`src/pages/api/`)

All routes live under `src/pages/api/` and are plain Astro
[`APIRoute`](https://docs.astro.build/en/guides/endpoints/) handlers.
The ones that need data pass the request on to the backend (see "The backend").

### `GET|POST /api/counter`

Backs the click counter (`ClickCounter.astro`, drawn in the header and, for
phones, under whoami). Both methods are passed to the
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
A dropped connection is reopened by the browser itself; if the stream is closed
for good (a `502` during a deploy), the client opens another every 5 s. The
server keeps at most 1000 streams and answers `503` beyond that.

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
attachment (up to 3 GB) then goes to `PUT /api/contact/:id/file` in 2 MB
pieces (`src/assets/scripts/upload.ts`), with `x-upload-token` and
`x-offset`; the answer `{ received, done }`, or `409 { received }`, says where
to go on from. No answer, `429` (the previous piece is still running) and 5xx
are retried for over 70 s, waiting longer each time; `507` (no room, also
halfway) and any other 4xx show the server's `error` at once. An empty file is
sent as a message without attachment.
Pieces keep every request short, because Traefik cuts long ones at 60 s (2 MB
get through from 0.3 Mbps up; the server accepts pieces of up to 4 MB). While
a file is going up, leaving the site makes the browser ask first.
Both routes pass the request to the backend as it comes, without reading it into
memory; it checks everything, limits messages per IP and sends the notice email.

### Request bodies

`src/middleware.ts` refuses a body by its headers, before anything reads it:
`413` if it is longer than what the route reads (`bodyLimit` in
`src/lib/session.ts`, the same limits as the backend), `411` if it comes without
`Content-Length` (chunked). The answer closes the connection, so the rest of the
body is not taken in. Limits: the contact message 64 KB, a piece of the
attachment 4 MB, the panel 10 MB for `upload`, 100 KB for `login` and 1 MB for
the rest; `/api/consent` takes 4 KB.

### `GET /api/whoami`

`{ ip }` of whoever asks, never cached. The IP widget on the home page and the
FAQ joke (`src/assets/scripts/whoami.ts`) use it. No consent is asked: it is the
site itself telling you your own IP, with no third party.

## The panel (`/panel`)

One page (`src/pages/panel.astro`) drawn in the browser by
`src/assets/scripts/panel/`, with no framework:

| File | What it does |
|---|---|
| `main.ts` | Menu, which screen each `#address` shows, unsaved changes |
| `api.ts` | Every request; an expired session asks to log in and repeats it |
| `fields.ts` | Draws forms from `GET /admin/schema`: a new field in the backend needs nothing here |
| `views.ts` | Content sections, posts and projects |
| `messages.ts` | Contact messages |
| `editor.ts`, `dom.ts` | The save bar; small helpers |

Server side:

- `src/pages/api/panel/[...path].ts`: `/api/panel/x` is `/admin/x` in the
  backend. `login` keeps the session token in the `__Host-panel` cookie
  (HttpOnly, Secure, SameSite=Strict, 12 h); the page's JavaScript never sees it.
- `src/pages/api/panel/preview.ts`: markdown to the same safe HTML the site shows.
- `src/lib/backpressure.ts`: Astro does not wait for a slow browser when it
  writes a response, which would put a 3 GB download in memory. This does.

### Who can reach it

`src/middleware.ts` answers any route under `/panel` or `/api/panel` with the
normal 404 unless the IP is in `LAN_NETWORKS` (`src/lib/ip.ts`). It checks the
route Astro is about to run, so no spelling of the URL gets around it. The IP is
the one Traefik adds to `X-Forwarded-For`. **After deploying, open `/panel` from
mobile data and check it is a 404**: if Traefik saw a private address for
outside visitors (Docker NAT), everybody would look like the LAN. The panel's
`.js` and `.css` files are public, like the rest of the repo; they hold no data.

Every change in `/api/panel` needs the site's own `Origin`. Panel responses are
`no-store`, `noindex`, `no-referrer` and cannot be framed; the whole site sends
`nosniff`, `X-Frame-Options: DENY` and a `Referrer-Policy`.

## Visits and consent

`src/middleware.ts` counts on the server every `GET` that returns a `200` HTML
page, except the panel and preloads, and posts it to the backend's `/visits`
without delaying the page. Astro's prefetch is off so it does not inflate the
numbers.

| Sent | When |
|---|---|
| A random id of this page view, IP, path (no query), whether it is the LAN | Always |
| User-agent | Always, only to spot bots: the backend never stores it |
| Referrer, session id, and so browser and OS | Only if the visitor accepted |

The banner (`ConsentBanner.astro`) keeps the answer in the `propstgonz-consent`
cookie (12 months), because the server reads it. With `accepted`, the server
sets `propstgonz-session` (HttpOnly, gone when the browser closes); otherwise it
deletes it. Any element with `data-open-consent` opens the banner again. The
banner text promises exactly the table above: change one, change the other.

The page where somebody accepts was already counted without details. The id of
that visit is in the page (`<meta name="visit">`, new on every navigation), so
on Accept the banner calls `POST /api/consent` with `{ visit, referrer }`,
without keeping anything in the browser before. It only acts for the site's own
`Origin` and with the cookie at `accepted`: it sets the session cookie as the
middleware does, adds the IP and the user-agent, and the backend's
`/visits/consent` fills in that visit and no other (same IP, last hour). Two
people behind one IP cannot fill in each other's.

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
| `POST /visits` | the middleware |
| `POST /visits/consent` | `/api/consent` |
| `POST /login`, `/admin/*` | the panel |

### Cache and failures

Reads are kept in memory for 5 seconds, so the several components of one page
cause a single request. Saving in the panel expires them at once. Each read has a 3 s limit. If the backend fails, the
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
separates paragraphs, `#` becomes `##` because the title of the page is the only
`h1`, images must be `http(s)` or a file of this site (`/img/...`) and load lazily, external links get `rel="noopener noreferrer"`. Each `##` gets an
id starting with `doc-` for the index. `pnpm test`
checks it.

What `renderDoc` adds, for posts and documentation:

| Written in the panel | Shown as |
|---|---|
| A code block with its language | Colours (`src/lib/highlight.ts`), the name of the language and a copy button |
| A `flow` code block, one path per line: `a -> b -> c` | Boxes and arrows, vertical on a phone |
| `> [!NOTE]`, `TIP`, `IMPORTANT`, `WARNING`, `CAUTION` | A notice, as on GitHub |
| A line in italics right below a picture or a table | Its caption |
| A table with three or more columns | A table; on a phone each row is stacked |

### Search engines and link previews

`Layout.astro` writes the canonical address (no trailing slash), the `og:` tags
and, for the pages that pass a `schema`, a JSON-LD block: `ProfilePage` on `/`,
`BlogPosting` on posts and `BreadcrumbList` on projects. Its texts come from the
database, so every `<` is escaped. A project with a cover uses it as its preview
picture (JPEG, because LinkedIn may not take WebP); everything else uses
`public/metaimage.jpg`. `/sitemap.xml` lists `sitemapPaths()`
(`src/lib/items.ts`): a new section has to be added there.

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
persisted the same way in `Layout.astro`, so an undecided visitor who clicks a
link keeps seeing the same banner.

The columns are named after what they hold (`transition:name="c-projects"`),
so entering a folder slides the middle column to the left.

## Frontend design system

All visual decisions live in `src/styles/global.css`; components should use
its tokens and classes rather than arbitrary values.

- **Tokens (`@theme`).** A fixed type scale and the colour palette: ink blue,
  amber for what is selected and blue for links. Green and red only say how the
  form went. Every text colour passes WCAG AA on the background.
- **Background.** `src/assets/isobars.svg`, a weather chart with a low off the coast
  of Galicia, fixed behind everything. On a desktop each column paints its own
  piece of it (`background-attachment: fixed`), because it has to be opaque to
  slide over the others. Fainter where there is mostly text.
- **Fonts.** Red Hat Mono for the path, titles, navigation and code; Red Hat
  Text for reading. They are served from this site (`src/assets/fonts/`, with
  their licence), cut down to Latin.
- **Component classes.** `.card`, `.btn-primary` / `.btn-secondary`,
  `.btn-icon`, `.tag-*`, `.field`, the pieces of the explorer (`.app`, `.cols`,
  `.col`, `.items`, `.rows`, `.th`, ...) and of the documents (`.page`,
  `.document`, `.toc`, `.prose`, ...), with the tablet and phone rules at the end of the file. Interactive
  states are colour/border changes only; no hover "lifts".
- **Section headers.** `SectionHeader.astro` is an `h2` by default and `as="h1"`
  for the title of the right column, so every page has exactly one `h1`.
- **Accessibility baseline.** One global `:focus-visible` outline, a skip
  link to `#view`, the content (the right column; the error pages' `<main>`), and a
  `prefers-reduced-motion` block that disables animations and view
  transitions; the typewriter then shows a static line and the avatar video
  never loads.
- **Shared cookie names.** `src/lib/consent.ts`, used by the banner and the
  middleware. `src/styles/panel.css` holds what only the panel uses.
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
| `LAN_NETWORKS` | Who may open `/panel`, and which visits count as LAN. Comma separated, such as `192.168.0.0/16,10.0.0.0/8`. Do not include Docker's own network | No — empty or with a mistake, nobody can open the panel |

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

If `docker compose up` fails outright, or the site does not answer 200 within
about 30 s, the pipeline re-tags `:rollback` back onto `:latest` and runs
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

### The health check

The probe runs as `docker exec propstgonz-web wget ...
http://127.0.0.1:4321/` — from *inside* the container — rather than
curling `localhost:4321` from the Jenkins agent. Jenkins commonly runs
containerized itself, in which case its own "localhost" is a different
network namespace from the host's (and `docker-compose.yml` publishes no port), so a
plain `curl` from the agent would never reach the site no matter how healthy
the deploy is.

`/` answers 500 while the backend is down, so deploy the backend first.

## Bugs found and fixed after the first production deploy

History: some routes and files named here no longer exist.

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

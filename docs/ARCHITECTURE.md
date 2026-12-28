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
`src/lib/session.ts`, the same limits as the backend except `/api/chat`), `411` if
it comes without `Content-Length` (chunked). The answer closes the connection, so
the rest of the body is not taken in. Limits: the contact message 64 KB, the
assistant's question 64 KB on `/api/chat` (the backend's `/chat` takes 256 KB, so
this one applies), a piece of the attachment 4 MB, the panel 10 MB for `upload`,
100 KB for `login` and 1 MB for the rest; `/api/consent` takes 4 KB.

### `POST /api/chat`

The questions of the assistant. The body is JSON (`messages`, `lang`, `page`), and
the answer is a stream of server-sent events. It answers `404` while the assistant
is off, `403` for a request from another site and `415` without a JSON content
type. What it does, and why, is in [Translation and assistant](#translation-and-assistant).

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

A request with `X-Translate: 1` (the second request for a translated page, and the warming of translations) is not counted.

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
| `POST /translate`, `POST /chat` | the middleware (page translation), `/api/chat` |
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

## Translation and assistant

Two features use Google Gemini: the translation of the pages and the assistant
(a chat about the portfolio). Both are switched on by a key in the backend and
off in the panel. Without a key they do not show at all, and the site works as
before.

### Who does what

```
browser ──► web (this repo) ──► backend (propstgonz-backend) ──► Gemini (Google)
            /api/chat           /translate, /chat                two models
            page translation    store, limits, usage counts
```

The browser only talks to the web. The web talks to the backend with the shared
key, as it does for everything else. Only the backend calls Google, with
`GEMINI_API_KEY`, which is set only in the backend's environment. The key is kept
out of the web for two reasons: the web is the part that faces the visitors, and
the backend already holds what the features need (the database for the assistant,
the stored translations, the usage counts, and the panel's switches).

### Translating a page

1. **Language.** `src/lib/languages.ts`. The picker in the footer sets the cookie
   `propstgonz-lang`. The value `original` means no translation, even when the
   browser asks for another language. Without a cookie, the first language of
   `Accept-Language` that is a real language is used. There is no list of
   languages in the code: any tag that `Intl` knows works. `zh` and `pt` are split
   into the variants that matter (`zh-Hans`, `zh-Hant`, `pt-BR`, `pt-PT`); `pt`
   alone is Brazilian.
2. **Cutting the page.** `src/lib/localize.ts` reads the finished HTML with
   `htmlparser2`. A run of text with its inline tags (links, bold words) is one
   segment, with its exact start and end in the HTML. Some attributes are segments
   too: `alt`, `title`, `aria-label`, `placeholder`, `data-t-*`, and the
   description and social `<meta>` tags. Only text that is not already in the
   target language is taken. The language of a text is the `lang` of its nearest
   element, English when there is none.
3. **Tags.** Inline tags go to the model as numbers: `<1>a link</1>`. The model may
   move them, but must keep each one. Code-like elements go as `<x3>docker ps</x3>`
   and their content is copied back untouched.
4. **Never translated.** `code`, `pre`, `kbd`, `samp` and `var`; anything with
   `translate="no"`; `script`, `style` and `svg`, which includes the JSON-LD data.
   Addresses are not touched: only the text of a link, and `alt` and `title`, are
   translated. Names of people and projects are kept by the prompt, and the list of
   terms in the panel is checked by the code. A right-to-left language gets
   `dir="rtl"` on `<html>`.
5. **First visit.** The web asks the backend for what is stored, without waiting.
   Missing texts come back as `null`. The page is sent in the original language, with
   `data-untranslated="<lang>"` on `<html>`, so the visitor is not kept waiting.
6. **Second request.** `src/assets/scripts/language.ts` asks for the same address
   again with the header `X-Translate: 1`. This time the backend may ask Gemini for
   the missing texts, and the web waits up to 120 seconds. This request is not
   counted as a visit.
7. **The answer.** Everything ready: `200`, and the script puts the translated page
   in place, without loading it again. Not ready in time, or an error: `204`, and
   the page stays in the original language. Over the limit: `429`. The picker goes
   back to the previous choice and says "can't translate right now" for four seconds.
   A visitor who picked the language sees that message; a visitor who only arrived
   does not.
8. **All or nothing.** A page is put in place only when every text is there and
   valid. Otherwise the original stays, so a page is never half in one language.
   The backend rejects a translation that changes the tags, drops a term to keep,
   or is more than four times as long plus 200 characters. It counts as missing.
   The script does not swap the page while the visitor types in a field or the
   assistant is answering.

### What is stored

Collection `translations` in MongoDB (`src/translate.ts` in the backend; the expiry
index is in `src/db.ts`).

- **One document per text and language.** The `_id` is the language plus a SHA-256
  of the prompt version, the language the text is written in, the text, and the
  terms to keep that appear in it. The same text on another page, or for another
  visitor, gives the same document. A new term to keep asks again only the texts
  that contain it.
- **States.** `pending` while it is being asked, `done` with the text, `failed`
  with `retryAt`. A bad answer (missing or invalid after two rounds) counts as an
  attempt. The next try waits 10 minutes, then 40, then 2 h 40, and at most one
  day. A failure of the service itself (network, Google) gives `failed` with a retry
  after 2 minutes, and does not count as an attempt.
- **Only changed texts are asked again.** Unchanged texts are found and reused.
- **Expiry.** `usedAt` is set when a text is asked and, when it is read, at most
  once a day. A MongoDB index removes a document 180 days after its `usedAt`, so
  texts the site no longer has go away by themselves.
- **Warming.** `src/lib/warm.ts` in the web. A minute after any change in the
  panel, and every hour, and once when the web starts, it asks for every public page
  and rig in each language of the panel's list, as a visitor's browser would. What
  is stored costs nothing. A language stops after two pages that come back
  untranslated, and all warming stops on a `429`. It runs only while translation is
  on.
- **Usage.** `aiUsage` keeps one document per day (Madrid time): requests, errors,
  tokens, and translation requests per language. The panel shows the last 30 days.

To translate everything again, for instance after a change of prompt, bump
`VERSION` in `propstgonz-backend/src/translate.ts` (it is `1` now). The old texts
stop being used and go away after 180 days unused.

### The assistant

1. **Context from the database, at every question.** `portfolio()` in the backend's
   `src/chat.ts` reads the content sections, the projects with their documentation,
   the posts and the owner's notes each time. Nothing is copied to the web or kept,
   so a change in the panel is there at the next question. The text is always in the
   same order, so Google can reuse what it has already seen.
2. **Structured answer.** The model must answer in JSON: `basis`, `answer` (Markdown)
   and `refs` (up to four paths of the portfolio). The schema accepts only the four
   `basis` values and only the paths in the list.
3. **`basis`.** Shown under each answer, in the visitor's language: "from the
   portfolio" (`portfolio`), "portfolio facts plus an AI explanation" (`mixed`), "AI
   explanation, not from the portfolio" (`general`), "not documented in the
   portfolio" (`unknown`). The prompt asks the model to set it honestly and to say
   which part is general knowledge or a proposal. This lets the visitor tell the
   owner's facts from an explanation.
4. **Links.** A Markdown link is kept only if it goes to a page of the site, or to an
   address already in the content (repositories, live sites, social networks, tools,
   links, `mailto`). Any other link is shown as its text. `refs` become small cards
   under the answer; a project and its documentation are one card. A card is
   translated only if its translation is already stored.
5. **Streaming.** The backend sends the answer as NDJSON, in pieces. The web turns
   them into server-sent events. It renders the Markdown block by block and sends
   only the blocks that changed, at most every 120 ms. The last event carries the
   basis, the cards and whether the answer was cut short.
6. **Conversation.** Kept only in the browser's `sessionStorage`, so it ends with the
   tab. The server stores nothing. Each question sends the last 12 messages, up to
   4000 characters each, within 64 KB. "New conversation" clears it. Stop keeps what
   has arrived.
7. **Repeated first questions.** The first question of a conversation, with the same
   language, page and portfolio text, is answered from memory for 24 hours (up to
   100 answers). The same question is not asked to Google twice. A restart clears it.

### Models, and why

| What for | Model | Why |
|---|---|---|
| Translating in advance (warming) | `gemini-helium` | Nobody waits, and each text is asked once and then kept: quality matters more than speed. |
| Translating while a visitor waits | `gemini-3.5-flash-lite` | A page takes 1 to 6 seconds. With `gemini-helium`, 20 to 90 when Google is busy. |
| Assistant | `gemini-3.5-flash-lite` | The visitor waits for it, and it is paid for at every question. |

So a language in the panel's list gets the better translation, and any other one gets
a quick one the first time somebody reads it.

When one model answers `429` (over its limit) or `503` (overloaded), it rests for
the time Google gives in `Retry-After` (if it gives none, a minute for `429` and 15 seconds for `503`).
Meanwhile the other model does the work. A failure that can be retried is tried once
more, with the other model first (the assistant only if it has not shown anything
yet). A `401`, `402` or `403` (wrong key, no billing)
stops calls to Google for both features for 10 minutes.

To change them, set `GEMINI_TRANSLATE_MODEL` (the careful one) or `GEMINI_CHAT_MODEL`
(the quick one) in the backend's environment.

### Limits and safety

Sizes:

- `/api/chat` in the web: a body of 64 KB, refused before it is read. The backend
  takes 256 KB on `/chat` and 1 MB on `/translate`.
- A question: 1000 characters. Each question sends at most 12 messages, the question
  and the earlier ones, of 4000 characters each.
- A translation request: at most 400 texts of 8000 characters. The batches sent to
  Gemini hold 40 texts or 6000 characters.
- An answer: at most 4096 tokens for the assistant, 16384 for a translation batch.

Per visitor (per IP; an IPv6 address counts as its `/64` network):

- Assistant: 12 questions every 10 minutes, and 60 a day. Cached answers count too.
- Translation: 30 requests every 10 minutes that have to wait for Gemini. Requests
  that only read what is stored are not counted. The web's own warming is never
  limited.

At the same time:

- One answer at a time per visitor. A second question gets `busy`.
- At most four answers at once in the backend. A fifth gets `busy`.
- At most three translation calls to Gemini at once. The others wait in a queue.

Budgets, per day (Madrid time, input and output tokens together):

- The assistant: 2,000,000 tokens. The translation: 1,000,000. Set them with
  `CHAT_DAILY_TOKENS` and `TRANSLATE_DAILY_TOKENS` in the backend. When the
  assistant's budget is spent, it refuses with `limit`. When the translation's is
  spent, no new translations are asked; the texts already stored still show.

Time:

- The assistant stops after 60 seconds in the backend and 90 in the web. A
  translation call stops after 90 seconds. The page waits 120 seconds at most.

Prompt injection:

- What visitors write never goes into the instructions. Questions and earlier
  messages go as user turns, and the prompt says they are untrusted.
- The page in the instructions is the visitor's page only when the portfolio knows
  it. Otherwise it is `/`.
- Answers go through the same sanitiser as the rest of the site, so no images and no
  scripts. Links are checked as above, and `refs` are checked against the list twice:
  by the schema and by the code.
- A translation item is data, and the prompt says so. A translation that changes the
  tags, drops a term to keep or is too long is discarded.
- Only the owner's notes and the terms to keep, written in the panel, go into the
  instructions, together with the language's name (checked by the code) and the
  page's path (checked against the list).

What is not stored or logged:

- Conversations are not stored on the server and not logged. They exist only in the
  browser's session storage.
- Gemini is asked with `store: false`, so Google does not keep the conversation.
- The logs never carry the conversation. Errors from Google are logged with their
  status and message, with the key removed and cut to 300 characters. Other errors
  in the assistant are logged by name only.
- IP addresses are kept in memory only, for the limits. A restart clears them.
- Kept on the server: the translations (texts of the site, not of visitors), the
  first-question answers in memory for 24 hours, and the usage counts per day.
- The assistant's note on the page says that what is written goes to Google, so
  visitors are asked not to write personal data.

### When something fails

| Situation | What the visitor sees |
|---|---|
| No key, or translation or assistant switched off in the panel | No picker, or no button. The site as before |
| The backend cannot be reached | No picker and no button. The pages follow the usual rules (see "Cache and failures") |
| A page is not fully translated yet, or Gemini is paused | The original page. The picker says "can't translate right now" if the visitor chose the language |
| Translation over the per-visitor or the daily limit | Same as above: the original page |
| Assistant: a visitor asks too often (12 in 10 minutes, or 60 in a day), or the assistant's daily budget is spent | "Too many questions for now. Try again in a few minutes." |
| Assistant: four answers already running, or one already running for this visitor | "Several people are asking at once. Try again in a moment." |
| Assistant: Gemini paused or overloaded, a timeout, or a network error | "The assistant is not available right now. The rest of the site works as always." |
| Assistant: the answer is cut by the token limit | The answer, and "The answer was cut short. Ask to continue." |
| Assistant: the connection drops in the middle of an answer | The partial answer is removed, and the message above appears with a retry button |
| Assistant: the visitor presses Stop | What had arrived stays |

### Maintenance

- **Terms to keep.** In the panel, section IA, "Términos que no se traducen". Or put
  `translate="no"` on the element in the markup. A new term takes effect at the next
  request, and only the texts that contain it are translated again.
- **Changing the prompt.** The translation prompt is `system()` in
  `propstgonz-backend/src/translate.ts`; bump `VERSION` after a change (see above).
  The assistant's prompt is `system()` in `propstgonz-backend/src/chat.ts`. It applies
  to the next question, but the first-question answers in memory stay for up to 24
  hours, until a restart.
- **Checking the real key.** `docker exec -it propstgonz-backend node src/gemini-check.ts`.
  It translates three sample texts into five languages and asks two questions about
  the portfolio, and prints the time and the tokens. It stores no translation, but
  the usage counts.
- **A text in a component.** Write it in the markup, like any other text. A text that
  a script shows (for instance the assistant's messages) goes in a `data-t-*`
  attribute, because the translation reads the attributes and the script cannot.
- **A new language.** Nothing to do: a language is translated when a visitor picks it.
  To have it ready after each change, add its code in panel IA under "Idiomas que se
  traducen por adelantado".
- **Testing failures.** Run the backend with `node test/fake-gemini.ts 8787` and
  `GEMINI_URL=http://localhost:8787`. A text or question containing `!401`, `!429`,
  `!500`, `!cut`, `!error`, `!broken`, `!slow` or `!truncated` makes the fake fail that
  way.
- **Tests.** `pnpm test` in the web covers the localisation, the languages and the
  chat. `npm test` in the backend needs its test database.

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

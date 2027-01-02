# Frontend

> Rules, root page, content security policy, pitfalls, styles and skins of the web interface.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Frontend

Vue 3.5 interface in TypeScript, npm workspace `@elpis/web` (`apps/frontend/`),
built by Vite into `apps/frontend/dist/` (`npm run build:web`, when the
release is prepared; never on the production server, which is
offline). Entry points: `src/entries/main.ts` (application: chat, editor,
routines…) and `src/entries/admin.ts` (console), preceded by
`diagnostic.ts` (error window if nothing is mounted). `index.html` and
`admin.html` place them with `<!-- @entree … -->`, which
`apps/core/src/web/pages.ts` replaces with the tags of the Vite manifest
(hashed names, long cache).

| Area                                                                                         | Role                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/platform/http/`                                                                         | Typed REST client: `ApiResult<T>` (success, expiry, denial, conflict, cancellation, network, server error, invalid payload), `{"detail"}`/422 decoding, XHR attached to the session                                                                                                                                                      |
| `src/platform/streams/ndjson.ts`                                                             | NDJSON reader of the chat stream                                                                                                                                                                                                                                                                                                         |
| `src/platform/i18n.ts`                                                                       | Interface language: the one `t("namespace:key")`, catalogues of `packages/i18n/locales` loaded per language, switch without reload, `elpis_lang` cookie ([docs/i18n.md](i18n.md))                                                                                                                                                        |
| `src/features/auth/`                                                                         | Session (state machine, generation, resource owners), sign-in, sign-out, public config, system SSE (`system-sse.ts`)                                                                                                                                                                                                                     |
| `src/features/chat/`                                                                         | Chat core (`core/`: `setupChat`, stream view `stream-view.ts`, send, resume, stop, reattachment to runs, parts linked by `links.ts`), exhaustive reducer on `EvenementFlux`, composer (`composer/`: "/" menu, templates, drop), history and search, virtual scrolling, sanitized Markdown/SVG rendering (`render/`), tool segments, models |
| `src/components/chat/`                                                                       | Chat SFCs: column (`ChatPage`), sidebar, message, windows (`modals/`)                                                                                                                                                                                                                                                                    |
| `src/features/editor/`, `src/components/editor/`                                             | Editor: Monaco (ESM, workers), tree, tabs, split view, save (409/412/503), Git, terminal, previews, Office; `src/features/terminal/` (xterm, sessions)                                                                                                                                                                                   |
| `src/features/web-preview/`, `webview.html`                                                  | Servers of the sandbox in the editor: the page of Elpis around the isolated frame (`wrapper.ts`, entry `webview.ts`), and the script the core writes at the start of each page of the server, in one file (the rest of the folder, entry `webview-page.ts`)                                                                              |
| `src/features/admin/`, `src/components/admin/`                                               | Console: page registry (`registry.ts`), settings of the pages (`settings/`, one line each), navigation, per-page saving, Ctrl+K palette, pages as SFCs (`*Page.vue`)                                                                                                                                                                     |
| `src/features/settings/`, `src/components/settings/`                                         | Settings: appearance and skins, prompts, archives, MCP servers, connectors, sampling, memory                                                                                                                                                                                                                                             |
| `src/features/templates/`, `src/components/templates/`                                       | Prompt templates: variables of the text (reading, mistakes, writing), form with the list at the cursor and the sheet of a variable; the fill window belongs to the chat                                                                                                                                                                  |
| `src/features/{routines,images,voice,mascot,skills}/` and `src/components/` of the same name | Routines, image generation, voice (AudioWorklet), mascots, skills                                                                                                                                                                                                                                                                        |
| `src/features/studio/`, `src/components/studio/`                                             | Studio: creation bar (images, videos), gallery of the account's images and videos, panel and versions, imports; `editor/`: local retouches on a canvas, AI edit by instruction or by zone                                                                                                                                                |
| `src/features/desktop/`                                                                      | Desktop machines of the account and the active one (Settings › Tools)                                                                                                                                                                                                                                                                    |
| `src/utils/`                                                                                 | Pure functions (JSON, ANSI, line diff, minimal edit, Office model)                                                                                                                                                                                                                                                                       |
| `src/app/root/`, `src/components/root/`                                                      | Roots of the two pages: `createRoot()` (chat: shared state, module mounting) and `createConsoleRoot()` (console) on a common base (session and HTTP, toasts, confirmation windows), keyboard of each page (focus trap, Esc cascade, shortcuts); of the chat page alone: context menu, outside click, thread scrolling, tab resume; `App.vue` (chat) and `AppConsole.vue` (console)|
| `apps/frontend/test/`                                                                        | Vitest tests (`web` project, happy-dom), same layout; `devs/main` only                                                                                                                                                                                                                                                                   |

### Architecture rules

- **Contracts at the boundaries.** All received JSON is `unknown` and validated by the
  Zod schemas of `@elpis/contracts` (`packages/contracts`, also tested against
  the real core's responses) before entering a model. Stream events
  are a discriminated union; an unknown event is logged without being applied.
- **Injected domains.** Each feature exposes a typed domain, provided
  through `provide` under a key (`features/chat/page/domains.ts`,
  `features/editor/domain.ts`, `features/admin/domain.ts`…) and read by its
  components; a missing key is named at mount time, a member the page root
  lacks fails the type check. No `$root`, no global
  store; local state for windows and controls.
- **Third-party objects outside reactivity.** Monaco, xterm, editor models:
  `shallowRef`/`markRaw` and explicit notifications.
- **Interleaved chat**: text and tools alternate in their actual order (`segTexts` +
  `step.seg`); `tool_history` is sent as a **delta**, not cumulatively.
- **Frozen messages**: persisted messages are not made reactive
  (`features/chat/history/history.ts`); mutations go through `setMsgUi`
  only.
- **Single serialization**: one serializer per complex payload (e.g.
  `execConfigPayload()` in the console).
- **Sanitized HTML rendering**: Markdown, SVG and previews go through DOMPurify;
  no `v-html` on unsanitized content.
- **Offline**: no external resource; Monaco and xterm are chunks
  loaded on open, Mermaid, ECharts and highlight.js use their
  distribution files copied by Vite and loaded on demand
  (`apps/frontend/vendor.config.mts`, `src/platform/vendor.ts`).

### Root, shell pages and compiler-free build

- **Shell pages.** `index.html` and `admin.html` contain only a mount
  point (`<div id="app">`), the diagnostic window and two
  `<!-- @entree … -->` markers: `diagnostic` (shows captured errors if nothing is
  mounted) then `main` or `admin`. No inline script or style: the page
  styles live in `src/styles/`. `apps/core/src/web/pages.ts`
  expands the markers from the Vite manifest and versions the static files
  (`?v=`).
- **SFC roots.** `src/entries/main.ts` and `admin.ts` mount
  `components/root/App.vue` (chat) and `AppConsole.vue` (console) with
  `createApp(…).mount("#app")`. Each has its own root in `src/app/root/`.
  `createRoot()` (`root.ts`, chat): shared state (`user`, `settings`,
  `messages`…), module mounting (`setupChat`, `setupEditor`,
  `setupSettings`…), context passed to the modules, lifecycle (sign-in,
  purge on sign-out, tab resume). `createConsoleRoot()`
  (`console-root.ts`): sign-in, appearance, language, help and the console
  modules (`setupAdmin`…); it mounts neither the chat nor the editor. The
  returned object is provided to the injected domains. Common to both:
  `page-base.ts` (account, session, HTTP client, restart banner),
  `chrome.ts` (toasts, announcements, confirmation, input and choice
  windows), `page-keys.ts` (Tab trap of large windows),
  `notifications.ts`. Chat only: `keyboard.ts` (Esc cascade,
  Ctrl+Shift+O), `context-menu.ts`, `outside-click.ts`, `scroll.ts`,
  `tab-session.ts`; console only: `console-keys.ts` (its Esc cascade). No
  global is published for other scripts; only page flags (`window.__ADMIN_ONLY_MODE__`, addresses
  of the other process) are set before mounting (`src/app/page.ts`).
- **Compiler-free Vue.** `vue` is resolved to `vue.runtime.esm-bundler.js`
  (`apps/frontend/vite.config.mts`): all templates are SFCs compiled at
  build time; a maintainers' test fails if the compiler comes back into a
  chunk.
- **On-demand loading.** `src/platform/vendor.ts` (`ensureVendor`)
  loads Mermaid, highlight.js and ECharts from their hashed
  files (`virtual:elpis-vendor` map set by the entry point); Monaco, xterm and
  the welcome engine are imported chunks.

### Content security policy (CSP)

The `/` (chat), `/` and `/admin` (console) pages receive `POLITIQUE_CSP`
(`apps/core/src/web/pages.ts`), set by
`apps/core/src/web/routes.ts` according to `security.csp` in `config.json`,
reread on each page ([configuration](configuration/startup.md#content-security-policy-securitycsp)):

```
default-src 'self'; script-src 'self' 'sha256-…'; style-src 'self' 'unsafe-inline';
img-src 'self' data: blob:; media-src 'self' blob:; object-src 'none';
base-uri 'self'; frame-ancestors 'self'; form-action 'self'
```

One inline script only, allowed by its hash: `SCRIPT_HABILLAGE`, written by the
server in place of the `<!-- @habillage -->` marker, sets the body classes (and
the skin's stylesheets) of the last appearance remembered by the browser
(`apps/frontend/src/features/settings/skin.ts`, `localStorage` key
`elpis-habillage`), otherwise of the instance's default skin, before the first paint. That default
is data on the template (`data-skin`, `pageSkin` in `apps/core/src/appearance/skins.ts`), so the
script and its hash never change. No other inline script, no evaluated
script (`eval`, `new Function`): Zod runs in
`jitless` mode, set by `src/platform/zod-no-eval.ts`, imported first by
the entry points (a schema built earlier would read `jitless` as false and probe
`new Function`). Each opening is justified by a violation report:
`'unsafe-inline'` for styles (Monaco, Mermaid, xterm, ECharts set
`style` attributes and `<style>` elements), `data:` for attached images, logos
and skins, `blob:` for browser screenshots and
for voice playback. The sandbox previews and the OAuth consent screen
keep their own policy.

A document `about:srcdoc`, `about:blank`, `blob:` or `data:` opened by the page
inherits this policy: its inline scripts are blocked there. Two cases:

- **HTML preview of a code block** (`features/chat/render/enrichment.ts`):
  the iframe (`sandbox="allow-scripts"`, opaque origin) loads `/apercu-code`,
  a fixed core page with its own policy (`POLITIQUE_APERCU_CODE`: sandboxed
  even when opened alone, `default-src 'none'`, inline scripts and styles,
  `data:`/`blob:` images and media, `frame-ancestors 'self'`). Its bootstrap
  announces "ready" to the parent window, which sends it the HTML through
  `postMessage`; it accepts only a message from `parent` and writes it with
  `document.write`.
- **PDF export** (`features/chat/export.ts`): the print window
  contains no script; the page calls `print()` once its document
  is loaded.
- **Report**: `security.csp: "report-only"` in `config.json` reports without
  blocking ([startup.md](configuration/startup.md)). In the browser checks of the
  test kit (`devs/main`), `ELPIS_CSP_JOURNAL=<file>` writes the violations,
  `ELPIS_CSP=report-only` does not block, and `ELPIS_CSP_POLITIQUE` sets the
  policy on the pages of the fake servers.

### Known pitfalls

- Never put a color class on `<body>` (the skin engine sets
  `body.elpis-skin-<id>`).
- A focusable `sr-only` in a scrollable container creates a scroll trap:
  `overflow: clip` + input as `absolute`.
- The global `Esc` listener is in **capture** mode: a component's `stopPropagation`
  is not enough, you must insert into the cascade of the page:
  `src/app/root/keyboard.ts` (chat) or `console-keys.ts` (console).
- A resource of a new type (font, worker, iframe from another origin,
  image or its `blob:`) must pass the CSP: report it (see above)
  before opening a directive in `POLITIQUE_CSP`.

### Styles

`style.css` imports the sheets of `css/`, in the order of the cascade: the tokens
(`tokens.css`, AA verified), code blocks, tabs, scrollbars, animations (with a
`prefers-reduced-motion` alternative), the Markdown prose styles. A **single** accent, blue in
the default skin; the other colors are semantic (status).

### Skins

- **Registry.** Built-in skins are described by
  `apps/frontend/css/skins/skins.json` (`id`, `label`, `desc`, `sw`, `palettes`, `darkBase`,
  `enabled_by_default`, `brand`, `mascot`); their stylesheet
  `css/skins/<id>/skin.css` is listed in the inert `<template id="elpis-habillages">` of
  `index.html` and `admin.html`: only the active skin's sheets are linked, before the first
  paint from the appearance the `@habillage` script settles on, then on demand,
  loaded before the body classes switch (`apps/frontend/src/features/settings/skin.ts`).
  Slate (empty `id`) is `style.css` with no class. `css/skins/<id>/editeur.css`
  (`ardoise/` for Slate) carries the skin's editor style; its presence is enough.
  `css/skins/<id>/polices.css` declares the skin's bundled fonts, apart from
  `skin.css`: an exported `skin.css` re-imports without them, and the browser
  downloads a font only when the active skin uses it.
- **Palettes and aliases.** `palettes`: color sets of the same structure, under
  the class `elpis-palette-<id>` (empty id: the base tokens), chosen by the
  `skin_palette` setting, a closed list read from the manifest. Registry `alias`:
  an old skin merged into another (`parchemin` → `elpis`, palette `argile`), resolved when
  reading and writing settings and for `skins.default`; its identifier
  stays reserved for import.
- **Plugins.** Imported (zip) or created from the console, stored in
  `SKINS_DIR` (`APP_SKINS_DIR`, default `user_skins/`):
  `<id>/skin.json` (`id, label, description, version, author, license,
darkBase, swatch, tokens: {light, dark}, css?, brand?`), optional `skin.css` and
  `editeur.css`, `assets/` (png, jpg, webp, gif). Strict validation
  (`apps/core/src/appearance/skins.ts`): tokens `--[a-z0-9-]`, values without
  `; { } < > \`, `url(` or `@`; stylesheet without `@import`, without external URL (only
  `url(assets/…)` and `data:image/…`), images checked by their bytes. The
  server generates the stylesheet (`body.elpis-skin-<id>{…}`, `.elpis-app-dark`
  variant, `--radius-*` scale); the front end links only that of the
  active skin (`<link id="elpis-plugin-skin">`).
- **Linked editor.** `GET /api/skins` announces `editor_css_url` if the skin's
  folder has a valid `editeur.css` (static for a built-in, route for an
  imported one); otherwise the editor stays classic, personal skins included. The
  `editor_ui` setting is `skin` (absent: default) or `classic`. The front end links the
  stylesheet on demand (`<link id="elpis-skin-editeur">`, without remounting Monaco),
  sets `.ed2` on the editor root and derives the Monaco and terminal theme from its
  tokens (`features/editor/editor-theme.ts`). An imported stylesheet follows
  the validation of `skin.css`.
- **State.** `config.json` › `skins`: `{"enabled": {id: bool}, "default": id, "enforced": bool}`,
  reread on each call. A plugin arrives disabled; Kiki is disabled by
  default; Slate and the default stay enabled. The user setting `skin`
  is reset to the default if it points to a disabled skin (GET and PUT).
- **Enforced skin.** With `enforced`, every account is read as one that chose nothing
  (`settings/document.ts`): the default skin, in its own colors. `GET /api/skins` then lists that
  skin alone, without palettes, and personal skins are off; the interface takes a list of one as
  "no choice" and shows its name. The skin sent by a `PUT` is ignored and the stored one is kept,
  so it comes back when the option is turned off. The mode stays the account's.
- **Routes.** `GET /api/skins` (enabled skins, default, mascots),
  `GET /api/skins/{id}/skin.css`, `GET /api/skins/{id}/editeur.css`,
  `GET /api/skins/{id}/assets/{nom}`, on `main` and the console; a disabled skin
  is read only in the console, by an administrator;
  `/api/admin/skins` (`GET`, `PUT` state, `POST` form, `POST /import`,
  `GET /{id}`, `GET /{id}/export`, `DELETE /{id}`), console only, page _Appearance › Skins_.
- **Two worlds.** The account has its own skin only in `main`: `/api/skins/perso*`
  is mounted only there, the console lists only instance skins and resets a
  `perso:<id>` to the default on read, without touching the stored value, and refuses it on
  write (403). `/api/admin/*` is never mounted in `main`
  (`estRouteAdministration`). `apparence-deux-mondes.test.ts` checks both directions.
- **Personal skins.** Each account can have its own skins,
  visible to it alone: a `skin.json` of **tokens only** (no `skin.css`, no
  image, no `brand`, no `mascot`), stored in
  `SKINS_DIR/_comptes/<uid>/<id>/skin.json` (the `_comptes` folder escapes
  `pluginSkins`, `_` not being allowed by `ID_RE`). Engine
  `apps/core/src/appearance/perso.ts`: `JETONS_PERSO` allowlist, `JETONS_REQUIS`
  core required in light and dark (a single set with `darkBase`),
  strict value grammar (numeric hex / `rgb()` / `hsl()` colors,
  `--radius` from 0 to 32 px), derivation of missing tokens, blocking WCAG
  contrast (4.5:1 text, 3:1 interface elements, math in
  `@elpis/common/couleurs`) and a stylesheet generated on the server under
  `body.elpis-skin-perso` and `body.elpis-skin-perso.elpis-app-dark`. Routes
  (session, `main` only): `GET /api/skins/perso`, `POST /api/skins/perso/verifier`,
  `POST /api/skins/perso` (400 with the report if an error remains, 409 if
  the id exists without `overwrite` or if the cap is reached),
  `DELETE /api/skins/perso/{id}`, `GET /api/skins/perso/{id}/skin.css`
  (owner only). `GET /api/skins` adds the `perso:<id>` entries
  (active feature) without changing its shape; `GET /api/skins/perso` gives `max`; the setting `skin = "perso:<id>"` is accepted only for the
  owner. Config: `skins.user_custom` (true by default, false: routes return
  403 and the skin goes back to the default) and `skins.user_max` (10). The account's folder goes
  away with the account (`admin/account-deletion.ts`) and follows the `SKINS_DIR` backup.
- **Mascots.** A single registry `apps/frontend/assets/mascotte/mascottes.json`,
  read by the server (validation of `welcome_mascot`) and served to the interface
  (`mascottes_catalogue`). Off by default: `welcome_mascot_on` absent or false
  gives the logo, except for a skin that brings its own as long as the account has not turned it off.
  The console's `mascotte_defaut` puts a mascot at the top of the account's list.

## Addresses

Each page has an address: `/` (new chat), `/chat/<id>`, `/projects`,
`/projects/<id>`, `/routines`, `/studio`, `/agents`. The core serves the same
document for all of them (`apps/core/src/web/app-paths.ts`), so every file is
asked from the root (`/static/…`). An address gives no right: the API checks the
owner, and the chat of another account is answered as a missing one.

- `platform/address.ts` reads and writes the addresses; a new page is added to
  `APP_PAGES` (`packages/contracts/src/app-pages.ts`), for the core and the interface,
  and opened by `openAddress` (`app/root/root.ts`).
- `app/root/address-sync.ts` follows `currentView`, the current chat and the open
  project: a page never touches the history itself. Back closes an open
  window or form first, as Escape does; the page of a project closes with its draft kept.
  On the first entry of the tab there is nothing to come back to: Back leaves the application.

## Beta features

One list, `BETA_FEATURES` (`packages/contracts/src/rest/reglages.ts`): `{ <id>: { accountDefault } }`.
A feature in it gets the "Beta" badge (`components/common/BetaBadge.vue`) next to
its settings menu entry and two switches:

- the admin makes it available to every account: Console › Beta features (one switch per entry of the list,
  `features/admin/settings/beta.ts`), `features.<id>` of `config.json`, on by default; off, its settings entry disappears and the feature does nothing;
- each account turns it on or off (`beta_features`, else `accountDefault`), from a switch in its tab (`setBeta`).

`GET /api/settings` gives `beta: { <id>: { available, enabled } }`; the front reads it with
`isBetaAvailable(id)` / `isBetaOn(id)` / `setBeta(id, on)` (`features/settings/beta.ts`), the server with
`isBetaActive()` (`apps/core/src/accounts/beta.ts`).

To add a feature:

1. a line in `BETA_FEATURES`, with `accountDefault: false`: a beta is off until the account turns it on;
2. `beta: "<id>"` on its entry of the settings rail (`features/settings/rail.ts`): badge, and hidden while unavailable;
3. its name and description in `features/admin/settings/beta.ts`: the page and the console search show it;
4. `isBetaActive(settings.beta_features, uid, "<id>")` where the server acts.

Projects have no switch of the account: where the server acts, `projectsAvailable()` (`apps/core/src/projects/store.ts`)
is enough.

Leaving beta = removing the line (and the checks it guarded).

[↑ Contents](architecture.md#contents)

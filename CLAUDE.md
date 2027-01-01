# CrootJS Project Instructions

This project uses [CrootJS](https://github.com/crootjs/lib) — vanilla ES6+ JavaScript modules imported straight from jsDelivr, no npm, no bundler. Follow these rules whenever you write, edit, or generate code in this project.

## Mandatory: separate HTML, CSS, and JS

- **No inline `<style>` blocks.** CSS goes in its own `.css` file, linked with `<link rel="stylesheet" href="...">`.
- **No inline `<script>` blocks with logic.** JS goes in its own `.js` file.
- **No inline `style="..."` attributes.** Use a class defined in the CSS file instead.
- **No inline event handler attributes** (`onclick`, `onchange`, `oninput`, etc). Attach listeners in JS with `addEventListener`, or with CrootJS's own helpers (`onClick`, `onChange`, `onInput` from `element.js`).
- **Every JS file must be loaded as an ES module**: `<script type="module" src="script.js"></script>` — never a plain classic script with inline logic.

Exception: a third-party library's own CDN `<script src="...">` tag is fine — that's an external dependency, not inline application code.

Exception: `integrity.js`, which installs the import map with SRI hashes (see Importing CrootJS), is a classic `<script src="integrity.js"></script>` placed first in `<head>`: Firefox ignores an import map added after module loading started. It holds only that import map.

## Mandatory: no AI slop

- **Never invent an API.** Check every CrootJS function name, parameter order, and option against https://croot.js.org/llms.txt (or the module's docs page) for the pinned version before using it. If it doesn't exist, write the code explicitly instead of guessing.
- **Use CrootJS instead of re-implementing it** (`api.js` requests and uploads, `element.js` DOM helpers, `form.js` validation messages, `router.js` page routing, `combobox.js` searchable selects, `table.js` data tables, `chart.js` charts, `markdown.js` Markdown, `qr.js` QR codes, `openapi.js` API documentation from an OpenAPI spec, `map.js` maps, `model3d.js` 3D, `toast.js` notifications, `stream.js` AI answers and other streamed responses, `passkey.js` passkey sign-in, `croot.css` + `icons.css` styling and icons), and don't add libraries that duplicate it (Leaflet, Three.js, axios, jQuery, DataTables, Select2, Chart.js, marked, Swagger UI, js-yaml, Bootstrap/Bulma, icon fonts).
- **No dead weight:** no unused imports/variables/functions, commented-out code, `TODO` stubs, or files that aren't needed.
- **Comments explain why, not what** — no line-by-line narration.
- **No fake content:** no lorem ipsum, invented statistics, testimonials, or marketing claims; label sample data as sample.
- **Handle only errors that can happen**, following each function's contract (`api.js` reports network failure as `status: 0`); no `try/catch` that swallows errors.
- **Stay in scope:** don't rename, reformat, or restyle code the task doesn't touch.
- **Real HTML:** `<button>` for buttons, `<label>` for inputs, keyboard- and phone-friendly; no decoration nobody asked for.
- **Verify before saying "done":** run the page through a local server, check the console for errors, try the feature at phone width; say what you did not test.
- For editor autocomplete on CDN imports, copy [`crootjs.d.ts`](https://github.com/crootjs/lib/blob/main/crootjs.d.ts) next to your `jsconfig.json`.

## Mandatory: no "AI look"

Pages must not look AI-generated. Start from `croot.css` (+ optional `ui.css` components, a `themes.css` theme, `icons.css`) and the page patterns at https://croot.js.org/examples/pola/, then change only what the product needs.

- **No** gradient backgrounds or gradient text, glassmorphism/`backdrop-filter`, glows, blobs, hover lifts, scroll animations.
- **No** emoji as icons, icons in colored circles, or three identical feature cards; use `icons.css` next to text, or a plain list/table.
- **No** web fonts by default (Inter, Poppins): use the system stack from croot.css or the theme's heading font.
- **No** shadows/large radius on every card: borders and whitespace; shadows only on dialogs and menus; radius from `--croot-radius`.
- **No** marketing copy, slogans, invented numbers or testimonials; put the task first (a back-office page opens on its data).
- One accent color (`--croot-accent`), used sparingly. Never color as the only signal: add text ("Naik 4%", "Gagal").
- Full rules with do/don't table: https://croot.js.org/docs/conventions#5-no-ai-look

## Mandatory: a 404.html next to index.html

Every site (the folder with the site's `index.html`, e.g. the repo root on GitHub Pages) must also have a `404.html` in the same folder: separate CSS (croot.css is fine), absolute paths (`/`, `/style.css`) because it is shown for wrong addresses in every subfolder, `<meta name="robots" content="noindex">`, a plain message and links to the likely destinations. Example: https://croot.js.org/examples/pola/kosong-404/404.html

## Importing CrootJS

- Always import from a pinned version tag: `https://cdn.jsdelivr.net/gh/crootjs/lib@<version>/<module>.js`. Never `@latest` in committed code.
- Import only the specific module file(s) you use (e.g. `cookie.js`, `api.js`), not the whole library.
- For production, import from `min/` (since 0.0.44): `https://cdn.jsdelivr.net/gh/crootjs/lib@<version>/min/cookie.js`, and `min/croot.css` for stylesheets. Use the unminified `.js` only when actively reading/debugging the source. **Never mix `min/cookie.js` with `cookie.js` or `cookie.min.js` on one page** (one kind for every import, same version): they are different module URLs, so modules imported by both get loaded twice with separate state (e.g. a 3D viewer created through `min/mapmodel.js` is unknown to `model3d.js`). The older `.min.js`/`.min.css` names still exist, but jsDelivr sometimes replaces them with its own build, which fails SRI checks. Pin to a tag, not a commit SHA from `main`. Add `<link rel="modulepreload">` in `<head>` for each imported CrootJS module and the modules it imports (list: https://croot.js.org/docs/en/#loading-faster-with-modulepreload), so they download in parallel.
- Never import from `jscroot/lib` or follow jscroot.github.io: that is the old name, no longer maintained, with different APIs. The repo is `crootjs/lib`.
- To lock file contents (SRI): since 0.0.42 each release has `integrity.json`; hash only `min/` files or the original `.js`/`.css`. `integrity` on `modulepreload` is enforced only by Chromium, so also list every imported module and its dependencies in an import map `integrity` key installed by `integrity.js`, and put the same hash on the `modulepreload` lines. Bump versions and hashes together with `python3 bump-pins.py <version|latest> [folder]` (https://raw.githubusercontent.com/crootjs/lib/main/tools/bump-pins.py), never by hand. Details: https://croot.js.org/docs/en/#locking-file-contents-with-integrity-sri
- With a strict Content-Security-Policy (no `'unsafe-inline'`), link each used module's CSS as `<link rel="stylesheet" id="crootjs-<module>-style" href=".../min/<module>.css">` and allow the import map's hash in `script-src`: https://croot.js.org/docs/en/#sites-with-a-strict-content-security-policy
- `api.js` callback functions are NOT `(url, ..., responseFunction)` uniformly — check the exact parameter position per function (`getJSON(url, responseFunction, tokenkey?, tokenvalue?)` vs `postJSON(url, data, responseFunction, tokenkey?, tokenvalue?)`) before writing a call. `getJSON`/`postJSON`/`putJSON`/`deleteJSON` also return a Promise of the same `{ status, data }`, so `responseFunction` may be `null` with `await`; the Promise never rejects (network failure = `status: 0`, with `error` = `"timeout"`/`"offline"`/`"network"`). Since 0.0.29 the argument after `responseFunction` may instead be an options object `{ headers, timeout, cache: { key, ttl } }`, and results also carry `headers` (response `Headers`) and `cached`. `ttl` is in seconds and only `ttl` saves requests (a `304` still counts against API quotas). Since 0.0.35 `cache` also takes `staleIfError: true` (stored data with `stale: true` and, since 0.0.37, `staleReason` when the request fails) and `select: data => subset` (trims what is stored and returned; a throwing `select` gives `error: "select"`). Since 0.0.37 the callback always runs asynchronously, also on a cache hit. Since 0.0.30 there is also `signal` (AbortSignal; `error: "abort"`), and file uploads/downloads should use `uploadFile(url, inputIdOrFile, responseFunction, { field, data, headers, onProgress })` / `downloadFile(url, responseFunction, { fileName })`, which return the same result shape.
- `websocket.js`'s `openWebSocketSetId` is Promise-based (asynchronous) — it does not return a `WebSocket` synchronously.

## Reference

- Full API reference (per module): https://croot.js.org/docs/
- Coding conventions & rationale: https://croot.js.org/docs/conventions
- Source: https://github.com/crootjs/lib (rendered README: https://croot.js.org/lib/)
- Working examples: https://github.com/crootjs/examples (live: https://croot.js.org/examples/)
- Machine-readable module summary: https://croot.js.org/llms.txt

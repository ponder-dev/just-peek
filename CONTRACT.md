# Just Peek: the engine and command line contract

What `src/engine.cjs` and `src/cli.cjs` promise. `src/main.cjs` calls the engine; a script or an
assistant calls the command line. `src/plan.js` and `src/cards.js` are pure (no Electron, no disk, no
network, no `require`), so the window and the command line make identical cards from identical input.
The window may load both in the renderer and draw from the same data.

Anything marked **Open** is a disagreement or a gap, written down so both sides can carry on.

## 1. The network rule (what the engine may reach)

Everything that touches the network lives in one file, `src/net.cjs`. Nothing else in `src/` makes a
request. It may fetch only:

1. the one address the person gave (http or https, no `user:pass@`),
2. the images and icons that page itself names (`og:image`, `twitter:image`, `link rel=icon`,
   `apple-touch-icon`), nothing else on the page.

Those may be on whatever site the page says. Plain GET, no cookies, no referrer, no accounts, no telemetry, no update check. A local
file never touches the network for the page; the one exception is the first PNG export from an npm install
fetching Electron (below), which `--no-fetch` stops. Every request made is returned in `fetched` so the window can
say "fetched 3 things from example.com". Details and the safety limits are in section 6.

The one other file that reaches the network is `src/kit/own-electron.cjs`. Installed from npm, the command line has no
Electron (npm leaves it out) and needs one to draw PNG cards, so on the first PNG run it fetches Electron once from
Electron's own release page (`github.com/electron/electron/releases`), refuses any file that does not match the SHA-256
pinned in `src/electron-pins.json` (the exact version in `package.json`, written by `scripts/kit/pin-electron.cjs`), and keeps
it in the user's cache folder, so no second download follows. It prints one plain line on stderr first, and nothing
under `--quiet` or `--json`. It never loads a page, sends nothing about the person or the page, and never runs with
`--no-fetch` (the cards are then SVG, exit 3, with the reason). The window app carries its own Electron and never
downloads. `JUSTPEEK_ELECTRON` names an Electron program instead and skips the download.

## 2. The result of one look (`look`)

One object is the whole job. The window and the command line both hold it, and cards are built from it.
Schema `justpeek.look/1`.

```
{
  schema: 'justpeek.look/1',
  source: { kind: 'url' | 'file', input, url, finalUrl, file, status, contentType, bytes, truncated },
  meta: {                       // what the page says, after decoding entities; every field null when absent
    title, description, lang,
    og:   { title, description, image, imageAlt, imageWidth, imageHeight, url, type, siteName, locale },
    twitter: { card, title, description, image, imageAlt, site, creator },
    canonical, favicon,         // absolute where the base is known
    icons: [{ href, rel, sizes }],
    base,                       // <base href> when present
    tagsFound: ['og:title', ...],
  },
  image: null | {
    declared,                   // the value as written in the page
    url,                        // resolved (null when it cannot be: a relative one with no page address)
    relative: bool,             // the page wrote a relative address
    source: 'og:image' | 'twitter:image',
    loaded: bool,               // got bytes and they were a picture
    status, error,              // error: plain sentence when loaded is false
    format: 'png'|'jpeg'|'gif'|'webp'|'avif'|'svg'|null,
    width, height, bytes,       // bytes is the length served (null when unknown)
    data: Buffer | null         // only when the call asked for { keepImage: true } (export, window)
  },
  favicon: null | { url, loaded, format, width, height, bytes, data },
  xImage: null | { ...like image, source: 'twitter:image' },   // with the twitterImage option (on by default), when it differs
  fetched: [{ url, role: 'page'|'image'|'icon', status, bytes, redirects: [url], error }],
  cards: [<card>],              // section 4
  warnings: [<warning>],        // section 5
  options: { solidOnly, twitterImage },
}
```

## 3. Engine calls (`require('./engine.cjs')`, all async unless noted)

Progress: every call that takes `onProgress` calls it with `{ stage, fraction, name }`, `stage` one of
`'page' | 'image' | 'icon' | 'cards' | 'export'`, `fraction` 0 to 1 within the stage (may stay at 0 until
done when the server sends no length), `name` the address or file being handled. Calls take `ctl` from
`control()`; `ctl.cancel()` stops cleanly, aborts any open request, and the call rejects with
`err.cancelled === true`. A stopped export leaves no part file.

| Call | Returns |
| --- | --- |
| `control()` | `{ cancelled, cancel() }` |
| `look(input, { platforms, dark, keepImage, onProgress, ctl, fetch })` | a `look` (section 2). `input` is an address (`http://` or `https://`; a bare `example.com/page` gets `https://`) or the path of a local `.html`/`.htm` file. `platforms` is an array of ids (default all). `dark`: `'both'` (default) \| `'light'` \| `'dark'`. `solidOnly` (default `switches.SOLID_ONLY`): only the places with solid documentation. `twitterImage` (default `switches.TWITTER_IMAGE`, now true): also fetch `twitter:image` when it differs. `fetch` is `false` to refuse any network use (a url then rejects with `offline`). Never throws for a missing image or a failed icon: those are `warnings`. Rejects (with `err.code`) when the page itself cannot be read: `usage`, `missing`, `not-html`, `unreadable`, `offline`, `fetch-failed`, `blocked`, `too-big`, `cancelled`. |
| `readImageInfo(buffer)` (sync) | `{ format, width, height } \| null`, from the file header only (PNG, JPEG, GIF, WebP, AVIF, SVG). No decoding, no dependencies. |
| `exportCards(look, folder, { format, only, rasterise, onFetch, download, onProgress, ctl })` | `{ folder, files: [{ file, platform, theme, format, bytes }], skipped: [{ platform, theme, reason }] }`. `format` is `'png'` (default) or `'svg'`. `only` is a list of `'<platform>-<theme>'` keys (one or all). `look` must have been made with `keepImage: true`. PNG needs a rasteriser: `rasterise(svg, { width, height }) -> Buffer` (the window passes one that draws the SVG in an offscreen window). With none given the engine asks the command line's own rasteriser (section 8); with none found it gets Electron once (`download` is `false` to refuse; `onFetch({ browser, sizeMB, folder })` is called once, just before); with none available it writes the SVG instead and lists each in `skipped` with `reason: 'no-rasteriser'`. `folder` is created if missing; a file that exists is never overwritten (it becomes `name 2.png`). |
| `describeSources()` (sync) | `{ platforms: [...], rules }` for the window's settings: id, label, what each reads. Same as `plan.PLATFORMS`. |

Pure calls (`plan.js`, loadable in the renderer; `src/plan.js` exports them all):

| Call | Returns |
| --- | --- |
| `PLATFORMS` | `[{ id, label, kind, themes:['light','dark'], reads:[tags], specs }]`, ids: `imessage, whatsapp, discord, slack, x, facebook, linkedin, google`. |
| `parseHead(html, { base })` | the `meta` object of section 2, from page text. Tolerant of bad HTML; reads only up to `<body`; decodes entities. |
| `resolveUrl(value, base)` | absolute `http(s)` URL or `null`. |
| `buildCards(meta, { image, favicon, url, platforms, dark })` | `[<card>]` for each wanted platform and theme. |
| `findWarnings(meta, { image, favicon, url, cards })` | `[<warning>]`. |
| `fitText(text, { widthPx, fontPx, maxLines })` | `{ lines, cut, shown, cutAt }`: the width model all cards use (an estimate, see PLAN.md). |
| `isPrivateAddress(ip)` | true for loopback, private, link-local, unspecified and mapped forms. Used by `net.cjs`. |
| `cardSvg(card, images)` (`src/cards.js`) | `{ svg, width, height }` for one card, with a caption strip above it; `images` is `{ image: dataUri, favicon: dataUri }` (either may be null). The picture is the card at 1x plus 24 px of margin. Plain labels only, never a platform's logo or brand art. |

## 4. A card

```
{
  key: 'x-dark',                // '<platform>-<theme>'
  platform: 'x', label: 'X', theme: 'light' | 'dark',
  close: bool,                  // a close guess, not checked against the real app: the window and the command line say "close". Per card: Discord light, iMessage dark and small, Slack light and big picture are close; WhatsApp, LinkedIn and X's picture shape always are
  closeNote: string | null,     // the one plain sentence that says so (null when close is false)
  layout: 'large' | 'small' | 'text' | 'result',   // large image, side thumbnail, no image, Google's result
  width, height,                // px, the card drawn at 1x
  siteName, domain,             // what this platform shows above or below
  title:       { text, lines: [..], widths: [px per line], fit: px the text was fitted to, cut: bool, cutAt: index|null, shown: string },
  description: { text, lines: [..], widths, fit, cut: bool, cutAt, shown } | null,   // null: this platform shows none
  image: null | { box: {w,h}, ratio, crop: 'cover', lostPercent, fromW, fromH, scale: 'ok'|'upscaled'|'tiny' },
  favicon: bool,
  notes: [string]               // one plain sentence each: what this platform does that matters here
}
```

## 5. A warning

`{ id, severity: 'problem'|'warn'|'info', platform: id|null, message, where?: string, fix?: string }`.
`message` and `fix` are plain sentences; `where` says where text is cut (`"…after 'Our new spring'"`).
Ids: `no-title`, `no-description`, `no-og-title`, `no-og-description`, `no-og-image`, `no-og-url`,
`no-twitter-card`, `no-canonical`, `no-meta-description`, `no-image`, `image-relative`,
`image-not-loaded`, `image-not-checked` (a local file naming an online image), `image-outside-folder`,
`image-small`, `image-ratio`, `image-heavy`, `image-format`, `image-http`, `title-cut`,
`description-cut`, `no-favicon`, `favicon-not-loaded`, `favicon-root-relative`, `no-apple-touch-icon`, `no-manifest-icons`, `twitter-image-differs`, `twitter-image-not-loaded`, `redirected`, `page-truncated`, `og-url-elsewhere` (problem: og:url names another page), `og-url-drops-query` (warn), `tags-in-body` (info: tags found only in the body), `no-image-alt` (info), `image-transparent` (warn), `x-title-overlay` (info), `favicon-outside-folder` (info), `agents-differ` (warn: places were given different tags), `crawler-refused` (warn), `site-mapped` (info). Cut warnings carry `limit` (characters that show). A list also yields one result line `{action:'list', warnings:[{code:'shared-image', pages}]}` when pages share an og:image (not counted in `results`). A warning may carry `family: 'icons'` (a hint to Just Icons). On the command line each also has `code`, equal to `id`.
Each has a test.

## 6. Safety limits in `net.cjs` (each has a test)

- Only `http:` and `https:`. `file:`, `data:`, `ftp:` and the rest are refused, also on a redirect.
- No `user:pass@` in an address: refused.
- Redirects: up to 5, each re-checked by these same rules. A redirect to a private address from a public
  one is refused.
- Address policy: the page the person typed may be on localhost or the local network (they asked for it).
  A page on a public host may not send the tool to a private address (loopback, 10/8, 172.16/12,
  192.168/16, link-local, 100.64/10, unique-local IPv6), neither through an image or icon it names nor a
  redirect. The check runs on the address actually connected to, so DNS tricks do not get past it.
- Size caps: page 2 MB (reading stops at `</head>`), image 12 MB, icon 1 MB. Over the cap the body is
  dropped, not kept; the length is still reported.
- Time: 10 s for a request, 30 s for the whole look. Both stop cleanly.
- A local file's relative images are read only from the page's own folder and below, and only when the
  bytes are a picture. Anything else is `image-outside-folder`.
- A request is a GET with a fixed `User-Agent`, `Accept` for pages or images, nothing else of the person's. The
  agent is `JustPeek/<version>` for pictures, for `--as plain` and for the first view of nothing else; with `--as each`
  (the default) the page is asked for once per place with that place's published crawler agent (`plan.CRAWLERS`), the
  first sent alone and, if refused (401, 403, 406, 429, or a closed connection), the next tried (up to three), the rest
  in parallel. The result's `as` and each page entry in `fetched[].as` say which. Pictures are fetched once.

## 7. Command line (`justpeek`)

```
justpeek <url, file or list.txt> [-o folder] [--dry-run] [--json] [--platform a,b] [--dark] [--light] [--format png|svg] [--solid-only] [--twitter-image|--no-twitter-image] [--no-fetch] [--as each|plain|<place>] [--site address=folder]
justpeek --describe | --help | --version
```

One input (an address, a page, or a `.txt` list: one per line, blank lines and `#` comments skipped, relative paths taken from the list's folder; at most 200; each entry gets its own `result` or `error` line; with `-o`, each page goes in its own "name (share cards)" folder inside it; exit 3 when some failed and some did not, 1 when all did). Options: `-o <folder>` (`--export` is the old name) (write the cards as pictures; with
`--platform`, only those; `--format svg` skips the rasteriser), `--platform a,b` (ids above; default all),
`--dark` (dark cards only), `--light` (light only; neither: both), `--json`, `--progress`, `--quiet`,
`--as each|plain|<place>` (how the page is fetched, default `each`), `--site address=folder` (repeatable), `--dry-run` (look, name the pictures that would be written, write nothing: `outputs` lists them with `dryRun: true`), `--solid-only`, `--twitter-image` (the default), `--no-twitter-image`, `--no-fetch` (refuse any network use: a url then exits 2), `--help`, `--version`, `--describe` (answered
first, no work, no network, `ponderdev.cli-describe/1`; its `network` is an object, section 9).
A name starting with a dash goes after `--`.

With `--json` stdout is JSON lines only: one `result` line (or `error` lines), then a `done` line,
always. Without it, stdout is a short human report and stderr has progress.

`result`: `{type:'result', ok:true, tool:'justpeek', version, action:'look', input, url, finalUrl, title, description, image:{url, loaded, width, height, bytes, format, relative}|null, favicon:{url,loaded}|null, fetched:[...], tags:{found:[..], missing:[..]}, cards:[{key, platform, theme, layout, titleCut, descriptionCut, notes:[string], lostPercent}], outputs:[{path, kind:'card', platform, theme, format, bytes}], dryRun, warnings:[{code, id, severity, platform, message, ...}], problems:n, warns:n, export: null | {folder, files:[{file,platform,theme,format,bytes}], skipped:[...]}}`.

Errors: `{type:'error', ok:false, code, message, input?}`; done: `{type:'done', ok, results, skipped, failed, exit}`.
Progress is on by default for a list or an export (stderr; `--quiet` silences it): `{type:'progress', stage, percent, index?, of?}`, with a `page-done` stage per page of a list. `result` also has `as`, `image.alt` and `image.transparent`; `ok` is false when a card was written as SVG instead of PNG (exit 3). Saved PNGs are at twice the card's width and height; a card that did not draw is drawn again once before it is skipped.

Error codes: `usage`, `missing`, `not-html`, `unreadable`, `offline`, `fetch-failed`, `blocked`, `too-big`,
`cancelled`, `export-failed`, `failed`.

Every error's `message` is one plain sentence. A failure of the operating system (permission, a full disk, a
read only place, a name too long, a file in use, a folder gone) names the folder or file by its name only, never
the whole path, and gives the reason in words ("site (share cards) could not be saved: you do not have
permission to write there."); a reason with no words of its own is given as its code in brackets. The system's
own text (`EACCES: permission denied, mkdir ...`) never reaches a person, in the window or on the command line.

Exit codes: 0 done (warnings about the page do not change it: they are the answer); 1 failed (the page could
not be read or fetched); 2 usage (a bad option, no input, an export folder that is a file, `--no-fetch` with a
url); 3 partly done (the look worked and the export did not finish: no rasteriser so only SVGs were written,
or one card failed, each named in `export.skipped`); 129, 130, 143 stopped by hang-up, Ctrl-C, terminate (any
export part file removed).

Guarantees (each has a test): fetches only what section 1 allows, and says what it fetched; a local file
makes no request; `--describe`, `--help` and `--version` do no work and make no request; nothing is written
unless `--export` is given, and then only into that folder; no file already there is overwritten; the page's
own text never reaches a terminal as control characters; bad HTML never throws; no logos or brand art in
any card; no network in tests.

## 8. The rasteriser

PNG export needs something that draws SVG. The window has Chromium. The command line has no browser, so
`src/raster.cjs` looks for Electron (`JUSTPEEK_ELECTRON`, the app's own `node_modules/electron`, or the
running app) and draws through `src/raster-main.cjs`; none found means SVG only and exit 3. Nothing
else in the engine needs it. **Open** for the app helper: pass `rasterise` from `main.cjs` and the engine
never spawns anything.

## 9. `--describe` network

`network: { fetches: true, scope: 'the address you give, and the images and icons that page names', local: 'a local file makes no request', file: 'src/net.cjs', electron: '<the one Electron download, in words>' }`. Everywhere else the family says `false`;
`bin/tool-check` needs a declared exception for this one file (see PLAN.md).

## 10. Open

(Both items the app helper raised are fixed: a card with no site name or domain draws, and `cardSvg(card, images)` takes `{ image, favicon }` directly and returns `{ svg, width, height }`.)

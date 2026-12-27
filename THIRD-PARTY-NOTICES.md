# Third party notices

This file records what Just Peek carries that somebody else wrote, under what
terms, and where to get the original source. The full licence texts are in the
`licenses/` folder and are also readable inside the app under **Licences and
credits** in the footer.

Just Peek itself is GPL-3.0-or-later. See `LICENSE`.

## The short version, which is genuinely short

**There is one third party component, and the command line does not carry it
either, except to draw pictures.**

Just Peek vendors no binaries and has no runtime dependencies. Nothing under
`node_modules` ships. There is no image library, no browser engine used to read
a page, no font, no model and no wasm module.

That is what the job turned out to need. A page's tags are read by plain code
in `src/plan.js`, a picture's size is read from the first bytes of its file
(PNG, JPEG, GIF, WebP, AVIF and SVG headers), the cards are drawn as SVG by
`src/cards.js`, and the two places that touch the network, `src/net.cjs` (pages
and pictures) and `src/kit/own-electron.cjs` (getting Electron once, see below), use
node's own `http` and `https`.

## The network

Just Peek fetches the web address you give it, and the one picture and icon
that page names, on whatever site they are (which can be another one), with a
plain GET. No cookies, no referrer, no account, no update check, no analytics.
Nothing here is a service, an API or
a hosted model. A page on your computer is never sent anywhere. The file that
does this is `src/net.cjs`.

There is one other download, by `src/kit/own-electron.cjs`. The command line
installed from npm has no Electron, so the first time it saves PNG pictures it
gets it from Electron's GitHub releases
(`github.com/electron/electron/releases`), checks it against a pinned SHA-256
and keeps it in your user cache folder. It never does this with `--no-fetch`,
and the desktop app never downloads. The rest of the source has no network code.

## Electron, Chromium and Node.js

The application shell, and the only bundled third party component. Chromium
draws the window, and the saved pictures are the cards drawn by the same
Chromium. Node handles the files.

- Project: <https://www.electronjs.org>, source at
  <https://github.com/electron/electron>
- **Licence: MIT.** Full text: `licenses/electron-mit.txt`
- Electron is a devDependency here, because no source file in this repo needs
  it at runtime to be loaded by node, but electron-builder packs the Electron
  runtime into the desktop app, so it is genuinely bundled and belongs in this
  list.
- Electron carries Chromium and Node.js, which are themselves hundreds of
  components under their own terms. Their combined licence text ships inside
  the packaged app as `LICENSES.chromium.html`, put there by Electron rather
  than by us, and it is far too large to reproduce here.
- The command line reads and checks pages under any node 22 with nothing
  installed. To save the cards as PNG it borrows an Electron (the one named by
  `JUSTPEEK_ELECTRON`, the one in this folder's `node_modules`, or the copy it
  downloaded, as under The network). If that download is refused
  (`--no-fetch`) or fails, it writes SVG and exits 3.

## What is not here

No fonts are bundled: the interface uses the system UI font, and the cards use
generic font families. No platform's logo, mark or colours are copied into the
cards, which are plainly labelled as previews. No models, no sounds, no icon
sets, no analytics, no crash reporter, no update checker.

If any of that changes, this file changes with it in the same commit.

## Meeting the GPL terms

Just Peek is GPL-3.0-or-later and bundles one MIT component, which is a small
obligation. It is met like this:

0. **Compatibility.** MIT is compatible with the GPL in the direction that
   matters: MIT code can be combined into a GPL work.
1. **Notice.** This file, and the credits screen inside the app, name every
   bundled component, its licence and whether it was modified. Nothing was
   modified.
2. **Licence texts.** Shipped in full, in `licenses/`, in the packaged app, and
   readable from the footer without leaving the app. GPL v3 and the Electron
   MIT text are both present.
3. **Source.** Just Peek's own source is the repository this file is in:
   <https://github.com/ponder-dev/just-peek>. Electron's is linked above, and
   the build used is the published release, unmodified.
4. **Replacing it.** Electron is packed by electron-builder from the version
   pinned in `package.json` and `package-lock.json`. Change the pin, run the
   build, and the app is built on your Electron instead. Nothing is patched.
5. **Provenance.** The build has no fetch script of its own:
   `package-lock.json` records where the packed component came from. The copy
   the npm command line downloads is checked against the SHA-256 list in
   `src/electron-pins.json`.

If you would rather have the source on a disk than a link, ask and it will be
sent.

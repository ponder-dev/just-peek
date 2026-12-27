---
name: justpeek
description: See how a link or a web page will look when it is shared, and what to fix, with Just Peek (`justpeek`), PonderDev's free command line and app. Use when the user wants to check a page's share card or link preview before posting, or asks why a link looks wrong in iMessage, WhatsApp, Discord, Slack, X, Facebook, LinkedIn or a Google result: "how will this link look on Twitter", "why is there no picture when I share my site", "check my og tags", "is my title too long for Google", "make preview pictures of this page for the launch". It reads the page's title, description, image and icon, draws each card light and dark, warns about missing tags, wrong sizes and cut-off text, and can save the cards as PNG. Fetches only the address you give and the picture and icon that page names; a local HTML file never touches the network. Covers checking it's installed, the one command, reading its JSON result, and reporting back.
---

# Share previews with Just Peek

**Just Peek** (`justpeek`) shows how a link will look when someone shares
it, and says what is wrong with the page that makes it look bad. It is
PonderDev's free tool: page https://ponderdev.com/justpeek. Use it instead
of reading meta tags by hand or pasting a link into a chat to see what happens.

It draws eight places, each light and dark: iMessage, WhatsApp, Discord, Slack,
X, Facebook, LinkedIn and Google's search result. The cards are previews drawn
by the tool from what each place documents or is widely seen to do, so they
are close, not exact; the sizes and cut-offs are estimates. Say that if the
user is about to rely on one detail. No card carries a platform's logo.

## Is it installed?

    command -v justpeek && justpeek --version

If not, the command line installs with `npm install -g @ponderdev/justpeek`
(Node 22 or newer). Ask before installing anything. `justpeek --help` and
`justpeek --describe` only print, so they are safe to run.

## The one command

    justpeek https://example.com/post --json
    justpeek ./site/index.html --json
    justpeek https://example.com/post -o ./cards --platform x,facebook
    justpeek pages.txt --json --dry-run

- The input is a web address, a local `.html` file, or a `.txt` list (one address or page per line, `#` comments,
  the same list Just Shots reads; each page gets its own result line and its own folder under `-o`). Local files are read
  fully offline; a picture they name is found beside the page or below it.
- `--platform a,b` limits the places (`imessage, whatsapp, discord, slack, x,
  facebook, linkedin, google`). `--dark` or `--light` limits the theme.
- `-o folder` (or `--export`) saves the cards as pictures, one per place and theme, named
  `x-dark.png`. It never overwrites: a name that is taken becomes `x-dark 2.png`.
  PNG needs Electron to draw with (the app's own, or one fetched once on the first run and kept in the user cache); without it the cards are
  written as SVG and the run exits 3, so say so rather than calling it done.
  `--format svg` asks for SVG on purpose.
- `--dry-run` says which pictures would be written, and where, and writes nothing (it still fetches the page).
- `--solid-only` draws only the places with published documentation (facebook, google); the others are "close": a close guess, not checked against the real app.
- `--twitter-image` (the default) fetches `twitter:image` when it differs from `og:image`, because X reads it first; `--no-twitter-image` leaves it.
- `--no-fetch` refuses any network use, so only a local file works.
- `--as each|plain|<place>` picks how the page is fetched (default `each`: as each place's own crawler, up to eight
  requests; see the network section). `--site https://address=folder` reads a not-yet-live site's pictures from a folder
  or a local server. Progress shows by default on a list or a save; `--quiet` silences it. Saved pictures are PNG at
  twice the card size, and a list's folders carry each page's path.

## The network

For a web address it fetches that address (by default once as each place's own
crawler, because some sites show crawlers tags that visitors never get), and then only the one picture and
the one icon the page itself names, from whatever site they are on (which can
be another one). Nothing else is contacted. No cookies, no referrer, no
update check. It will not follow a public page to a private or local address.
One other download: installed from npm, the first PNG export gets Electron, once, from
Electron's release page on GitHub, checked against a pinned SHA-256 (`--no-fetch` stops it).
The result lists everything it fetched in `fetched`; tell the user when you
ran it against a live address, since that is a request to their site.

## Read the result

With `--json`, stdout is JSON lines: one `result` line (or an `error` line),
then a `done` line. The result has `title`, `description`, `image`
(`loaded`, `width`, `height`, `bytes`, `relative`), `favicon`, `fetched`,
`tags` (`found` and `missing`), `cards`, `outputs` and `warnings`; `tool`, `version`, `input`, `fetched`,
`outputs`, `warnings` and `ok` are shared with the other site tools. Each warning has `code` (the same as `id`),
`severity` (`problem`, `warn`, `info`), a `platform` or null, a plain
`message`, and usually a `fix`. A cut-off title or description says where in
`where`.

Exit codes: 0 done (warnings are the answer, not a failure); 1 the page could
not be read or fetched; 2 a usage mistake, or `--no-fetch` with a web address;
3 the look worked but the export is only SVG; 129, 130, 143 stopped by a
signal.

## Report back

Lead with the problems, then the warnings, in the user's terms: "X will crop
the picture to 2:1 and cut half of it", not the warning id. Give each fix. A
missing icon points to Just Icons, and a picture of the whole page to Just
Shots, if the user has them. Give the export folder in full. Nothing is
uploaded by Just Peek; do not post, send or upload anything yourself unless
the user asks.

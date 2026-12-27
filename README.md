# Just Peek

See how a link or a web page will look when it is shared, on the places people share it, and what to fix.
The cards are drawn on your own machine. What goes online is a plain read of the page you name and the
pictures that page itself names. The one other download: installed from npm, the command line gets Electron
once, from Electron's release page on GitHub, the first time it saves PNG pictures.

Built with kit 1.9.0, the PonderDev kit.

## The window

Paste a web address, or drop a page from your computer (an `.html` file, or a site folder that has an
`index.html`), or choose one. Then the window is two panes: the page and your choices on the left (with the Save
button always in view at the foot), the results on the right. Under 900 px wide they stack. `HOW-IT-WORKS.md` is
the short version; `SWITCHES.md` lists every open choice and how to flip it.

- **What to fix**, first, in plain words: no picture, a picture that is the wrong shape or too small or too
  heavy, a title or description that will be cut off (and where), missing tags (`og:title`,
  `og:description`, `og:image`, `og:url`, `twitter:card`, canonical, the description), a picture written as a
  relative address, a picture or icon that does not load. A title or description that is cut off on several
  places is one line, and each card says it again with where.
- **The cards.** iMessage, WhatsApp, Discord, Slack, X, Facebook, LinkedIn and Google's search result, in light
  and dark, side by side or one theme at a time. Each is drawn the way that place draws it (size, crop, which
  tags it reads, where it cuts text) with a plain label and no logos. Under each: what that place does that
  matters for this page.
- **Save the pictures.** One card (Save on hover), or every card shown, as PNG at twice the size, into one new
  folder named "<page> (share cards)": beside a page on your computer, or inside a folder you choose for an
  address. A file already there is never overwritten (the new one becomes `name 2.png`). The done line says what was
  written, with Show me the folder and Start again.
- **Choices.** Light and dark; which of the eight places to draw; only the places with solid documentation (the
  others say "close": a close guess, not checked against the real app); and how it fetches (the page and what it names; ask me first; pages on this computer only;
  and X's own picture). They stand in one plain panel where the window is tall enough, and in three tabs (Show, Places, Fetching) where it
  is not, so none is ever below a scroll or inside a fold, down to the window's smallest height. Fetching also has
  "Fetch as": by default each card is fetched as its own app's crawler (Facebook's, X's, Slack's and so on), because
  some sites show a crawler tags that an ordinary visit never sees; or fetch as Just Peek, or as any one place.
- **Look again** reads the same page again, for when you have just fixed it.
- **What was fetched.** Under the page's name, one line says what it fetched and from where ("Fetched example.com/
  and 2 pictures, 1.2 MB, 11:42"), and lists each request. A page on your computer says "Read from this computer.
  Nothing was fetched."
- Hints: "Whole-page pictures with Just Shots", and "Make them with Just Icons" under a missing or broken icon, no
  Apple touch icon or no manifest.

### The network, exactly

This is the one tool in the family that fetches. It fetches the address you give and the picture and icon that
page names, with a plain GET: no cookies, no referrer, no accounts, no updates. The picture and icon come from
whatever site they are on, which can be another one; nothing else is contacted. A page on a
public host cannot send it to a private address. The window's page cannot make a request itself: it hands the
address to the app's main process, which hands it to the engine (`src/net.cjs`, the only file that fetches
pages and pictures). An address typed into the window is only passed on once it is plainly a web address, so a path
on your computer typed there is refused rather than read; a page on your computer goes in by dropping or
choosing it.

One other file goes online, `src/kit/own-electron.cjs`, and only for the command line installed from npm, which
comes without Electron (the program that draws PNG pictures). The first time it saves PNG pictures it
downloads Electron from `github.com/electron/electron/releases`, once for each Electron version, checks the
file against a SHA-256 pinned in the package and keeps it in your user cache folder. Nothing about you or the
page is sent, and `--no-fetch` stops it. The window app has its own Electron and downloads nothing.

### Keys and the rest

Enter in the address box looks at the page. The window remembers only your choices (theme, places, how it fetches).

## The command line

    justpeek <address, file or list.txt> [-o folder] [--dry-run] [--json] [--platform a,b] [--dark | --light] [--format png|svg]
                [--solid-only] [--twitter-image] [--no-fetch]

    justpeek https://example.com/post
    justpeek ./site/index.html --json
    justpeek https://example.com/post --export ./cards --platform x,facebook --dark

It reads the page's title, description, image and icon, draws the card each place would show (iMessage, WhatsApp,
Discord, Slack, X, Facebook, LinkedIn and Google's search result, each light and dark) and lists what is
missing, cut off or the wrong size. The cards are previews drawn from what each place documents or is widely seen
to do: close, not exact, and never with a platform's logo.

- `-o folder` (or `--export`) saves the cards as pictures, named like `x-dark.png`. It never overwrites (a taken
  name becomes `x-dark 2.png`). Nothing is written without it. `--dry-run` names what would be written (by default in
  a new folder beside the page, "name (share cards)") and writes nothing.
- A `.txt` list (one address or page per line, `#` comments, the format Just Shots reads) runs each in turn, one
  result each, one folder per page inside `-o`. Exit 3 if some failed and some did not.
- `--solid-only` draws only the places with solid documentation; `--twitter-image` (the default) fetches `twitter:image`
  when it differs, and `--no-twitter-image` leaves it (see `SWITCHES.md`). PNG is drawn with Electron: the app's own, or,
  from an npm install, a copy fetched once from Electron's release page on the first run, checked against a pinned
  SHA-256, and kept in your user cache folder (`--quiet` and `--json` say nothing about it; `--no-fetch` never downloads).
  Without any Electron the cards are written as SVG and the exit code is 3. `--format svg` asks for SVG on purpose.
- `--platform a,b` and `--dark` or `--light` narrow what is drawn.
- `--as each|plain|<place>` is how the page is fetched: the default, `each`, asks once as each place's crawler (up to
  eight requests for the page); `plain` asks once as Just Peek; a place's name asks once as that crawler. Tags that
  only arrive in the body of the page are read too, and said to have.
- `--site https://address=folder` (repeatable) is for a site that is not live yet: a picture or icon the page names on
  that address is read from the folder, or from a local server (`--site https://example.com=http://localhost:3000`).
- Saved pictures are PNG at twice the card's size. A list's folders carry the page's path ("host events-axe (share
  cards)"), and a list also gets one warning when several pages name the same picture. Progress shows by default
  on a list or a save (stderr); `--quiet` silences it.
- `--no-fetch` refuses any network use, so only a local file works.
- `--json` gives JSON lines (a `result` per page, then a `done`; the result's `tool`, `version`, `input`, `fetched`,
  `outputs`, `warnings` and `ok` are shared with Just Icons and Just Shots); `--progress` adds progress on stderr; `--quiet` silences
  stderr. `--describe` prints what the command accepts and promises.

When something cannot be read or written (a folder without permission, a full disk, a read only place), the
message is one plain sentence naming the folder or file by name only, with the reason in words.

Exit codes: 0 done (warnings about the page are the answer, not a failure); 1 the page could not be read or
fetched; 2 usage; 3 the export is only SVG; 129, 130, 143 stopped by a signal.

For a web address it fetches that address and then only the one picture and icon the page names, as in the
section above. A local file is read without the network; only the one Electron download above can still happen
when saving PNG pictures. Every JSON shape is in `CONTRACT.md`; open decisions are
in `PLAN.md`.

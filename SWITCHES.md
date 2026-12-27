# Just Peek: the switches

Every open choice is built to the recommended default and sits behind a switch, so the walk can flip it
without new code. The values live in `src/switches.js` (plan, engine, main and the command line read them;
none decides anything of its own). Each side of each switch has a test.

## 1. The network exception (decide this first)

**The question.** Just Peek must fetch the page it is given, which the family's "never touches the network"
rule does not allow. How much may it fetch, and does the person get asked?

**The options** (numbered as in PLAN.md):

| Option | What it fetches | How to flip it |
| --- | --- | --- |
| 1. No network | Nothing. Only pages on this computer. | Window: Fetching, "Pages on this computer only". Flag: `--no-fetch`. |
| 2. The address and what that page names | The address given, and the picture and icon that page names. **The default.** | Window: Fetching, "Fetch the page and the pictures it names". Flag: none (it is what runs). |
| 3. Option 2, asking first | The same; the window asks once per address, before the first request, "This will fetch example.com and the picture and icon it names. Go?" | Window: Fetching, "Ask me first". Flag: none, because the command line never prompts (there the address typed is the consent). |
| 4. Option 2, plus X's own picture | Also `twitter:image`, when it differs from `og:image`, because X reads it first. One more request. **On by default.** | Window: Fetching, "Use X's own picture". Flags: `--twitter-image`, `--no-twitter-image`. Constant: `TWITTER_IMAGE`. |
| 5. A hosted fetcher | Rejected: it tells a third party what is being previewed. Not a switch. | none |

Options 1 to 3 are one three-way setting (`fetchMode`: `named`, `ask`, `never`; constant `FETCH_MODE`). Option 4
is its own tick box, so it can go with any of them. The setting is also enforced in the app's main process, not
only in the page: `never` makes main refuse an address, and `ask` makes main refuse one that has no yes.

**Default and why.** Option 2: the address the person types is the consent, a question about it would only
repeat what they just did, and it is the narrowest form that lets the tool do its job. Option 4 is on because X's documentation
says it reads `twitter:image` before `og:image`, so a card drawn from `og:image` would show the wrong picture. It is one
more request, still only what the page names. With it off, a differing `twitter:image` is said plainly in a
warning (`twitter-image-differs`).

**What does not change, whatever the switch:** plain GET only, no cookies, no referrer, no telemetry, no update
check, nothing contacted but the page's host and whatever site it names its picture and icon on, one file (`src/net.cjs`) that fetches pages and pictures (the only other download is
Electron, once, by `src/kit/own-electron.cjs` for the command line installed from npm), a public page cannot send the tool to a
private address, and a local file never touches the network for the page (the one exception is the first PNG
export from an npm install fetching Electron, which `--no-fetch` stops). `--describe` keeps its `network` object true, which is what
`bin/tool-check` needs: it declares the one file and its scope, and check 3 still fails on any other file.

**The footer promise.** "Nothing is uploaded, and your originals are never touched." stays true: the tool
makes only plain GET requests of what was named, sends nothing about the person, uploads nothing and changes no
file (saving writes only new files, in a new folder).

**Tests.**
- Option 1: `test/window.test.cjs` ("Pages on this computer only": an address goes nowhere and a page on this
  computer still works; main refuses an address in `never`); `test/switches.test.cjs` (`--no-fetch` with
  `--twitter-image` still exits 2); `test/cli.test.cjs` (`--no-fetch`).
- Option 2: `test/engine.test.cjs`, `test/safety.test.cjs`, `test/contract.test.cjs` (exactly the page, the
  picture and the icon; the network is in one file) and the window test (the page, its picture and its icon,
  nothing else).
- Option 3: `test/window.test.cjs` ("Ask me first": the question names the address, nothing is requested before
  yes, "Not now" requests nothing, main refuses an address in `ask` with no yes).
- Option 4: `test/switches.test.cjs` (off: `twitter:image` is never asked for and a warning says so; on: asked
  once, listed in `fetched`, used only by the X card, a picture that does not load is a warning on X) and the
  window test (the requests with the tick box off and on).

## 2. How exact the cards may claim to be

**The question.** Two of the eight places are drawn from published documentation (Facebook, Google). Discord (dark), iMessage (light) and Slack
(the small picture, dark) were also compared with the real app. The rest (WhatsApp, LinkedIn, X's picture shape, and the themes and
layouts of those three that were not seen) are drawn from what is widely seen: of the eight places, the others are drawn from what is widely seen. Should the tool
draw all eight, or only the ones it can stand behind? (`test/share-fixes.test.cjs` keeps the close list and its sentence.)

**The options** (PLAN.md decision 2):

| Option | Behaviour | How to flip it |
| --- | --- | --- |
| (a) All eight, the unsure ones labelled "close". **The default.** | Every place is drawn. A place not checked against the real app carries a "close" label on its heading, in the notes, and in the command line's report and JSON, with one sentence: "This card is a close guess, not checked against the real app." (for X: "The shape of the picture is a close guess, not checked against the real app.") | Window: Places, untick "Only places with solid documentation". Flag: leave out `--solid-only`. Constant: `SOLID_ONLY = false`. |
| (b) Only the places with solid documentation | Facebook and Google. The rest are not drawn, saved or warned about. | Window: Places, tick "Only places with solid documentation". Flag: `--solid-only`. Constant: `SOLID_ONLY = true`. |
| (c) All eight, no caveat | Not offered: a card that looks surer than it is is the worse mistake. | none |
| (d) Measure each place and replace the guesses | A job for before release, not a switch (PLAN.md). | none |

**Which places are solid.** `SOLID_PLACES` in `src/switches.js` is exactly the places `plan.js` marks `sure`; a
test keeps the two together. PLAN.md's first draft of option (b) also named Discord and LinkedIn; their cards
still carry "close" notes in the code, so they are not in the list. To add one, mark it `sure` in `plan.js` and
add it to `SOLID_PLACES`; the test says when the two disagree.

**Default and why.** (a): a missing card is a gap, but a wrong card is worse, and the label says which cards to
trust less while still showing the whole page.

**Tests.** `test/switches.test.cjs` (the solid list is the sure places; every card says `close` exactly when its
place is not sure; `solidOnly` gives two places and the default eight, in the engine and on the command line;
`--solid-only` with only an unsure place is a usage error) and `test/window.test.cjs` (the "close" label on the
six places; the solid tick box gives four cards, `facebook,google`; turning it off brings all sixteen back; a
place turned off drops its cards and the count).

## Smaller constants

- `FOLDER_WORD` (`share cards`): the word in "<name> (share cards)", the folder each save makes. In the window
  it goes through the language's words; on the command line it stays English. Not a choice anyone is likely to
  flip, so it has no setting or flag.

## Not a switch, by decision

- **PNG from the command line.** Built as PLAN.md decision 3(a): the app's own Electron draws; without it SVG is
  written and the run exits 3. Still open for the owner; unchanged this round.

## 3. How the page is fetched (Fetch as)

**The question.** Some sites (Next.js 15 among them) send the share tags in the head only to the crawlers on their
list, and stream them into the body for everyone else. A tool that fetches as itself then sees no tags at all.

**The options.**

| Option | Behaviour | How to flip it |
| --- | --- | --- |
| each (default) | The page is fetched once as each place's own published crawler, so each card shows what that place would be given. Up to eight requests for the page. Pictures are fetched once. | Window: Fetching, "Fetch as", "As each place". Flag: `--as each`. Constant: `FETCH_AS = 'each'`. |
| plain | One request, as Just Peek. Tags that only arrive in the body are still read and said to have. | Window: "As Just Peek". Flag: `--as plain`. |
| one place | One request, as that place's crawler. | Window: "As {place}". Flag: `--as facebook` and so on. |

Whatever the choice: plain GET, no cookies, no referrer, and the same safety limits. The user agents are public
strings the places publish for their crawlers; they are in `plan.CRAWLERS` and are used for nothing but this.

**Tests.** `test/trial.test.cjs` (a local server serving body-only tags to ordinary agents and head tags to crawlers;
the default reads them, `plain` reads the body and says so; a place that differs, a crawler that is refused),
`test/safety.test.cjs` (each place gets its own agent).

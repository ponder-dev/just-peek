# How Just Peek works

**What goes in.** A web address, a page on this computer (an `.html` file, or a site folder with an
`index.html`), or, on the command line, a `.txt` list of them (one per line, `#` comments: the same list
format Just Shots reads, so one list serves both).

**What it does, step by step.**
1. Reads the page. For an address it fetches that one address; for a file it reads the file. Only the head is
   read (up to `<body`), by plain code, with no browser engine: title, description, canonical, the Open
   Graph and Twitter tags, the icons and the manifest link.
2. Fetches the picture and the icon the page names (an address only; a local page's relative picture is read from
   its own folder and below, nothing else). It also fetches `twitter:image` when that
   differs from `og:image` (X reads it first); "Use X's own picture" and `--no-twitter-image` turn that off. Sizes are read from file headers; nothing is decoded.
3. Decides, in `src/plan.js` (pure, shared by the window and the command line): for each of eight places
   (iMessage, WhatsApp, Discord, Slack, X, Facebook, LinkedIn, Google's result) which tags it reads, how it
   crops the picture, and where it cuts the title and description, then the plain warnings: missing tags, a
   picture that is missing, small, heavy, relative, the wrong shape or not loading, text that will be cut (and
   where), and no icon, no Apple touch icon, no manifest.
4. Draws each card as an SVG (`src/cards.js`), light and dark, with a plain label and never a platform's logo.
   The window shows those SVGs; saving turns them into PNG.

**The window.** Two panes. On the left: the page (name, one line of facts, Look again, Another page), one quiet
line saying what was fetched and from where ("Fetched example.com/ and 2 pictures, 1.2 MB, 11:42", or "Read from
this computer. Nothing was fetched."), the choices (light and dark, which places, how it fetches), and at the foot
the Save button, always in view. On the right: what to fix, then the cards, each with a Save of its own on hover.
While a look runs the right pane shows what will be made, dimmed. Under 900 px wide the panes stack.

**What comes out.** Pictures only, on Save: PNG at twice the card's size, named `x-dark.png` and so on, in one
new folder named "<page> (share cards)": beside a page on this computer, or inside a folder you choose for an
address. A name already taken gets " 2"; nothing is overwritten. The done line says what was written, with "Show
me the folder" and "Start again". On the command line, nothing is written without `-o folder` (one folder per page
for a list); `--dry-run` names what would be written and writes nothing.

**What it fetches, and what it never does.** Fetches: the address you give, and the picture and icon that page
names (and `twitter:image`), by plain GET. Never: cookies, a referrer, accounts, telemetry, update
checks, a third party, the manifest, `/favicon.ico` by guess, a page it was not given, a private address from a
public page. Reading a local file makes no request at all. It uploads nothing and changes no file. All requests
for pages and pictures are in one file, `src/net.cjs`. One other file goes online, `src/kit/own-electron.cjs`: the
command line installed from npm has no Electron, so the first time it saves PNG pictures it downloads it from
`github.com/electron/electron/releases`, once for each Electron version, checked against a pinned SHA-256 and
kept in the user cache folder (never with `--no-fetch`; the window app downloads nothing). A test fails if a
third file grows network code.

**How it fits with the other two.** Peek to Icons: a missing or broken icon, no Apple touch icon, or no
manifest gets the warning codes `no-favicon`, `favicon-not-loaded`, `no-apple-touch-icon`, `no-manifest-icons`
and the line "Make them with Just Icons." Icons to Peek: Icons writes `head.html`; point Peek at a page that
uses it. Peek and Shots: the same address input and the same list file; Peek offers "Whole-page pictures
with Just Shots". Hints only point; nothing launches another tool or hands it data.

**The switches.** Three open choices, each with a window setting and, where it makes sense, a flag: how much may
be fetched (`--no-fetch`; "Ask me first"; "Pages on this computer only"), X's own picture (`--no-twitter-image` turns it off),
and only places with solid documentation (`--solid-only`). See `SWITCHES.md`.

**The stage.** `stage/page/justpeek.js` stands in for the engine. States: `#use` (a shop page: long title, small
picture, no icon), `#clean`, `#bare`, `#local`, `#fixed`, `#working`, `#done`, `#failed`, `#dark`, `#ask` (the
question before fetching), `#solid` and `#places` (the Places choice), `#fetching` (the Fetching choice open) and
`#xpicture` (X's own picture, fetched and listed).

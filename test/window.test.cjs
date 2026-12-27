'use strict';
process.env.KIT_NO_EXTERNAL = '1';   // never the person's real browser: the kit's guard records every external open instead

/*
 * BRIDGE, below, is the only per-tool part of this file. Everything else is
 * the shared conformance test and stays identical across the family, so a fix
 * found in one tool is a fix in all of them.
 *
 * Boots the real window offscreen and checks it renders.
 *
 *   env -u ELECTRON_RUN_AS_NODE electron test/window.test.cjs [screenshot.png]
 *
 * This layer exists for what nothing else catches, and every check below is
 * here because something got through without it: a policy that blocked its own
 * stylesheet, a preload that died silently because a sandboxed preload cannot
 * require a local file, a footer that quietly lost its credit, a window
 * background that drifted away from --bg and flashed the wrong color. It also
 * exercises the media scheme, because a protocol handler that will stream any
 * absolute path is a file read primitive dressed up as a convenience, and the
 * only proof it is not one is watching it refuse.
 */

const { app, BrowserWindow, session } = require('electron');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const fs = require('node:fs');

// Its own Electron profile for every run, removed on exit: a test that hangs
// cannot leave its language (localStorage) or anything else set for the next
// tool's test, and two runs at once never share a profile.
const profile = fs.mkdtempSync(path.join(os.tmpdir(), path.basename(path.resolve(__dirname, '..')) + '-window-test-'));
app.setPath('userData', profile);
process.on('exit', () => { try { fs.rmSync(profile, { recursive: true, force: true }); } catch { /* left for the system's temp clean-up */ } });

// The real handlers and the real window options, so this checks the window
// main actually builds rather than one written here to make the test pass.
// Set before main is required, so main registers its handlers but leaves the
// window to this test.
process.env.JUST_TEST_NO_WINDOW = '1';
const { fitCheck } = require('../scripts/kit/window-test.cjs');
const main = require('../src/main.cjs');
if (!require('electron').shell.openExternal.kitGuard) throw new Error('shell.openExternal is not guarded, so a click in this test could open the real browser (KIT_NO_EXTERNAL and the kit guard in scripts/kit/window-test.cjs)');
const { dress } = require('../src/kit/window.cjs');
main.registerHandlers();

const ROOT = path.join(__dirname, '..');
const RENDERER = path.join(ROOT, 'src', 'renderer');
// The screenshot path is the first plain argument after this script. Not
// argv[2]: on a Linux runner a switch such as --no-sandbox goes before the
// script, which would make argv[2] this file and the screenshot land on it.
const self = process.argv.findIndex((a) => a.endsWith('window.test.cjs'));
const shot = process.argv.slice(self + 1).find((a) => !a.startsWith('-'));
const problems = [];
// The family's words. They hold here too: nothing is uploaded (the only requests are plain
// reads of the page named and what it names) and the person's files are never touched.
const PROMISE = 'Nothing is uploaded, and your originals are never touched.';

/* === THE ONE PER-TOOL PART ===============================================
 * Every key the renderer is allowed to expect, and nothing else is promised.
 * The first five are the standard set and are in every tool. Just Peek's own
 * follow.
 *
 * This is checked in both directions on purpose. A key here and not on the
 * bridge is a renderer calling something that does not exist. A key on the
 * bridge and not here is surface nobody decided to expose.
 * ====================================================================== */
const BRIDGE = [
  'openSite', 'openLicences', 'revealFile', 'admitDropped', 'fileUrl',
  'pickPage', 'look', 'lookAgain', 'viewAgain', 'pickSiteFolder', 'siteFolder', 'cancel', 'saveCards', 'savePlace', 'onRasterise', 'rasterised', 'onProgress',
  // The window's language (the kit's, kit/lang.cjs): main follows it, a wrong translation
  // opens the tool's own issue page, and main reloads the window for a switch.
  'language', 'translationMistake', 'reloadWindow',
  // Your turn in a flow (the kit's, kit/turn.cjs): one object of three functions, not a function itself.
  'turn',
];
const BRIDGE_VALUES = ['version'];

app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

/* --- checks that do not need a window ---------------------------------- */

function checkWindowOptions() {
  const opts = main.WINDOW_OPTIONS;
  const web = opts.webPreferences || {};
  // The page background is #12131a, and a window that does not match it
  // flashes the old color on launch and shows it around the content while
  // the window is being resized.
  if (String(opts.backgroundColor).toLowerCase() !== '#12131a') {
    problems.push(`window backgroundColor is ${opts.backgroundColor}, should be #12131a`);
  }
  if (web.contextIsolation !== true) problems.push('contextIsolation must be on');
  if (web.nodeIntegration) problems.push('nodeIntegration must be off');
  // The reason the media scheme exists at all. Turning this off to let a
  // local page read local files is not a shortcut, it is removing the wall.
  if (web.webSecurity === false) problems.push('webSecurity is disabled, which the media scheme exists to avoid');
  if (!web.preload) problems.push('no preload, so the page would have no bridge at all');
}

// The two halves of the same color, in two files, which is exactly how they
// came apart last time. Compared rather than assumed.
function checkBackgroundMatchesPalette() {
  // The palette is the kit's (kit/kit.css), not the tool's own stylesheet.
  const file = path.join(RENDERER, 'kit', 'kit.css');
  if (!fs.existsSync(file)) return problems.push('src/renderer/kit/kit.css is missing');
  const declared = (/--bg:\s*(#[0-9a-f]{3,8})/i.exec(fs.readFileSync(file, 'utf8')) || [])[1];
  if (!declared) return problems.push('kit.css does not declare --bg, so the house palette is not there');
  if (declared.toLowerCase() !== String(main.WINDOW_OPTIONS.backgroundColor).toLowerCase()) {
    problems.push(`--bg is ${declared} but the window opens ${main.WINDOW_OPTIONS.backgroundColor}, `
      + 'so the wrong color is painted before the page renders');
  }
}

function checkPolicy() {
  const file = path.join(RENDERER, 'index.html');
  if (!fs.existsSync(file)) return problems.push('src/renderer/index.html is missing');
  const html = fs.readFileSync(file, 'utf8');

  const meta = /<meta[^>]+http-equiv=["']Content-Security-Policy["'][^>]*>/i.exec(html);
  if (!meta) return problems.push('index.html has no Content-Security-Policy');
  // Matched on the quote it opened with, because a policy is full of the
  // other kind: "default-src 'none'" would otherwise be read as "default-src".
  const policy = (/content=(["'])([\s\S]*?)\1/i.exec(meta[0]) || [])[2] || '';

  if (/script-src[^;]*unsafe-(inline|eval)/i.test(policy)) {
    problems.push('the policy allows inline or eval scripts, which defeats it');
  }
  // No unsafe-inline for styles either. Every visual state has to be a class
  // or a custom property, which is what keeps style attributes out.
  if (/style-src[^;]*unsafe-inline/i.test(policy)) {
    problems.push("the policy allows unsafe-inline styles, so a style attribute would work and the rule would rot");
  }
  // If the page shows local files through the scheme, the policy has to say
  // so or they silently never load.
  const media = /media-src([^;]*)/i.exec(policy) || /default-src([^;]*)/i.exec(policy);
  if (!media || !media[1].includes(`${main.MEDIA_SCHEME}:`)) {
    problems.push(`the policy does not allow ${main.MEDIA_SCHEME}:, so local files will not play. `
      + `Add "media-src 'self' ${main.MEDIA_SCHEME}:;" to the meta in index.html`);
  }

  if (!fs.existsSync(path.join(RENDERER, 'licenses.html'))) {
    problems.push('licenses.html is missing, so the licences window would open on nothing');
  }
}

/* --- the media scheme --------------------------------------------------- */

async function checkMediaScheme() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'window-test-'));
  const picked = path.join(dir, 'picked.mp4');
  fs.writeFileSync(picked, Buffer.from('0123456789'));
  const stranger = path.join(dir, 'not-picked.mp4');
  fs.writeFileSync(stranger, Buffer.from('secret'));

  try {
    // Only what was chosen is servable, and this is the one place that grants
    // it. Nothing else in the app may add to that set.
    main.allowMedia([picked]);

    const served = await session.defaultSession.fetch(main.mediaUrl(picked));
    if (served.status !== 200) problems.push(`a picked file was not served, got ${served.status}`);
    else if ((await served.text()) !== '0123456789') problems.push('the picked file came back wrong');

    const ranged = await session.defaultSession.fetch(main.mediaUrl(picked), {
      headers: { Range: 'bytes=2-5' },
    });
    if (ranged.status !== 206) problems.push(`byte ranges are not answered, got ${ranged.status}, so scrubbing would crawl`);
    else if ((await ranged.text()) !== '2345') problems.push('a byte range came back with the wrong bytes');

    // The refusals matter more than the successes. A path that was never
    // chosen, a file outside the working directory entirely, and the same
    // forbidden file reached through a traversal that normalises back to it.
    const forbidden = [
      stranger,
      '/etc/hosts',
      path.join(dir, '..', path.basename(dir), 'not-picked.mp4'),
    ];
    for (const file of forbidden) {
      const refused = await session.defaultSession.fetch(main.mediaUrl(file));
      if (refused.status !== 403 && refused.status !== 404) {
        problems.push(`the media scheme served ${file} with ${refused.status}, which makes it a file read primitive`);
      }
    }
  } catch (err) {
    problems.push('media scheme: ' + err.message);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* --- the interface, driven the way a person drives it ------------------- */

/*
 * The whole job against the real engine and pages made here: a page on this
 * computer dropped on the window, the cards and what to fix, light and dark,
 * one picture saved and then saved again (nothing overwritten), the page
 * changed and looked at again, an address on a local server (and the proof it
 * asked for the page, its picture and its icon and nothing else), a page that
 * is not there, a look that is stopped, and the refusals in main. The file
 * pickers cannot be driven offscreen, so dialog.showOpenDialog answers with a
 * folder this test made. No test here touches the internet.
 */
const { dialog } = require('electron');
const http = require('node:http');
const zlib = require('node:zlib');

// A real PNG of the size asked for, one flat colour (so it is a few hundred bytes).
function png(w, h, rgb = [40, 120, 200]) {
  const row = Buffer.alloc(w * 3 + 1);
  for (let x = 0; x < w; x++) { row[1 + x * 3] = rgb[0]; row[2 + x * 3] = rgb[1]; row[3 + x * 3] = rgb[2]; }
  const raw = Buffer.concat(Array.from({ length: h }, () => row));
  const table = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const sum = Buffer.alloc(4); sum.writeUInt32BE(crc(body));
    return Buffer.concat([len, body, sum]);
  };
  const head = Buffer.alloc(13); head.writeUInt32BE(w, 0); head.writeUInt32BE(h, 4); head[8] = 8; head[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

const PNG_SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
const LONG_TITLE = 'The spring collection arrives early this year with a long, long name that no card can hold on one line';

const pageHtml = (title, image, extra = '') => `<!doctype html><html lang="en"><head><meta charset="utf-8">
<title>${title}</title>
<meta name="description" content="A short and friendly description of the page.">
<link rel="canonical" href="https://example.com/spring">
<link rel="icon" href="/icon.png">
<meta property="og:title" content="${title}">
<meta property="og:description" content="A short and friendly description of the page.">
<meta property="og:image" content="${image}">
<meta property="og:url" content="https://example.com/spring">
<meta name="twitter:card" content="summary_large_image">
${extra}</head><body><h1>${title}</h1></body></html>`;

async function checkTheWindow(win) {
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-window-')));
  const cdp = win.webContents.debugger;
  cdp.attach('1.3');

  // A page on this computer, with its picture beside it; a bare one with
  // almost nothing; and something that is not a page.
  const site = path.join(base, 'site');
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, 'og.png'), png(1200, 630));
  fs.writeFileSync(path.join(site, 'index.html'), pageHtml(LONG_TITLE, 'og.png'));
  const bare = path.join(base, 'bare.html');
  fs.writeFileSync(bare, '<!doctype html><title>Bare</title><p>nothing else</p>');
  const notes = path.join(base, 'notes.txt');
  fs.writeFileSync(notes, 'not a page');

  // A tiny local server standing in for the internet: records every request.
  const asked = [];
  const server = http.createServer((req, res) => {
    asked.push(req.url);
    if (req.url.split('?')[0] === '/page') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pageHtml('From a server', `http://127.0.0.1:${server.address().port}/pic.png`));
    } else if (req.url === '/pic.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png(1200, 630, [200, 80, 60]));
    } else if (req.url === '/icon.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png(32, 32, [20, 20, 20]));
    } else if (req.url === '/xpage') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pageHtml('X has its own picture', `http://127.0.0.1:${server.address().port}/pic.png`, `<meta name="twitter:image" content="http://127.0.0.1:${server.address().port}/x.png">\n`));
    } else if (req.url === '/x.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(png(1200, 600, [60, 160, 90]));
    } else if (req.url === '/alt') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pageHtml('Has a description', `http://127.0.0.1:${server.address().port}/pic.png`, '<meta property="og:image:alt" content="A red square on a plain page">\n'));
    } else if (req.url === '/notlive') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      res.end(pageHtml('Not live yet', 'https://beans.example/og.png'));
    } else if (req.url === '/slow') {
      // Never answers: the look has to be stoppable.
    } else {
      res.writeHead(404); res.end('no');
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  const origin = `http://127.0.0.1:${port}`;

  const out = path.join(base, 'saved');
  fs.mkdirSync(out);
  // A page on this computer saves into a new folder beside it, named after the page.
  const beside = path.join(site, 'site (share cards)');
  const answerPicker = (folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); };

  const drop = async (paths) => {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: paths, dragOperationsMask: 1 } });
    }
  };
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = (test, tries = 300) => js(`(async () => { for (let i = 0; i < ${tries}; i++) { if (${test}) return true; await new Promise((r) => setTimeout(r, 100)); } return false; })()`);
  const seen = 'const seen = (n) => !!n && !n.hidden && getComputedStyle(n).display !== "none" && n.getClientRects().length > 0 && n.checkVisibility();';
  const q = (sel) => `document.querySelector(${JSON.stringify(sel)})`;
  const click = (sel) => js(`${q(sel)}.click()`);
  const screenIs = (name) => until(`document.getElementById('app').dataset.screen === ${JSON.stringify(name)}`);
  const snap = async (name) => {
    if (!process.env.JUSTPEEK_SHOTS) return;
    fs.mkdirSync(process.env.JUSTPEEK_SHOTS, { recursive: true });
    await new Promise((r) => setTimeout(r, 300));
    fs.writeFileSync(path.join(process.env.JUSTPEEK_SHOTS, name + '.png'), (await win.webContents.capturePage()).toPNG());
  };
  const files = (dir) => (fs.existsSync(dir) ? fs.readdirSync(dir).sort() : []);
  const ask = (request) => js(`window.justpeek.look(${JSON.stringify(request)}).then((r) => JSON.stringify(r), (e) => 'threw: ' + e.message)`);
  const cardCount = () => js('document.querySelectorAll(".pv-card").length');
  const waitFor = async (fn, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 100)); } return false; };
  // The run part keeps its last words when it is reset, so "done" must be the state, not just the text.
  const doneTitle = `(document.getElementById('run').dataset.state === 'done' ? document.querySelector('#run .k-run-done-title').textContent : '')`;

  try {
    // Before anything is in: the start screen and nothing else.
    const pkgVersion = require('../package.json').version;
    const versionLabel = /-/.test(pkgVersion) ? `${pkgVersion.split('-')[0]} (pre-release)` : pkgVersion;
    const first = await js(`(() => { ${seen} return {
      name: ${q('#start h1')}.firstChild.textContent,
      version: ${q('#start .k-version')}.textContent,
      say: ${q('#start .k-zone-say')}.textContent,
      choose: ${q('#choose-page')}.textContent,
      address: seen(${q('#address')}),
      go: ${q('#address-go')}.textContent,
      work: seen(document.getElementById('work')),
    }; })()`);
    if (first.name !== 'Just Peek' || first.version !== versionLabel) problems.push(`the start screen's name and version are wrong: ${first.name} / ${first.version}`);
    if (!first.address || first.work) problems.push('before anything is in, only the start screen should show: ' + JSON.stringify(first));
    if (first.choose !== 'Choose a page' || first.go !== 'Show me') problems.push('the start words are wrong: ' + JSON.stringify(first));
    await snap('01-start');
    // The start screen fits at the smallest height too (nothing to scroll to).
    problems.push(...await fitCheck(win, [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]]));

    // Nothing typed: it says so and does not go anywhere.
    await click('#address-go');
    const empty = await js(`${q('#start .k-error')}.textContent`);
    if (!/address/i.test(empty) || (await js('document.getElementById("app").dataset.screen')) !== 'start') problems.push('an empty address should be said plainly and stay on the start: ' + empty);

    // A page that is not a page.
    await drop([notes]);
    // (The start screen still holds the empty-address sentence from above until the drop is taken up.)
    await until(`(document.getElementById('app').dataset.screen === 'start' && document.querySelector('#start .k-error').textContent !== '' && document.querySelector('#start .k-error').textContent !== ${JSON.stringify(empty)}) || (document.getElementById('app').dataset.screen !== 'start' && document.getElementById('run').dataset.state === 'failed' && document.querySelector('#run .k-error').textContent !== '')`, 100);
    const notPage = await js(`document.getElementById('app').dataset.screen + '|' + (${q('#start .k-error')}.textContent || document.querySelector('#run .k-error').textContent)`);
    if (!/^(start|looking)\|.{10,}/.test(notPage)) problems.push('a text file dropped on the window should be refused in words: ' + notPage);
    if (/^looking/.test(notPage)) { await click('#another'); await screenIs('start'); }

    // A folder with no index.html is said so; a site folder is looked at through its index.html.
    const empty_ = path.join(base, 'empty-folder');
    fs.mkdirSync(empty_);
    await drop([empty_]);
    await until(`document.getElementById('run').dataset.state === 'failed'`, 100);
    const noIndex = await js(`document.querySelector('#run .k-error').textContent`);
    if (!/index\.html/.test(noIndex)) problems.push('a folder with no index.html should say so: ' + noIndex);
    await click('#another');
    await screenIs('start');
    await drop([site]);
    await screenIs('result');
    const viaFolder = await js(`document.querySelector('#page-file .k-file-name').textContent`);
    if (viaFolder !== LONG_TITLE) problems.push('a site folder should be looked at through its index.html: ' + viaFolder);
    await click('#another');
    await screenIs('start');

    // A page on this computer, dropped on the window.
    await drop([path.join(site, 'index.html')]);
    await screenIs('result');
    const result = await js(`(() => { ${seen} return {
      name: ${q('#page-file .k-file-name')}.textContent,
      facts: ${q('#page-file .k-file-facts')}.textContent,
      fetched: ${q('#fetched')}.textContent,
      cards: document.querySelectorAll('.pv-card').length,
      platforms: [...document.querySelectorAll('.pv-platform h3')].map((n) => n.textContent),
      loaded: [...document.querySelectorAll('.pv-card-img')].filter((i) => i.complete && i.naturalWidth > 0).length,
      warnings: [...document.querySelectorAll('#warnings li')].map((n) => n.textContent.replace(/\\s+/g, ' ').trim()),
      save: ${q('#save-all')}.textContent,
      shots: ${q('#hint-shots')}.textContent,
      start: seen(document.getElementById('start')),
    }; })()`);
    if (result.name !== LONG_TITLE) problems.push('the page name should be its title: ' + result.name);
    if (!/^Read from this computer/.test(result.fetched)) problems.push('a page on this computer should say nothing was fetched: ' + result.fetched);
    if (result.cards !== 16 || result.platforms.length !== 8) problems.push(`eight places in light and dark make 16 cards: ${result.cards} / ${result.platforms}`);
    if (result.loaded !== result.cards) problems.push(`every card should draw, ${result.loaded} of ${result.cards} did`);
    if (result.start) problems.push('the start should give way to the result');
    // One scale for every card: a card is drawn at its own size or smaller, never blown up to fill the column (a narrow Discord card without a picture was).
    const blown = await js(`[...document.querySelectorAll('.pv-card-img')].filter((i) => i.getBoundingClientRect().width > i.naturalWidth + 1).map((i) => i.closest('.pv-card').dataset.key)`);
    if (blown.length) problems.push('cards should never be drawn bigger than they are: ' + blown.join());
    if (!result.warnings.some((w) => /cut off/i.test(w)) && !(await js('/cut off/i.test(document.getElementById("cards").textContent)'))) problems.push('a title far too long should be said to be cut off, somewhere: ' + JSON.stringify(result.warnings));
    // The merged cut-off line gives each place's number, and keeps what matters under the smallest of them.
    const cutLine = result.warnings.find((w) => /^The title will be cut off on/.test(w));
    const theNumbers = cutLine ? [...cutLine.matchAll(/after (\d+) characters?/g)].map((m) => Number(m[1])) : [];
    const keep = cutLine && /first (\d+) characters?\.$/.exec(cutLine);
    if (!cutLine || theNumbers.length < 2 || !keep || Number(keep[1]) !== Math.min(...theNumbers)) problems.push('the merged cut-off line should give each place\'s number and the smallest to keep under: ' + cutLine);
    if (result.save !== 'Save 16 pictures') problems.push('the save button should count what it will save: ' + result.save);
    if (!/Just Shots/.test(result.shots)) problems.push('the hint to Just Shots is missing: ' + result.shots);
    await snap('02-result-both');

    // The layout: input and choices on the left (360), results on the right, the main button in view.
    const geo = () => js(`(() => { const r = (id) => document.getElementById(id).getBoundingClientRect(); const l = r('left'), rt = r('right'), b = r('save-all'); return { vw: innerWidth, vh: innerHeight, leftW: Math.round(l.width), leftRight: Math.round(l.right), rightLeft: Math.round(rt.left), rightTop: Math.round(rt.top), leftBodyBottom: Math.round(document.querySelector('.pv-left-body').getBoundingClientRect().bottom), saveBottom: Math.round(b.bottom), saveTop: Math.round(b.top), pageScroll: document.getElementById('app').scrollHeight - document.getElementById('app').clientHeight }; })()`);
    const wide = await geo();
    if (wide.leftW !== 360 || wide.rightLeft < wide.leftRight || Math.abs(wide.rightTop - (await js(`document.getElementById('left').getBoundingClientRect().top`))) > 2) problems.push('at full width the left column is 360 wide with the results beside it: ' + JSON.stringify(wide));
    if (wide.saveBottom > wide.vh) problems.push('the main button must stay on the screen: ' + JSON.stringify(wide));
    if (wide.pageScroll > 2) problems.push('the workspace scrolls in its panes, not as a page: ' + wide.pageScroll);
    win.setContentSize(860, 800);
    await new Promise((r) => setTimeout(r, 500));
    await snap('02b-stacked-860');
    const narrow = await geo();
    if (!(narrow.rightTop >= narrow.leftBodyBottom - 2) || narrow.saveBottom > narrow.vh) problems.push('under 900 wide the results stack under the choices and the main button stays in view: ' + JSON.stringify(narrow));
    win.setContentSize(1280, 800);
    await new Promise((r) => setTimeout(r, 500));
    await snap('02c-1280x800');
    // Settings never scroll out of sight: with a page in, at the opening size and the smallest height,
    // every tab fits and the main button is in view. Pictures of every tab at both sizes, when asked.
    const WIN = main.WINDOW_OPTIONS;
    problems.push(...await fitCheck(win, [[WIN.width, WIN.height], [WIN.width, WIN.minHeight]]));
    // The page and the share cards come first: the Show switch is in view, the rest of the choices are
    // behind one disclosure that is shut, the check notes are one line that is shut, and the first card
    // is in view without scrolling, at the opening size and at the smallest.
    {
      for (const h of [WIN.height, WIN.minHeight]) {
        win.setContentSize(WIN.width, h);
        await new Promise((r) => setTimeout(r, 600));
        const at = await js(`(() => { ${seen} const card = document.querySelector('.pv-card'), box = document.getElementById('right').getBoundingClientRect(), c = card && card.getBoundingClientRect(); return {
          theme: seen(document.getElementById('theme')), choicesShut: !document.getElementById('choices').open, placesSeen: seen(document.getElementById('panel-places')),
          notesShut: !document.getElementById('notes').open, notesSum: document.getElementById('notes-sum').textContent.trim(),
          cardInView: !!c && c.top >= box.top - 1 && c.top < box.bottom - 40, body: document.querySelector('.pv-left-body').scrollHeight - document.querySelector('.pv-left-body').clientHeight, save: document.getElementById('save-all').className }; })()`);
        if (!at.theme || !at.choicesShut || at.placesSeen) problems.push(`${h}: the Show switch should be in view and the other choices shut: ${JSON.stringify(at)}`);
        if (at.notesShut === false || !/\d+ things? to look at/.test(at.notesSum)) problems.push(`${h}: the check notes should be one shut line with a count: ${JSON.stringify(at)}`);
        if (!at.cardInView) problems.push(`${h}: the first card should be in view without scrolling: ${JSON.stringify(at)}`);
        if (/btn-primary/.test(at.save) || at.body > 2) problems.push(`${h}: saving should be the quiet button and the left column should not scroll: ${JSON.stringify(at)}`);
        // Opened by keyboard-reachable disclosures: every choice shows, and the summary says which way it is open.
        await js(`document.getElementById('choices').open = true`);
        await new Promise((r) => setTimeout(r, 150));
        const opened = await js(`(() => { ${seen} return ['panel-places', 'panel-fetching', 'solid', 'fetch-mode', 'x-picture'].filter((id) => !seen(document.getElementById(id))); })()`);
        if (opened.length) problems.push(`${h}: opened, the choices should all show: ${opened.join()}`);
        if (process.env.JUSTPEEK_SHOTS) await snap(`fit-choices-${WIN.width}x${h}`);
        await js(`document.getElementById('choices').open = false`);
      }
      win.setContentSize(WIN.width, WIN.height);
    }
    // A look with no notes leaves the notes open (there is nothing to fold); the next look with notes
    // must start with the fold shut, and one the person opens stays open only for that look.
    {
      const fold = await js(`(() => {
        const notes = document.getElementById('notes'), real = shown;
        showResult({ ...real, warnings: [] });
        const clean = notes.open;
        showResult(real);
        const after = notes.open;
        notes.open = true;
        drawAll();
        const keptOnRedraw = notes.open;
        showResult(real);
        return { clean, after, keptOnRedraw, next: notes.open };
      })()`);
      if (fold.after !== false || fold.keptOnRedraw !== true || fold.next !== false) problems.push('after a look with no notes, the next look with notes should start with the fold shut (and a redraw of the same look should leave it as the person set it): ' + JSON.stringify(fold));
    }
    if (process.env.JUSTPEEK_SHOTS) {
      win.setContentSize(1600, 1000);
      await new Promise((r) => setTimeout(r, 500));
      await snap('02d-1600x1000');
    }
    win.setContentSize(1100, 800);
    await new Promise((r) => setTimeout(r, 400));

    // Light only, dark only, both again.
    await js(`${q('#theme [data-value="dark"]')}.click()`);
    const dark = await js(`({ n: document.querySelectorAll('.pv-card').length, save: ${q('#save-all')}.textContent })`);
    if (dark.n !== 8 || dark.save !== 'Save 8 pictures') problems.push('the dark choice should show 8 cards: ' + JSON.stringify(dark));
    await snap('03-result-dark');
    await js(`${q('#theme [data-value="both"]')}.click()`);

    // The note under the main button says where the pictures will go, before it is pressed.
    await until(`/in a new folder/.test(${q('#save-note')}.textContent)`, 30);
    const note = await js(`${q('#save-note')}.textContent`);
    if (!/16 pictures in a new folder, "site \(share cards\)", beside the page/.test(note)) problems.push('the save note should name the folder and where it goes: ' + note);

    // Saving one picture, then the same again: nothing is overwritten. The folder is made beside the page.
    await js(`${q('.pv-platform[data-platform="slack"] .pv-card .pv-save-one')}.click()`);
    await until(`/^Saved/.test(${doneTitle})`, 100);
    const one = files(beside);
    if (one.length !== 1 || !/\.png$/.test(one[0])) problems.push('saving one card should write one PNG into a new folder beside the page: ' + one);
    else {
      const bytes = fs.readFileSync(path.join(beside, one[0]));
      if (!bytes.subarray(0, 8).equals(PNG_SIGNATURE) || bytes.length < 500) problems.push('the saved file is not a real picture: ' + bytes.length);
      await js(`${q('.pv-platform[data-platform="slack"] .pv-card .pv-save-one')}.click()`);
      if (!await waitFor(() => files(beside).length === 2)) problems.push('saving again must add another file: ' + files(beside));
      if (!fs.readFileSync(path.join(beside, one[0])).equals(bytes)) problems.push('saving again must keep the first file as it was');
    }
    await snap('04-saved-one');

    // Saving all of them, into the same folder.
    await until(`${q('#save-all')}.disabled === false`, 50);
    await click('#save-all');
    await until(`/Saved 16 pictures/.test(${doneTitle})`, 300);
    const all = files(beside);
    if (all.length !== 18 || !all.every((f) => fs.readFileSync(path.join(beside, f)).subarray(0, 8).equals(PNG_SIGNATURE))) problems.push('save all should add 16 pictures, every one a PNG, in the same folder: ' + all.length);
    if (process.env.JUSTPEEK_SHOTS) fs.copyFileSync(path.join(beside, all.find((f) => /^x-dark/.test(f)) || all[0]), path.join(process.env.JUSTPEEK_SHOTS, 'saved-picture-x-dark.png'));
    const doneLine = await js(`(() => { ${seen} return { show: seen(${q('#saved-show')}), showText: ${q('#saved-show')}.textContent, where: ${q('#run .k-run-done-where')}.textContent, again: ${q('#run .k-run-done-actions .linky')}.textContent }; })()`);
    if (!doneLine.show || doneLine.showText !== 'Show me the folder') problems.push('after saving, "Show me the folder" should be offered: ' + JSON.stringify(doneLine));
    if (!/site \(share cards\)/.test(doneLine.where) || doneLine.again !== 'Start again') problems.push('the done line should say where and offer Start again: ' + JSON.stringify(doneLine));
    await snap('04b-saved-all');
    // Saving again into the same folder: the pictures get a number added, and the line says so.
    await click('#save-all');
    await until(`/Saved 16 pictures/.test(${doneTitle})`, 300);
    const twice = await js(`document.querySelector('#run .k-run-done-detail').textContent`);
    if (!/^16 were already there, so these have a number added/.test(twice)) problems.push('a second save should say how many pictures got a number added: ' + twice);
    await click('.pv-save-one');
    await until(`/^Saved \S+ \d+\.png$/.test(${doneTitle})`, 300);
    const oneSaved = await js(`({ title: ${doneTitle}, detail: document.querySelector('#run .k-run-done-detail').textContent })`);
    if (!/^1 was already there, so this one has a number added/.test(oneSaved.detail)) problems.push('saving one card again should say it was renamed, naming the file: ' + JSON.stringify(oneSaved));
    // The run's card has no tab: it stands under the main button, in the foot, wholly in view, at both sizes.
    for (const h of [main.WINDOW_OPTIONS.height, main.WINDOW_OPTIONS.minHeight]) {
      win.setContentSize(main.WINDOW_OPTIONS.width, h);
      await new Promise((r) => setTimeout(r, 700));
      const at = await js(`(() => { const go = document.getElementById('save-all').getBoundingClientRect(), card = document.getElementById('run').getBoundingClientRect(); return { goShown: go.height > 0, under: card.top >= go.bottom - 1, inView: card.top >= 0 && card.bottom <= innerHeight + 1, card: [Math.round(card.top), Math.round(card.bottom)], tall: innerHeight }; })()`);
      if (!at.goShown) problems.push(`after saving, ${h}: the main button should show`);
      if (!at.under || !at.inView) problems.push(`after saving, ${h}: the card should be under the main button and wholly in view: ${JSON.stringify(at)}`);
      if (process.env.JUSTPEEK_SHOTS) await snap(`done-${main.WINDOW_OPTIONS.width}x${h}`);
    }
    // The kit's fit check measures with the run card taken out. With the card in place under the button
    // (a save has just finished), the choices, opened, may run past the column at 1280 by 800 and at the
    // smallest height: the column then scrolls, so every choice stays reachable in it.
    await js(`document.getElementById('choices').open = true`);
    for (const h of [800, main.WINDOW_OPTIONS.minHeight]) {
      win.setContentSize(1280, h);
      await new Promise((r) => setTimeout(r, 700));
      const held = await js(`(() => { const body = document.querySelector('.pv-left-body'), box = body.getBoundingClientRect(), card = document.getElementById('run');
        const out = [...body.querySelectorAll('select, input, button, summary')].filter((c) => { const r = c.getBoundingClientRect(); return r.width > 0 && r.height > 0 && (r.top < box.top - 1 || r.bottom > box.bottom + 1); }).map((c) => c.id || c.className);
        return { state: card.dataset.state || (card.firstElementChild && card.firstElementChild.dataset.state) || null, cardShown: card.getBoundingClientRect().height > 0, over: body.scrollHeight - body.clientHeight, scrolls: /(auto|scroll)/.test(getComputedStyle(body).overflowY), out }; })()`);
      if (!held.cardShown) problems.push(`with the run card in place, 1280x${h}: the card should be showing`);
      if (held.over > 2 && !held.scrolls) problems.push(`with the run card in place, 1280x${h}: the choices run past the column and it does not scroll: ${JSON.stringify(held)}`);
    }
    await js(`document.getElementById('choices').open = false`);
    win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height);
    await new Promise((r) => setTimeout(r, 500));
    // The run part shares the column: after a save finishes the settings still fit, and so does the button.
    problems.push(...await fitCheck(win, [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height], [main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]]));

    // The choices: places, solid documentation, light and dark.
    await js(`(() => { const b = ${q('[data-place="slack"]')}; b.click(); })()`);
    const noSlack = await js(`({ n: document.querySelectorAll('.pv-card').length, save: ${q('#save-all')}.textContent, slack: !!document.querySelector('.pv-platform[data-platform="slack"]') })`);
    if (noSlack.n !== 14 || noSlack.slack || noSlack.save !== 'Save 14 pictures') problems.push('turning a place off should drop its cards and the count: ' + JSON.stringify(noSlack));
    await js(`${q('[data-place="slack"]')}.click()`);
    await js(`${q('#solid')}.click()`);
    const solid = await js(`({ n: document.querySelectorAll('.pv-card').length, places: [...document.querySelectorAll('.pv-platform')].map((s) => s.dataset.platform).join(',') })`);
    if (solid.n !== 4 || solid.places !== 'facebook,google') problems.push('only places with solid documentation: ' + JSON.stringify(solid));
    await snap('04c-solid');
    await js(`${q('#solid')}.click()`);
    if ((await cardCount()) !== 16) problems.push('turning solid off should bring every card back');
    const close = await js(`[...document.querySelectorAll('.pv-platform')].filter((s) => s.querySelector('h3 .pill')).map((s) => s.dataset.platform).join(',')`);
    if (close !== 'imessage,whatsapp,discord,slack,x,linkedin') problems.push('the places not checked against the real app should say "close": ' + close);
    const pillText = await js(`[...document.querySelectorAll('.pv-platform h3 .pill')].map((p) => p.textContent + '|' + p.title).join(';')`);
    if (!/^close\|/.test(pillText) || (pillText.match(/close guess, not checked against the real app/g) || []).length !== 6) problems.push('each close label should carry the plain sentence: ' + pillText);

    // The page changes, and Look again reads it again.
    fs.writeFileSync(path.join(site, 'index.html'), pageHtml('Short and sweet', 'og.png'));
    await click('#look-again');
    await until(`${q('#page-file .k-file-name')}.textContent === 'Short and sweet'`, 100);
    const again = await js(`({ name: ${q('#page-file .k-file-name')}.textContent, warnings: [...document.querySelectorAll('#warnings li')].map((n) => n.textContent) })`);
    if (again.name !== 'Short and sweet') problems.push('Look again should read the changed page: ' + again.name);
    if (again.warnings.some((w) => /cut off/i.test(w))) problems.push('a short title should no longer be cut off: ' + again.warnings.join(' | '));
    await snap('05-fixed');

    // A page with almost nothing in it: plain warnings, said before the cards.
    await click('#another');
    await screenIs('start');
    await drop([bare]);
    await screenIs('result');
    const bareResult = await js(`({ n: document.querySelectorAll('#warnings li').length, bad: document.querySelectorAll('#warnings li.bad').length, text: document.getElementById('warnings').textContent, cards: document.querySelectorAll('.pv-card').length })`);
    if (bareResult.n < 3 || !/image/i.test(bareResult.text)) problems.push('a bare page should be told it has no picture and which tags are missing: ' + bareResult.text);
    if (bareResult.cards !== 16) problems.push('a bare page still shows every card: ' + bareResult.cards);
    await snap('06-bare');

    // The steps said while a look runs: "Fetching" only when something is asked for.
    await js(`(() => { window.said = []; const run = document.getElementById('run'); new MutationObserver(() => window.said.push(run.textContent)).observe(run, { subtree: true, childList: true, characterData: true }); })()`);
    const fetching = () => js(`[...new Set(window.said.join('|').match(/Fetching the (picture|icon)/g) || [])].join(', ')`);
    for (const [name, image] of [['step-beside.html', 'site/og.png'], ['step-online.html', `${origin}/pic.png`], ['step-none.html', ''], ['step-missing.html', 'gone.png']]) {
      const file = path.join(base, name);
      fs.writeFileSync(file, `<!doctype html><title>${name}</title>${image ? `<link rel="icon" href="${image}"><meta property="og:image" content="${image}">` : ''}`);
      await click('#another');
      await screenIs('start');
      asked.length = 0;
      await js('window.said.length = 0');
      await drop([file]);
      await screenIs('result');
      const said = await fetching();
      if (said || asked.length) problems.push(`${name}: nothing is fetched, so no step may say it is: ${said} / ${asked}`);
    }

    // Several files dropped at once: the first is looked at, and the others are named as left alone.
    const extras = ['second.html', 'a-much-longer-name-for-the-spring-collection-page.html', 'third.html', 'fourth.html'].map((n) => path.join(base, n));
    for (const f of extras) fs.writeFileSync(f, '<!doctype html><title>x</title>');
    const droppedNote = () => js(`(() => { const n = document.getElementById('dropped-note'); if (!n || !n.getClientRects().length) return ''; const r = n.getBoundingClientRect(); return (r.top >= 0 && r.bottom <= innerHeight && r.right <= innerWidth && n.scrollWidth <= n.clientWidth ? '' : 'OUT OF VIEW ') + n.textContent; })()`);
    for (const [paths, want] of [
      [[bare, extras[0]], 'Opened bare.html, the first of 2 dropped. Just Peek looks at one page at a time. 1 other was left alone: second.html.'],
      [[bare, ...extras], 'Opened bare.html, the first of 5 dropped. Just Peek looks at one page at a time. 4 others were left alone: second.html, a-much-longer-name-for-the-spring-collection-page.html, third.html and more.'],
      [[notes, bare], '1 other was left alone: bare.html.'],
      [[bare], ''],
    ]) {
      await click('#another');
      await screenIs('start');
      await drop(paths);
      await until(`document.getElementById('app').dataset.screen === 'result' || document.getElementById('run').dataset.state === 'failed'`, 100);
      win.setContentSize(main.WINDOW_OPTIONS.minWidth, main.WINDOW_OPTIONS.minHeight);
      await new Promise((r) => setTimeout(r, 400));
      const got = await droppedNote();
      if (got !== want) problems.push(`${paths.length} files dropped, at the smallest window: ${JSON.stringify(got)}`);
      win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.height);
      await new Promise((r) => setTimeout(r, 300));
    }

    // The picker offers every kind of page the command line names.
    await click('#another');
    await screenIs('start');
    let offered = null;
    dialog.showOpenDialog = async (...args) => { offered = args[args.length - 1].filters[0].extensions.join(); return { canceled: true, filePaths: [] }; };
    await click('#choose-page');
    await waitFor(() => offered !== null);
    if (offered !== 'html,htm,xhtml') problems.push('the picker should offer .xhtml pages too: ' + offered);

    // An address: the page and what it names, and nothing else.
    await click('#another');
    await screenIs('start');
    asked.length = 0;
    await js(`(() => { const a = document.getElementById('address'); a.value = ${JSON.stringify(origin + '/page')}; })()`);
    await click('#address-go');
    await screenIs('result');
    const served = await js(`(() => ({
      name: ${q('#page-file .k-file-name')}.textContent,
      facts: ${q('#page-file .k-file-facts')}.textContent,
      fetched: ${q('#fetched')}.textContent,
      cards: document.querySelectorAll('.pv-card').length,
      loaded: [...document.querySelectorAll('.pv-card-img')].filter((i) => i.complete && i.naturalWidth > 0).length,
    }))()`);
    if ((await fetching()) !== 'Fetching the picture, Fetching the icon') problems.push('a picture and an icon that are fetched should be said so: ' + await fetching());
    if (served.name !== 'From a server') problems.push('the page from an address should be shown by its title: ' + served.name);
    if (!served.fetched.includes(`127.0.0.1:${port}`) || !/^Fetched 127\.0\.0\.1:\d+\/page and 2 pictures, \d+ KB, /.test(served.fetched)) problems.push('the window should say it fetched the page, its picture and its icon, and from where: ' + served.fetched);
    if (served.cards !== 16 || served.loaded !== 16) problems.push('every card from an address should draw: ' + JSON.stringify(served));
    const listShown = await js(`(() => { ${q('#fetched-toggle')}.click(); return document.querySelectorAll('#fetched-list li').length + '|' + !document.getElementById('fetched-list').hidden; })()`);
    if (listShown !== '10|true') problems.push('"What was fetched" should list the page once for each of the eight places, its picture and its icon: ' + listShown);
    const unique = [...new Set(asked)].sort();
    if (unique.join(',') !== '/icon.png,/page,/pic.png') problems.push('only the page, its picture and its icon may be asked for: ' + unique.join(','));
    await snap('07-from-address');

    // Saving a page that came from an address asks for a folder, and makes one new folder inside it.
    const fromWeb = path.join(base, 'from-web');
    fs.mkdirSync(fromWeb);
    answerPicker(fromWeb);
    await click('#save-all');
    await until(`/Saved 16 pictures/.test(${doneTitle})`, 300);
    const madeIn = files(fromWeb);
    if (madeIn.length !== 1 || !/^127\.0\.0\.1-\d+ page \(share cards\)$/.test(madeIn[0]) || files(path.join(fromWeb, madeIn[0])).length !== 16) problems.push('an address saves into one new folder inside the chosen one: ' + madeIn + ' / ' + (madeIn[0] ? files(path.join(fromWeb, madeIn[0])).length : 0));

    // A save into a folder that cannot be written fails in one plain sentence: the folder by name only,
    // the reason in words, never the whole path or the system's own words.
    if (process.platform !== 'win32' && !(process.getuid && process.getuid() === 0)) {
      const locked = path.join(base, 'locked-for-save');
      fs.mkdirSync(locked);
      fs.chmodSync(locked, 0o555);
      try {
        await click('#another');
        await screenIs('start');
        await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/page')}`);
        await click('#address-go');
        await screenIs('result');
        answerPicker(locked);
        await click('#save-all');
        await until(`document.getElementById('run').dataset.state === 'failed'`, 200);
        const said = await js(`document.querySelector('#run .k-error').textContent`);
        if (!/share cards/.test(said) || !/permission/.test(said) || said.includes(locked) || said.includes(base) || /EACCES|EPERM|mkdir/.test(said)) problems.push('a save that cannot write should say so in plain words, naming the folder only: ' + said);
        await snap('07b-save-failed');
        // "Try again" after a failed save saves again; with every place off it says why it cannot. Both again after a language switch.
        const allPlaces = (on) => js(`(() => { for (const b of document.querySelectorAll('#places input')) if (b.checked !== ${on}) b.click(); })()`);
        let shut = locked;   // the folder that cannot be written: the picked one, then the one a save made in it
        for (const round of ['', 'after a language switch, ']) {
          if (round) {
            await js('keepForSwitch(); window.justpeek.reloadWindow()');
            await new Promise((r) => setTimeout(r, 1500));
            answerPicker(locked);
            shut = path.join(locked, files(locked)[0]);
            fs.chmodSync(shut, 0o555);
            await click('.pv-save-one');
            await until(`document.getElementById('run').dataset.state === 'failed'`, 200);
          }
          asked.length = 0;
          await allPlaces(false);
          await click('#retry');
          await new Promise((r) => setTimeout(r, 300));
          const none = await js(`document.getElementById('run').dataset.state + ': ' + document.querySelector('#run .k-error').textContent`);
          if (none !== 'failed: Turn a place on to save its pictures.') problems.push(round + '"Try again" with every place off should say why: ' + none);
          await allPlaces(true);
          fs.chmodSync(shut, 0o755);
          await click('#retry');
          if (!await until(`/^Saved/.test(${doneTitle})`, 100)) problems.push(round + '"Try again" should save once the folder can be written');
          if (asked.length) problems.push(round + '"Try again" after a failed save must not fetch the page again: ' + asked.length);
        }
      } finally { fs.chmodSync(locked, 0o755); }
    }

    // The switches (SWITCHES.md), each side. First "Only pages on this computer": no address is looked up at all.
    const setFetch = (v) => js(`(() => { const s = document.getElementById('fetch-mode'); s.value = ${JSON.stringify(v)}; s.dispatchEvent(new Event('change')); })()`);
    await click('#another');
    await screenIs('start');
    asked.length = 0;
    await setFetch('never');
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/page')}`);
    await click('#address-go');
    await until(`${q('#start .k-error')}.textContent !== ''`, 50);
    const never = await js(`({ screen: document.getElementById('app').dataset.screen, say: ${q('#start .k-error')}.textContent })`);
    if (never.screen !== 'start' || !/on this computer only/i.test(never.say) || asked.length) problems.push('with "Pages on this computer only" an address must go nowhere: ' + JSON.stringify(never) + ' / ' + asked);
    // ... and a local server standing for a site is not asked either, as with --no-fetch.
    const stands = path.join(base, 'stands.html');
    fs.writeFileSync(stands, pageHtml('Stands for a site', 'https://beans.example/pic.png'));
    const standFor = (from, local) => js(`(() => { for (const [id, v] of [['site-from', ${JSON.stringify(from)}], ['site-local', ${JSON.stringify(local)}]]) { const f = document.getElementById(id); f.value = v; f.dispatchEvent(new Event('change')); } })()`);
    await standFor('https://beans.example', origin);
    await drop([stands]);
    await screenIs('result');
    if (asked.length) problems.push('with "Pages on this computer only" a local server standing for a site must not be asked: ' + asked);
    await standFor('', '');
    await click('#another');
    await screenIs('start');
    asked.length = 0;
    // ... but a page on this computer still works.
    await drop([path.join(site, 'index.html')]);
    await screenIs('result');
    await click('#another');
    await screenIs('start');

    // "Ask me first": the window asks, nothing is requested until yes, and "Not now" requests nothing.
    await setFetch('ask');
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/page')}`);
    await click('#address-go');
    const asking = await js(`(() => { ${seen} return { shown: seen(${q('#ask')}), say: ${q('#ask-say')}.textContent, screen: document.getElementById('app').dataset.screen }; })()`);
    if (!asking.shown || !asking.say.includes(`127.0.0.1:${port}`) || asking.screen !== 'start' || asked.length) problems.push('"Ask me first" should ask, naming the address, before any request: ' + JSON.stringify(asking) + ' / ' + asked);
    await snap('10-ask-first');
    // The question, its two buttons and the address all stay in view on the smallest window.
    win.setContentSize(main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight);
    await snap('10b-ask-first-1280x600');
    problems.push(...(await fitCheck(win, [[main.WINDOW_OPTIONS.width, main.WINDOW_OPTIONS.minHeight]])).map((l) => 'asking first, ' + l));
    await click('#ask-no');
    if (asked.length || await js(`!${q('#ask')}.hidden`)) problems.push('"Not now" must close the question and request nothing');
    // Enter in the address box, as real keys: the question shows and the same key
    // press never answers it (a tester's Enter once asked and said yes at once).
    await js(`document.getElementById('address').focus()`);
    for (const type of ['keyDown', 'char', 'keyUp']) win.webContents.sendInputEvent({ type, keyCode: type === 'char' ? '\r' : 'Enter' });
    await new Promise((r) => setTimeout(r, 600));
    const entered = await js(`(() => { ${seen} return { shown: seen(${q('#ask')}), screen: document.getElementById('app').dataset.screen, focus: document.activeElement && document.activeElement.id }; })()`);
    if (!entered.shown || entered.screen !== 'start' || asked.length) problems.push('Enter in the address box must ask and wait, not fetch: ' + JSON.stringify(entered) + ' / ' + asked);
    if (entered.focus === 'ask-yes') problems.push('the question must not put the focus on "Fetch it", where the next key says yes');
    await click('#ask-no');
    await click('#address-go');
    await click('#ask-yes');
    await screenIs('result');
    if (new Set(asked).size !== 3) problems.push('after yes, the page and what it names are fetched: ' + asked);
    // main will not take an address in this mode without the yes, whatever the page says.
    const noYes = JSON.parse(await ask({ address: origin + '/page', fetchMode: 'ask' }));
    if (noYes.ok || noYes.code !== 'consent') problems.push('main took an address in ask mode with no yes: ' + JSON.stringify(noYes));
    const noNet = JSON.parse(await ask({ address: origin + '/page', fetchMode: 'never' }));
    if (noNet.ok || noNet.code !== 'offline') problems.push('main took an address in never mode: ' + JSON.stringify(noNet));
    // Look again takes the Fetching choice as it is now: "Pages on this computer only" makes no request, and a yes
    // given under another choice is not carried over to "Ask me first".
    asked.length = 0;
    const lookAgainWith = (choices) => js(`window.justpeek.lookAgain(${JSON.stringify(choices)}).then((r) => JSON.stringify(r), (e) => 'threw: ' + e.message)`);
    const againNever = JSON.parse(await lookAgainWith({ fetchMode: 'never' }));
    if (againNever.ok || againNever.code !== 'offline' || asked.length) problems.push('Look again after choosing "Pages on this computer only" must make no request: ' + JSON.stringify(againNever).slice(0, 200) + ' / ' + asked);
    const againNamed = JSON.parse(await lookAgainWith({ fetchMode: 'named' }));
    if (!againNamed.ok) problems.push('Look again with the default choice should fetch the page again: ' + JSON.stringify(againNamed).slice(0, 200));
    asked.length = 0;
    const againAsk = JSON.parse(await lookAgainWith({ fetchMode: 'ask' }));
    if (againAsk.ok || againAsk.code !== 'consent' || asked.length) problems.push('Look again after switching to "Ask me first" must not reuse an earlier yes: ' + JSON.stringify(againAsk).slice(0, 200) + ' / ' + asked);
    const againYes = JSON.parse(await lookAgainWith({ fetchMode: 'ask', consent: true }));
    if (!againYes.ok) problems.push('Look again under "Ask me first" with a yes should look: ' + JSON.stringify(againYes).slice(0, 200));
    const kept = main.lookAgainRequest({ address: 'http://a.test/', fetchMode: 'ask', consent: true, fetchAs: 'each' }, { fetchMode: 'ask', fetchAs: 'x' });
    if (kept.consent !== true || kept.fetchAs !== 'x') problems.push('a yes stands while the choice stays "Ask me first": ' + JSON.stringify(kept));
    const lost = main.lookAgainRequest({ address: 'http://a.test/', fetchMode: 'ask', consent: true }, { fetchMode: 'never' });
    if (lost.fetchMode !== 'never' || lost.consent) problems.push('a changed Fetching choice must be used, and the old yes dropped: ' + JSON.stringify(lost));
    await click('#another');
    await screenIs('start');
    await setFetch('named');

    // "Use X's own picture" is on by default (X reads twitter:image first): the twitter:image is fetched and the X card is drawn from it; off, it is never asked for.
    asked.length = 0;
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/xpage')}`);
    await click('#address-go');
    await screenIs('result');
    const withX = [...new Set(asked)].sort().join(',');
    if (withX !== '/icon.png,/pic.png,/x.png,/xpage') problems.push('by default the twitter:image is fetched too: ' + withX);
    const noDiffers = await js(`[...document.querySelectorAll('#warnings li')].map((n) => n.dataset.warning).join(',')`);
    if (/twitter-image-differs/.test(noDiffers)) problems.push('the warning about an unused twitter:image should go when it is used');
    await click('#another');
    await screenIs('start');
    await js(`(() => { const b = document.getElementById('x-picture'); b.click(); })()`);
    asked.length = 0;
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/xpage')}`);
    await click('#address-go');
    await screenIs('result');
    const without = [...new Set(asked)].sort().join(',');
    if (without !== '/icon.png,/pic.png,/xpage') problems.push('with "Use X\'s own picture" off only the page, its og picture and its icon are fetched: ' + without);
    const differs = await js(`[...document.querySelectorAll('#warnings li')].map((n) => n.dataset.warning).join(',')`);
    if (!/twitter-image-differs/.test(differs)) problems.push('a differing twitter:image should be said when it is not used: ' + differs);
    await click('#another');
    await screenIs('start');
    await js(`document.getElementById('x-picture').click()`);

    // The picture's own description, as the page wrote it, under the cards (and nothing when it has none).
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/alt')}`);
    await click('#address-go');
    await screenIs('result');
    const altLine = await js(`(() => { ${seen} const n = document.getElementById('hint-alt'); return { shown: seen(n), text: n.textContent }; })()`);
    if (!altLine.shown || !/A red square on a plain page/.test(altLine.text)) problems.push('the picture\'s description should show under the cards: ' + JSON.stringify(altLine));
    const altWarn = await js(`[...document.querySelectorAll('#warnings li')].map((n) => n.dataset.warning).join(',')`);
    if (/no-image-alt/.test(altWarn)) problems.push('a picture with a description should not be told it has none: ' + altWarn);

    // Another page while a save runs says why it waits, and goes nowhere.
    const midSave = path.join(base, 'mid-save');
    fs.mkdirSync(midSave);
    answerPicker(midSave);
    await click('#save-all');
    await click('#another');
    const waiting = await js(`({ screen: document.getElementById('app').dataset.screen, note: ${q('#save-note')}.textContent })`);
    if (waiting.screen !== 'result' || !/^Saving the pictures\. Stop that first/.test(waiting.note)) problems.push('"Another page" during a save should say why it waits and stay: ' + JSON.stringify(waiting));
    await until(`/Saved 16 pictures/.test(${doneTitle})`, 600);

    // A site that is not live yet: the pictures its page names on a typed address come from a folder chosen here.
    await click('#another');
    await screenIs('start');
    const built = path.join(base, 'built-site');
    fs.mkdirSync(built);
    fs.writeFileSync(path.join(built, 'og.png'), png(1200, 630, [30, 120, 200]));
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/notlive')}`);
    await click('#address-go');
    await screenIs('result');
    const onlineWarn = await js(`[...document.querySelectorAll('#warnings li')].map((n) => n.dataset.warning).join(',')`);
    if (!/image-not-loaded/.test(onlineWarn)) problems.push('before the site is mapped its online picture is not there: ' + onlineWarn);
    answerPicker(built);
    await js(`(() => { const f = document.getElementById('site-from'); f.value = 'https://beans.example'; f.dispatchEvent(new Event('change')); })()`);
    await click('#site-folder');
    await until(`document.getElementById('site-folder-name').textContent === 'built-site'`, 50);
    await click('#site-again');
    await until(`document.getElementById('app').dataset.screen === 'result' && !document.getElementById('look-again').disabled && !/image-not-loaded/.test([...document.querySelectorAll('#warnings li')].map((n) => n.dataset.warning).join(','))`, 100);
    const mapped = await js(`({ warnings: [...document.querySelectorAll('#warnings li')].map((n) => n.dataset.warning).join(','), loaded: [...document.querySelectorAll('.pv-card-img')].filter((i) => i.complete && i.naturalWidth > 0).length })`);
    if (!/site-mapped/.test(mapped.warnings) || /image-not-loaded/.test(mapped.warnings) || mapped.loaded !== 16) problems.push('with the site mapped to a folder its picture should be read from there and drawn: ' + JSON.stringify(mapped));
    // A page cannot name a folder: main only takes a local address, or the folder chosen in its own dialog.
    const noPath = JSON.parse(await ask({ address: origin + '/notlive', siteFrom: 'https://beans.example', siteLocal: '/etc' }));
    if (noPath.ok) problems.push('a typed folder path must not be taken as a place to read from: ' + JSON.stringify(noPath).slice(0, 200));
    await js(`(() => { const f = document.getElementById('site-from'); f.value = ''; f.dispatchEvent(new Event('change')); })()`);
    await click('#another');
    await screenIs('start');

    // An ordinary ?key= is shown, and a token is not.
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/page?key=pricing&plan_key=spring-pricing-page-2026&token=x&sid=abc')}`);
    await click('#address-go');
    await screenIs('result');
    const keyed = await js(`document.getElementById('page-file').textContent + ' ' + document.getElementById('fetched').textContent + ' ' + document.getElementById('fetched-list').textContent`);
    if (!keyed.includes('?key=pricing&plan_key=spring-pricing-page-2026&token=***&sid=***') || keyed.includes('token=x') || keyed.includes('sid=abc')) problems.push('the window should show ?key=pricing and hide ?token=x: ' + keyed.slice(0, 300));

    // An address with nothing behind it: said in words, and a way back.
    await click('#another');
    await screenIs('start');
    const dead = http.createServer(); await new Promise((r) => dead.listen(0, '127.0.0.1', r));
    const deadPort = dead.address().port; await new Promise((r) => dead.close(r));
    await js(`document.getElementById('address').value = ${JSON.stringify(`http://127.0.0.1:${deadPort}/`)}`);
    await click('#address-go');
    await until(`document.getElementById('run').dataset.state === 'failed'`, 100);
    const failed = await js(`({ screen: document.getElementById('app').dataset.screen, say: document.querySelector('#run .k-error').textContent })`);
    if (failed.screen !== 'looking' || failed.say.length < 10) problems.push('a page that is not there should fail in words: ' + JSON.stringify(failed));
    if (!/address/.test(failed.say) || !/running/.test(failed.say)) problems.push('"Nothing answered" should say what to check, the address and whether the site is running: ' + failed.say);
    const after = await js(`(() => { ${seen} return { facts: ${q('#page-file .k-file-facts')}.textContent, again: ${q('#look-again')}.disabled, another: [...document.querySelectorAll('button')].filter((b) => seen(b) && b.textContent === 'Another page').length }; })()`);
    if (/Looking|Reading/.test(after.facts) || after.again) problems.push('after a failed look the card should not say it is looking and Look again should be there: ' + JSON.stringify(after));
    if (after.another !== 1) problems.push('there should be one "Another page" button, not ' + after.another);
    await snap('08-failed');
    await click('#another');
    await screenIs('start');

    // A look that never answers can be stopped, and nothing is kept.
    await js(`document.getElementById('address').value = ${JSON.stringify(origin + '/slow')}`);
    await click('#address-go');
    await until(`document.getElementById('run').dataset.state === 'working'`, 50);
    await snap('09-working');
    await click('#cancel');
    await screenIs('start');
    const stopped = await js(`${q('#start .k-error')}.textContent`);
    if (!/Stopped/.test(stopped)) problems.push('stopping a look should say so: ' + stopped);

    // What main refuses, whatever the page asks.
    asked.length = 0;
        const notChosen = JSON.parse(await ask({ file: __filename }));
    if (notChosen.ok || !/not one you chose/.test(notChosen.message)) problems.push('main read a file the page never chose: ' + JSON.stringify(notChosen));
    for (const bad of ['file:///etc/hosts', 'ftp://example.com/', 'javascript:alert(1)', 'http://user:pass@127.0.0.1/']) {
      const r = await ask({ address: bad });
      if (/"ok":true/.test(r)) problems.push('an address that is not a plain web address was taken: ' + bad);
    }
    // A name that exists on disk is a file to the engine, so an "address" that is
    // a path must be turned away in main, not read.
    for (const path_ of ['/etc/hosts', path.join(site, 'index.html'), './bare.html', 'site/index.html']) {
      const r = JSON.parse(await ask({ address: path_ }));
      if (r.ok) problems.push('an address that is a path on this computer was read as a file: ' + path_);
    }
    const none = JSON.parse(await ask({}));
    if (none.ok) problems.push('a look with nothing to look at should not work');
    const unique2 = [...new Set(asked.filter((u) => u !== '/slow'))].sort();
    if (unique2.length) problems.push('something else was asked for during the refusals: ' + unique2.join(','));
    if (files(site).join(',') !== 'index.html,og.png,site (share cards)') problems.push('the page folder should hold only the page, its picture and the one folder made by saving: ' + files(site));
  } catch (err) {
    problems.push('driving the window: ' + (err && err.stack || err));
  } finally {
    try { cdp.detach(); } catch (e) { /* already detached */ }
    server.closeAllConnections && server.closeAllConnections();
    await new Promise((r) => server.close(r));
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/* --- screenshots of the example site (only when JUSTPEEK_EXAMPLE names it) -----

 * The family walks one generated site (FLOWS.md). A copy of it is served on
 * 127.0.0.1 with its own address in place of example.com, so every picture is
 * fetched from here and nothing leaves this computer. The pictures go to
 * JUSTPEEK_SHOTS. Not a check: nothing here can fail the run.
 */
async function exampleShots(win) {
  const from = process.env.JUSTPEEK_EXAMPLE;
  const out = process.env.JUSTPEEK_SHOTS;
  if (!from || !out || !fs.existsSync(from)) return;
  fs.mkdirSync(out, { recursive: true });
  const copy = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-example-')));
  fs.cpSync(from, copy, { recursive: true });
  const types = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml' };
  const server = http.createServer((req, res) => {
    let rel = decodeURIComponent(req.url.split('?')[0]);
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.join(copy, rel);
    if (!file.startsWith(copy) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); res.end('no'); return; }
    let body = fs.readFileSync(file);
    if (file.endsWith('.html')) body = Buffer.from(body.toString('utf8').split('https://example.com/').join(`http://127.0.0.1:${server.address().port}/`));
    res.writeHead(200, { 'Content-Type': types[path.extname(file)] || 'application/octet-stream' });
    res.end(body);
  });
  const hang = http.createServer(() => { /* never answers */ });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  await new Promise((r) => hang.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const cdp = win.webContents.debugger;
  try { cdp.attach('1.3'); } catch (e) { /* attached already */ }
  const js = (code) => win.webContents.executeJavaScript(code);
  const until = (test, tries = 200) => js(`(async () => { for (let i = 0; i < ${tries}; i++) { if (${test}) return true; await new Promise((r) => setTimeout(r, 100)); } return false; })()`);
  const click = (sel) => js(`document.querySelector(${JSON.stringify(sel)}).click()`);
  const size = async (w, h) => { win.setContentSize(w, h); await new Promise((r) => setTimeout(r, 450)); };
  const snap = async (name) => { await new Promise((r) => setTimeout(r, 350)); fs.writeFileSync(path.join(out, name + '.png'), (await win.webContents.capturePage()).toPNG()); };
  const again = async () => { await click('#another'); await until(`document.getElementById('app').dataset.screen === 'start'`); };
  const lookAddress = async (address) => { await js(`document.getElementById('address').value = ${JSON.stringify(address)}`); await click('#address-go'); await until(`document.getElementById('app').dataset.screen === 'result'`); await until(`[...document.querySelectorAll('.pv-card-img')].every((i) => i.complete)`, 50); };
  const picker = (folder) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] }); };
  try {
    await js(`window.localStorage.clear()`);
    await win.webContents.reloadIgnoringCache();
    await new Promise((r) => setTimeout(r, 1200));
    await size(1280, 800);
    await snap('ex-01-start-1280x800');

    const shotsAt = async (tag, w, h) => {
      await size(w, h);
      await snap(`ex-${tag}-result`);
    };

    // The home page (good tags) by address: the fetched line, the three notes about icons.
    await lookAddress(`${origin}/`);
    await shotsAt('02-home-1280x800', 1280, 800);
    await shotsAt('03-home-1600x1000', 1600, 1000);
    await size(860, 800);
    await snap('ex-04-home-860-stacked');
    await js(`document.getElementById('app').scrollTop = 99999`);
    await snap('ex-05-home-860-stacked-foot');
    await size(1280, 800);
    await js(`document.querySelector('#theme [data-value="light"]').click()`);
    await snap('ex-06-home-light-cards');
    await js(`document.querySelector('#theme [data-value="dark"]').click()`);
    await snap('ex-07-home-dark-cards');
    await js(`document.querySelector('#theme [data-value="both"]').click()`);

    // The choices open.
    await js(`document.getElementById('choices').open = true`);
    await snap('ex-08-choices-open');
    await js(`document.getElementById('solid').click()`);
    await snap('ex-09-solid-only');
    await js(`document.getElementById('solid').click(); document.getElementById('choices').open = false;`);

    // Saved: the done line.
    const dest = path.join(copy, 'saved');
    fs.mkdirSync(dest);
    picker(dest);
    await click('#save-all');
    await until(`document.getElementById('run').dataset.state === 'done'`, 300);
    await snap('ex-10-saved-1280x800');

    // The about page (no description, a relative small picture, a long title) and the blog (a broken picture and icon).
    await again();
    await lookAddress(`${origin}/about/`);
    await snap('ex-11-about');
    await again();
    await lookAddress(`${origin}/blog/`);
    await snap('ex-12-blog');
    await again();

    // A page on this computer: nothing was fetched.
    await js(`(async () => { await window.justpeek.admitDropped(${JSON.stringify([path.join(copy, 'about', 'index.html')])}); })()`);
    const dropPaths = [path.join(copy, 'about', 'index.html')];
    for (const type of ['dragEnter', 'dragOver', 'drop']) await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: dropPaths, dragOperationsMask: 1 } });
    await until(`document.getElementById('app').dataset.screen === 'result'`);
    await snap('ex-13-local-file');
    await again();

    // Looking: what will be made, dimmed.
    await js(`document.getElementById('address').value = ${JSON.stringify(`http://127.0.0.1:${hang.address().port}/`)}`);
    await click('#address-go');
    await until(`document.getElementById('run').dataset.state === 'working'`, 50);
    await size(1280, 800);
    await snap('ex-14-looking');
    await click('#cancel');
    await until(`document.getElementById('app').dataset.screen === 'start'`);

    // Ask first.
    await js(`(() => { const s = document.getElementById('fetch-mode'); s.value = 'ask'; s.dispatchEvent(new Event('change')); document.getElementById('address').value = ${JSON.stringify(origin + '/')}; })()`);
    await click('#address-go');
    await snap('ex-15-ask-first');
    await js(`(() => { const s = document.getElementById('fetch-mode'); s.value = 'named'; s.dispatchEvent(new Event('change')); })()`);

    // A short window: 1280 by 720.
    await size(1280, 720);
    await click('#ask-no');
    await lookAddress(`${origin}/`);
    await snap('ex-16-home-1280x720');
    await js(`window.localStorage.clear()`);
  } catch (err) {
    console.log('example shots stopped: ' + (err && err.message));
  } finally {
    try { cdp.detach(); } catch (e) { /* already */ }
    server.closeAllConnections && server.closeAllConnections();
    hang.closeAllConnections && hang.closeAllConnections();
    await new Promise((r) => server.close(r));
    await new Promise((r) => hang.close(r));
    fs.rmSync(copy, { recursive: true, force: true });
    win.setContentSize(1280, 800);
  }
}

/* --- the language, picked through the footer ----------------------------- */
/* --- your turn in a flow ------------------------------------------------- */

/*
 * The tool belt opens the window with --belt-turn <handoff.json>. A handoff that is not understood
 * leaves the start screen; a good one looks at the page as if dropped (or the address as a typed
 * one), shows the bar, saves the pictures into the flow's folder with no question, and Done and
 * Skip write the done file. Nothing is written beside the original.
 */
async function checkYourTurn(win) {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-turn-')));
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (code, ms = 8000) => { for (let n = 0; n < ms / 100; n++) { try { if (await js(code)) return true; } catch (e) { /* between loads */ } await wait(100); } return false; };
  const realOpen = dialog.showOpenDialog;
  let asked = 0;
  dialog.showOpenDialog = async () => { asked++; return { canceled: true, filePaths: [] }; };
  const server = http.createServer((req, res) => {
    if (req.url === '/pic.png') { res.writeHead(200, { 'Content-Type': 'image/png' }); res.end(png(1200, 630)); return; }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    res.end(pageHtml('From the flow', `http://127.0.0.1:${server.address().port}/pic.png`));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const address = `http://127.0.0.1:${server.address().port}/page`;
  const belt = main.turn();
  const run = path.join(root, 'run');
  const page = path.join(root, 'in', 'index.html');
  const handoff = (n, extra = {}) => {
    const work = path.join(run, `turn-${n}`);
    fs.mkdirSync(work, { recursive: true });
    const h = { schema: 'ponderdev.turn/1', flow: 'Site pictures', step: n, of: 4, tool: 'justpeek', files: [page], address: null, args: [],
      workDir: work, done: path.join(run, `turn-${n}.done.json`), rest: [], ...extra };
    const file = path.join(run, `turn-${n}.json`);
    fs.writeFileSync(file, JSON.stringify(h));
    return { h, file };
  };
  const bar = () => js(`(() => { const b = document.querySelector('.k-turn'); if (!b || b.hidden) return null;
    return { where: b.querySelector('.k-turn-where').textContent, next: b.querySelector('.k-turn-next').textContent,
      done: b.querySelector('.k-turn-done').disabled, actions: !b.querySelector('.k-turn-actions').hidden,
      high: Math.round(b.getBoundingClientRect().height) }; })()`);
  const open = async () => { await win.loadFile(path.join(RENDERER, 'index.html')); await wait(700); };
  const onResult = `document.getElementById('app').dataset.screen === 'result'`;
  try {
    fs.mkdirSync(path.dirname(page), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(page), 'og.png'), png(1200, 630));
    fs.writeFileSync(page, pageHtml('From a file', 'og.png'));

    // 1. A handoff that is not understood: the app starts as it always did.
    const bad = handoff(1, { schema: 'ponderdev.turn/9' });
    if (belt.take(['app', '--belt-turn', bad.file])) problems.push('turn: a handoff with another schema was taken');
    if (belt.take(['app', '--belt-turn', path.join(run, 'nothing.json')])) problems.push('turn: a handoff that is not there was taken');
    if (belt.take(['app', '--belt-turn'])) problems.push('turn: a flag with no file was taken');
    await open();
    if (await bar()) problems.push('turn: a handoff that was not understood still showed the bar');
    if (await js(onResult) || (await js(`document.getElementById('app').dataset.screen`)) !== 'start') problems.push('turn: a handoff that was not understood did not leave the start screen');
    if (belt.workDir) problems.push('turn: a handoff that was not understood still offered a folder');

    // 2. A good one with a page: looked at as if dropped, the bar says where this is.
    const one = handoff(2);
    if (!belt.take(['app', '--belt-turn', one.file])) problems.push('turn: a good handoff was refused');
    await open();
    if (!(await until(onResult, 15000))) problems.push('turn: the handed page was not looked at');
    let b = await bar();
    if (!b || b.where !== 'Step 2 of 4 in Site pictures' || b.next !== 'This is the last step') problems.push('turn: the bar says ' + JSON.stringify(b));
    if (b && (!b.done || !b.actions)) problems.push('turn: Done was awake before there was a result: ' + JSON.stringify(b));
    if (b && b.high > 40) problems.push('turn: the bar is ' + b.high + ' pixels tall, it should be one slim strip');
    {
      const { width, height, minHeight } = main.WINDOW_OPTIONS;
      problems.push(...(await fitCheck(win, [[width, height], [width, minHeight]])).map((p) => `turn: fit in a flow: ${p}`));
      const least = win.getMinimumSize();
      win.setMinimumSize(320, 320);
      try { problems.push(...(await fitCheck(win, [[least[0], least[1]]])).filter((p) => /flow bar/.test(p)).map((p) => `fit in a flow (smallest): ${p}`)); } finally { win.setMinimumSize(...least); }
    }
    await js(`document.getElementById('save-all').click()`);
    if (!(await until(`document.getElementById('run').dataset.state === 'done'`, 30000))) problems.push('turn: the pictures did not finish: ' + await js(`document.getElementById('run').textContent`));
    if (asked) problems.push('turn: it asked where to save, in a flow it should use the flow\'s folder');
    const made = fs.readdirSync(one.h.workDir);
    if (made.length !== 1 || !fs.statSync(path.join(one.h.workDir, made[0])).isDirectory()) problems.push('turn: the flow\'s folder holds ' + JSON.stringify(made));
    else if (!fs.readdirSync(path.join(one.h.workDir, made[0])).some((f) => /\.png$/.test(f))) problems.push('turn: no picture in the flow\'s folder');
    if (fs.readdirSync(path.dirname(page)).sort().join() !== 'index.html,og.png') problems.push('turn: something was written beside the original: ' + fs.readdirSync(path.dirname(page)).join());
    b = await bar();
    if (!b || b.done) problems.push('turn: Done did not wake up after the save: ' + JSON.stringify(b));
    if (fs.existsSync(one.h.done)) problems.push('turn: the done file was written before Done was pressed');
    await js(`document.querySelector('.k-turn-done').click()`);
    if (!(await until(`/carries on/.test(document.querySelector('.k-turn-next').textContent)`))) problems.push('turn: the bar did not say the flow carries on');
    if (!fs.existsSync(one.h.done)) problems.push('turn: Done wrote no done file');
    else {
      const o = JSON.parse(fs.readFileSync(one.h.done, 'utf8'));
      if (o.schema !== 'ponderdev.turn-done/1' || o.status !== 'done' || o.outputs.length !== 1 || o.outputs[0] !== path.join(one.h.workDir, made[0])) problems.push('turn: the done file says ' + JSON.stringify(o));
    }
    if (fs.readdirSync(run).some((f) => f.endsWith('.tmp'))) problems.push('turn: a .tmp file was left by the done file');
    if (belt.active) problems.push('turn: the turn is still open after Done');

    // 3. A flow that takes an address: looked at as a typed one. Skip: nothing carried.
    const two = handoff(3, { files: [], address });
    if (!belt.take(['app', '--belt-turn', two.file])) problems.push('turn: the address handoff was refused');
    await open();
    if (!(await until(onResult, 15000))) problems.push('turn: the handed address was not looked at');
    if (!/127\.0\.0\.1/.test(await js(`document.getElementById('page-file').textContent`))) problems.push('turn: the handed address is not the one shown: ' + await js(`document.getElementById('page-file').textContent`));
    b = await bar();
    if (!b || b.where !== 'Step 3 of 4 in Site pictures') problems.push('turn: the second bar says ' + JSON.stringify(b));
    await js(`document.querySelector('.k-turn-skip').click()`);
    if (!(await until(`/carries on/.test(document.querySelector('.k-turn-next').textContent)`))) problems.push('turn: Skip did not say the flow carries on');
    const sk = fs.existsSync(two.h.done) ? JSON.parse(fs.readFileSync(two.h.done, 'utf8')) : null;
    if (!sk || sk.status !== 'skipped' || sk.outputs.length) problems.push('turn: Skip wrote ' + JSON.stringify(sk));
    if (fs.readdirSync(two.h.workDir).length) problems.push('turn: a skipped step left files in the flow\'s folder');
  } catch (err) {
    problems.push('turn: ' + err.message);
  } finally {
    dialog.showOpenDialog = realOpen;
    server.close();
    if (!win.isDestroyed()) { await win.loadFile(path.join(RENDERER, 'index.html')); await wait(500); }
    fs.rmSync(root, { recursive: true, force: true });
  }
}



/*
 * Picking a language reloads the window in it. Main refuses every navigation
 * the page starts, so a reload the page asks for itself would be refused too:
 * the kit has main reload the window (the bridge's reloadWindow). What the
 * person was in the middle of must come back. There are no translations yet,
 * so no language is offered and there is no footer button to press; the switch
 * is made through the kit's own call, from a window put in Spanish by the
 * choice the footer would have stored.
 */
async function checkLanguageSwitch(win) {
  const js = (code) => win.webContents.executeJavaScript(code);
  const wait = async (test, tries = 150) => {
    for (let i = 0; i < tries; i++) {
      try { if (await js(test)) return true; } catch (e) { /* page between loads */ }
      await new Promise((r) => setTimeout(r, 100));
    }
    return false;
  };
  const reloaded = (lang) => wait(`!window.__beforeSwitch && document.documentElement.lang === ${JSON.stringify(lang)} && !!document.querySelector('footer .k-footer-promise')`);
  const cdp = win.webContents.debugger;
  const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-lang-')));
  const drop = async (paths) => {
    for (const type of ['dragEnter', 'dragOver', 'drop']) {
      await cdp.sendCommand('Input.dispatchDragEvent', { type, x: 360, y: 300, data: { items: [], files: paths, dragOperationsMask: 1 } });
    }
  };
  // Switch the way the footer's menu does, once the page has a mark to prove it was reloaded.
  const switchTo = async (code) => {
    await js(`window.__beforeSwitch = true; window.Kit.chooseLanguage(${JSON.stringify(code)})`);
    return reloaded(code);
  };
  try {
    cdp.attach('1.3');
    await js(`window.localStorage.clear()`);
    await js(`window.Kit.chooseLanguage; window.localStorage.setItem('kit.settings', JSON.stringify({ language: 'es' }))`);
    win.webContents.reload();
    if (!await reloaded('es')) return problems.push('the window did not come up in the language the footer stored');
    // A look on the screen stays, drawn from what main gave it, with nothing fetched again.
    const page = path.join(base, 'bare.html');
    fs.writeFileSync(page, '<!doctype html><title>Kept page</title><p>nothing else</p>');
    await drop([page]);
    if (!await wait(`document.getElementById('app').dataset.screen === 'result'`, 100)) return problems.push('the language check could not look at a page');
    const read = () => js(`(() => ({ screen: document.getElementById('app').dataset.screen, name: (document.querySelector('#page-file .k-file-name') || {}).textContent, cards: document.querySelectorAll('.pv-card').length, drawn: [...document.querySelectorAll('.pv-card-img')].filter((i) => i.complete && i.naturalWidth > 0).length, warnings: document.querySelectorAll('#warnings li').length }))()`);
    const before = await read();
    const wordsOf = () => js(`document.getElementById('warnings').textContent + '|' + [...document.querySelectorAll('.pv-platform .k-notes')].map((n) => n.textContent).join('|')`);
    const wordsEs = await wordsOf();
    if (!await switchTo('en')) return problems.push('picking English did not reload the window');
    await wait(`document.getElementById('app').dataset.screen === 'result' && document.querySelectorAll('.pv-card-img').length > 0`, 50);
    await wait(`[...document.querySelectorAll('.pv-card-img')].every((i) => i.complete)`, 50);
    const after = await read();
    if (after.screen !== 'result' || after.name !== 'Kept page' || after.cards !== before.cards || after.drawn !== after.cards || after.warnings !== before.warnings) problems.push('switching language dropped the look: ' + JSON.stringify(before) + ' / ' + JSON.stringify(after));
    await wait(`document.getElementById('warnings').textContent !== ${JSON.stringify(wordsEs.split('|')[0])}`, 50);
    const wordsEn = await wordsOf();
    if (wordsEn === wordsEs || !/[a-z]/.test(wordsEn) || /(?:Falta|Sin|La imagen|El título)/.test(wordsEn)) problems.push('after a language switch the notes should be in the new language: ' + wordsEs.slice(0, 160) + ' -> ' + wordsEn.slice(0, 160));
    // Main still holds the page, so Look again works on what came back.
    await js(`document.getElementById('look-again').click()`);
    await wait(`!document.getElementById('look-again').disabled`, 50);
    const again = await read();
    if (again.screen !== 'result' || again.cards !== before.cards) problems.push('Look again after a language switch did not work: ' + JSON.stringify(again));
    // An address half typed is still typed.
    await js(`document.getElementById('another').click()`);
    await js(`document.getElementById('address').value = 'example.com/half-typed'`);
    if (!await switchTo('es')) return problems.push('picking Spanish did not reload the window');
    const typed = await js(`document.getElementById('address').value`);
    if (typed !== 'example.com/half-typed') problems.push('switching language lost the address being typed: ' + typed);
    // The choice of who to fetch as shows its whole text in Spanish, not cut in the middle of a word.
    const fit = await js(`(() => { const s = document.getElementById('fetch-as'); const cs = getComputedStyle(s); const c = document.createElement('canvas').getContext('2d'); c.font = cs.font; const need = Math.max(...[...s.options].map((o) => c.measureText(o.textContent).width)); return { need: Math.ceil(need), room: Math.floor(s.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - 18), shown: s.getBoundingClientRect().width > 0 }; })()`);
    if (!fit.shown || fit.need > fit.room) problems.push('the "Fetch as" choice is cut off in Spanish: ' + JSON.stringify(fit));
  } catch (err) {
    problems.push('language switch: ' + (err && err.stack || err));
  } finally {
    try { cdp.detach(); } catch (e) { /* already detached */ }
    try { await js(`window.localStorage.clear()`); } catch (e) { /* nothing to clear */ }
    fs.rmSync(base, { recursive: true, force: true });
  }
}

/* --- the window --------------------------------------------------------- */

app.whenReady().then(async () => {
  main.serveMedia();

  checkWindowOptions();
  checkBackgroundMatchesPalette();
  checkPolicy();
  await checkMediaScheme();

  const win = new BrowserWindow({
    ...main.WINDOW_OPTIONS,
    show: false,
    webPreferences: { ...main.WINDOW_OPTIONS.webPreferences, offscreen: true },
  });
  // The kit's frame, as main gives every window (the kit check makes sure it does).
  dress(win);
  main.setWindow(win);

  if (win.getBackgroundColor().toLowerCase() !== '#12131a') {
    problems.push(`the window came up ${win.getBackgroundColor()}, not #12131a`);
  }

  // Electron 35 moved the details onto the event. Read either shape, so this
  // keeps working across an upgrade rather than silently catching nothing.
  win.webContents.on('console-message', (...received) => {
    const first = received[0];
    const detail = first && typeof first === 'object' && 'level' in first
      ? first
      : { level: received[1], message: received[2] };
    const level = String(detail.level);
    // A blocked resource is reported here and nowhere else, so a policy that
    // refuses its own stylesheet looks like a page that simply came up wrong.
    if (/Content Security Policy/i.test(String(detail.message))) {
      problems.push('the policy blocked something the page needs: ' + detail.message);
    } else if (level === 'error' || level === 'warning' || Number(level) >= 2) {
      problems.push('console: ' + detail.message);
    }
  });
  win.webContents.on('preload-error', (_e, file, err) => {
    problems.push(`preload ${file}: ${err.message}`);
  });
  win.webContents.on('did-fail-load', (_e, code, why) => {
    problems.push(`the page did not load: ${why} (${code})`);
  });

  await win.loadFile(path.join(RENDERER, 'index.html'));
  await new Promise((r) => setTimeout(r, 1200));

  const checks = await win.webContents.executeJavaScript(`(() => {
    const bridge = window[${JSON.stringify('justpeek')}] || {};
    const site = document.getElementById('site');
    const licences = document.getElementById('licences');
    return {
      bridgeIsThere: typeof window[${JSON.stringify('justpeek')}] === 'object' && window[${JSON.stringify('justpeek')}] !== null,
      missing: ${JSON.stringify(BRIDGE)}.filter((k) => (k === 'turn' ? !(bridge[k] && typeof bridge[k].current === 'function' && typeof bridge[k].answer === 'function' && typeof bridge[k].onTurn === 'function') : typeof bridge[k] !== 'function')),
      extra: Object.keys(bridge).filter((k) => !${JSON.stringify(BRIDGE)}.includes(k) && !${JSON.stringify(BRIDGE_VALUES)}.includes(k)),
      valuesOk: typeof bridge.version === 'string',
      version: bridge.version,
      mediaUrl: typeof bridge.fileUrl === 'function' ? bridge.fileUrl('/tmp/a b.mp4') : null,
      node: typeof window.require + '/' + typeof window.process,
      bodyBackground: getComputedStyle(document.body).backgroundColor,
      accent: getComputedStyle(document.documentElement).getPropertyValue('--accent').trim(),
      radius: getComputedStyle(document.documentElement).getPropertyValue('--radius').trim(),
      titlebar: (() => {
        const t = document.querySelector('.titlebar');
        const n = t && t.querySelector('.k-titlebar-name');
        return t ? { h: t.offsetHeight, name: n ? n.textContent : null, title: document.title } : { h: null, name: null, title: document.title };
      })(),
      inlineStyles: document.querySelectorAll('[style]').length,
      hasFooter: !!document.querySelector('footer'),
      siteText: site ? site.innerText.replace(/\\s+/g, ' ').trim() : null,
      licencesText: licences ? licences.innerText.replace(/\\s+/g, ' ').trim() : null,
      licencesFirst: (() => {
        // The licences lead the left place, which the language shares.
        const kids = [...document.querySelectorAll('footer > *')].map((n) => n.id || n.className);
        const left = document.querySelector('footer > .k-footer-start');
        return kids.join(',') === 'k-footer-start,k-footer-promise,site' && !!left && !!left.firstElementChild && left.firstElementChild.id === 'licences';
      })(),
      // The language button is there only when there is a choice to make: with
      // English alone it is absent.
      offered: window.Kit.offered().map(([code]) => code),
      languageButton: !!document.getElementById('language'),
      promise: (document.querySelector('footer .k-footer-promise') || {}).textContent,
      inFooter: !!(site && site.closest('footer')) && !!(licences && licences.closest('footer')),
      title: document.title,
    };
  })()`);

  if (!checks.bridgeIsThere) problems.push('the preload did not expose window.justpeek at all');
  if (checks.missing.length) problems.push('the bridge is missing: ' + checks.missing.join(', '));
  if (checks.extra.length) problems.push('the bridge exposes more than it promised: ' + checks.extra.join(', '));
  if (checks.node !== 'undefined/undefined') problems.push('node leaked into the page: ' + checks.node);
  if (!/^justpeek-media:\/\//.test(String(checks.mediaUrl))) {
    problems.push('fileUrl does not return a media scheme URL: ' + checks.mediaUrl);
  }
  if (String(checks.mediaUrl).includes(' ')) problems.push('fileUrl left a space unencoded, so paths with spaces will not open');

  // A stylesheet that did not apply is the usual sign of a policy blocking
  // its own assets, so this reads a computed value rather than looking for
  // the tag, which would be there either way.
  if (checks.bodyBackground === 'rgba(0, 0, 0, 0)') {
    problems.push('the stylesheet did not apply, check the Content Security Policy');
  }
  if (!checks.accent) problems.push('--accent is not set, so the house palette is not loaded');
  if (!checks.radius) problems.push('--radius is not set, so the house palette is not loaded');
  // The title strip: under the traffic lights on a Mac; on Windows and Linux
  // the app's own dark title bar, the system buttons' height, with the
  // window's name in it (the kit's frame, decided 2026-11-20).
  if (checks.titlebar.h !== (process.platform === 'darwin' ? 28 : 32)) {
    problems.push(`the title strip on ${process.platform} is ${checks.titlebar.h}px high`);
  }
  if (process.platform === 'darwin' ? checks.titlebar.name !== null : (!checks.titlebar.title || checks.titlebar.name !== checks.titlebar.title)) {
    problems.push(`the title bar's name on ${process.platform}: ${JSON.stringify(checks.titlebar)}`);
  }
  if (checks.inlineStyles) {
    problems.push(`${checks.inlineStyles} style attributes in the page, which the policy blocks. Put them in the stylesheet`);
  }

  if (!checks.hasFooter) problems.push('there is no footer, and the footer is not optional');
  if (!checks.inFooter) problems.push('the two footer controls are not in the footer');
  if (!/^Powered by PonderDev$/.test(String(checks.siteText))) {
    problems.push('the PonderDev credit is wrong or missing: ' + checks.siteText);
  }
  if (!/^Licences and credits$/.test(String(checks.licencesText))) {
    problems.push('the licences control is wrong or missing: ' + checks.licencesText);
  }
  // The kit's footer (decided 2026-11-20): the licences on the left, the
  // promise in the middle and the credit on the right.
  if (!checks.licencesFirst) problems.push('the footer is the licences, then the promise, then the credit: the order is wrong');
  if (checks.promise !== PROMISE) problems.push('the footer promise is wrong: ' + checks.promise);
  if (!checks.valuesOk) problems.push(`the bridge's version should be a string: ${checks.version}`);
  if (checks.languageButton !== (checks.offered.length > 1)) problems.push(`the language button should show only when more than one language is offered: ${checks.offered.join(', ')} / ${checks.languageButton}`);
  // The main side answers the language it is told (kit/lang.cjs through the bridge).
  const told = await win.webContents.executeJavaScript(`window.justpeek.language('en')`);
  if (told !== 'en') problems.push('main did not take the window\'s language: ' + told);

  await checkTheWindow(win);
  await exampleShots(win);
  await checkYourTurn(win);
  await checkLanguageSwitch(win);

  if (shot) fs.writeFileSync(shot, (await win.webContents.capturePage()).toPNG());

  console.log(problems.length
    ? 'PROBLEMS:\n  ' + problems.join('\n  ')
    : 'window ok: ' + JSON.stringify(checks));
  app.exit(problems.length ? 1 : 0);
});

setTimeout(() => { console.error('timed out'); app.exit(2); }, 120000);

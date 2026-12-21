'use strict';

/*
 * The open choices (SWITCHES.md), each side of each: the defaults, the pure
 * plan, the engine and the command line.   node test/switches.test.cjs
 */

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { spawnSync, spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const plan = require('../src/plan.js');
const engine = require('../src/engine.cjs');
const cards = require('../src/cards.js');
const switches = require('../src/switches.js');
const fx = require('./fixtures.cjs');

const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-switches-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));
const noElectron = { ...process.env, JUSTPEEK_ELECTRON: path.join(dir, 'no-such-electron') };

function cli(args) {
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir, timeout: 60000, env: noElectron });
  return { ...r, lines: args.includes('--json') ? (r.stdout || '').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [] };
}

// The same, without blocking this process, for runs that talk to a server made in it.
function cliAsync(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: noElectron });
    let out = ''; let err = '';
    child.stdout.on('data', (d) => { out += d; }); child.stderr.on('data', (d) => { err += d; });
    child.on('close', (status) => resolve({ status, stdout: out, stderr: err, lines: args.includes('--json') ? out.split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [] }));
  });
}

test('the defaults are the owner\'s recommendations', () => {
  assert.equal(switches.FETCH_MODE, 'named');
  assert.equal(switches.TWITTER_IMAGE, true);
  assert.equal(switches.SOLID_ONLY, false);
  assert.deepEqual(switches.FETCH_MODES, ['named', 'ask', 'never']);
});

test('the solid places are exactly the places plan.js draws from published documentation', () => {
  const sure = plan.PLATFORMS.filter((p) => p.sure).map((p) => p.id).sort();
  assert.deepEqual([...switches.SOLID_PLACES].sort(), sure);
});

test('cards say whether they are close: the places not from a published spec', () => {
  const built = plan.buildCards(plan.parseHead(fx.page()), { image: { loaded: true, width: 1200, height: 630, bytes: 1000, format: 'png' }, url: 'https://example.com/' });
  // A place with solid documentation is never close; one without may be close only in the themes and layouts nobody compared with the real app (test/share-fixes.test.cjs).
  for (const c of built.filter((x) => plan.platformById(x.platform).sure)) assert.equal(c.close, false, c.platform);
  for (const c of built.filter((x) => !plan.platformById(x.platform).sure && !plan.platformById(x.platform).unchecked)) assert.equal(c.close, true, c.platform);
  assert.ok(built.some((c) => c.close) && built.some((c) => !c.close));
});

/* --- 2. only places with solid documentation ---------------------------- */

test('solid only (engine): every other place is left out, and each side is told', async () => {
  const file = path.join(dir, 'a', 'index.html');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, fx.page({ image: 'c.png' }));
  fs.writeFileSync(path.join(dir, 'a', 'c.png'), fx.png(1200, 630));
  const all = await engine.look(file, {});
  assert.equal(new Set(all.cards.map((c) => c.platform)).size, 8);
  assert.equal(all.options.solidOnly, false);
  const solid = await engine.look(file, { solidOnly: true });
  assert.deepEqual([...new Set(solid.cards.map((c) => c.platform))].sort(), [...switches.SOLID_PLACES].sort());
  assert.equal(solid.options.solidOnly, true);
  // Asked for only places that are not solid: said plainly, not an empty result.
  await assert.rejects(engine.look(file, { solidOnly: true, platforms: ['slack'] }), (e) => e.code === 'usage' && /solid documentation/.test(e.message));
});

test('solid only (command line): --solid-only draws three places, and without it eight', () => {
  const file = path.join(dir, 'a', 'index.html');
  const on = cli([file, '--json', '--solid-only', '--light']);
  assert.equal(on.status, 0, on.stderr);
  assert.deepEqual(on.lines[0].cards.map((c) => c.platform).sort(), [...switches.SOLID_PLACES].sort());
  const off = cli([file, '--json', '--light']);
  assert.equal(off.lines[0].cards.length, 8);
  assert.ok(off.lines[0].cards.some((c) => c.close));
  const bad = cli([file, '--json', '--solid-only', '--platform', 'slack']);
  assert.equal(bad.status, 2);
});

/* --- 1. the network exception -------------------------------------------- */

test('twitter:image (option 4): on by default; with it off it is never asked for, and drawn for X when on', async () => {
  const s = await fx.server({
    '/p': { body: fx.page({ image: '/og.png', extra: '<meta name="twitter:image" content="/tw.png">', icon: '/i.png' }) },
    '/og.png': { type: 'image/png', body: fx.png(1200, 630) },
    '/tw.png': { type: 'image/png', body: fx.png(1200, 600, { rgb: [10, 200, 10] }) },
    '/i.png': { type: 'image/png', body: fx.png(32, 32) },
  });
  try {
    const off = await engine.look(`${s.origin}/p`, { keepImage: true, twitterImage: false });
    assert.equal(off.xImage, null);
    assert.ok(!s.hits.some((h) => h.url === '/tw.png'), 'off: twitter:image is never asked for');
    s.hits.length = 0;
    const byDefault = await engine.look(`${s.origin}/p`, { keepImage: true });
    assert.equal(byDefault.xImage.loaded, true, 'on by default');
    assert.ok(off.warnings.some((w) => w.id === 'twitter-image-differs' && w.platform === 'x'));
    s.hits.length = 0;
    const on = await engine.look(`${s.origin}/p`, { keepImage: true, twitterImage: true });
    assert.equal(s.hits.filter((h) => h.url === '/tw.png').length, 1, 'on: asked for once');
    assert.equal(on.xImage.loaded, true);
    assert.equal(on.xImage.source, 'twitter:image');
    assert.ok(!on.warnings.some((w) => w.id === 'twitter-image-differs'));
    assert.ok(on.fetched.some((f) => f.url.endsWith('/tw.png')), 'and it is listed as fetched');
    // Only X's card uses it.
    const x = on.cards.find((c) => c.key === 'x-light');
    assert.ok(x.notes.some((n) => /twitter:image/.test(n)));
    const imgs = { image: 'data:image/png;base64,AAAA', x: 'data:image/png;base64,BBBB' };
    assert.ok(cards.cardSvg(x, imgs).svg.includes('BBBB'));
    assert.ok(!cards.cardSvg(on.cards.find((c) => c.key === 'facebook-light'), imgs).svg.includes('BBBB'));
    assert.ok(cards.cardSvg(on.cards.find((c) => c.key === 'facebook-light'), imgs).svg.includes('AAAA'));
  } finally { await s.close(); }
});

test('twitter:image that does not load is a warning on X, not a failure', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: '/og.png', extra: '<meta name="twitter:image" content="/gone.png">' }) }, '/og.png': { type: 'image/png', body: fx.png(1200, 630) } });
  try {
    const on = await engine.look(`${s.origin}/p`, { twitterImage: true });
    assert.equal(on.xImage.loaded, false);
    assert.ok(on.warnings.some((w) => w.id === 'twitter-image-not-loaded' && w.platform === 'x'));
  } finally { await s.close(); }
});

test('twitter:image (command line): fetched by default, --no-twitter-image turns it off, and a local page never fetches', async () => {
  const s = await fx.server({
    '/p': { body: fx.page({ image: '/og.png', extra: '<meta name="twitter:image" content="/tw.png">' }) },
    '/og.png': { type: 'image/png', body: fx.png(1200, 630) },
    '/tw.png': { type: 'image/png', body: fx.png(1200, 600) },
  });
  try {
    const off = await cliAsync([`${s.origin}/p`, '--json', '--no-twitter-image']);
    assert.ok(!off.lines[0].fetched.some((f) => f.url.endsWith('/tw.png')));
    const byDefault = await cliAsync([`${s.origin}/p`, '--json']);
    assert.ok(byDefault.lines[0].fetched.some((f) => f.url.endsWith('/tw.png')));
    const on = await cliAsync([`${s.origin}/p`, '--json', '--twitter-image']);
    assert.ok(on.lines[0].fetched.some((f) => f.url.endsWith('/tw.png')));
    // --no-fetch still wins over everything: an address is refused.
    const never = await cliAsync([`${s.origin}/p`, '--json', '--no-fetch', '--twitter-image']);
    assert.equal(never.status, 2);
    assert.equal(never.lines[0].code, 'offline');
  } finally { await s.close(); }
});

/* --- the new warnings, each side ------------------------------------------ */

test('apple touch icon and manifest: said when missing, quiet when present, each pointing at Just Icons', () => {
  const bare = plan.findWarnings(plan.parseHead(fx.page()), { cards: [] });
  const w = (id) => bare.find((x) => x.id === id);
  assert.equal(w('no-apple-touch-icon').family, 'icons');
  assert.equal(w('no-manifest-icons').family, 'icons');
  const full = plan.parseHead(fx.page({ icon: '/f.png', extra: '<link rel="apple-touch-icon" href="/a.png"><link rel="manifest" href="/m.json">' }), { base: 'https://x.test/' });
  assert.equal(full.manifest, 'https://x.test/m.json');
  const none = plan.findWarnings(full, { cards: [] }).map((x) => x.id);
  assert.ok(!none.includes('no-apple-touch-icon') && !none.includes('no-manifest-icons') && !none.includes('no-favicon'));
});

/* --- one way out ----------------------------------------------------------- */

test('folder names: "<name> (share cards)", the page\'s folder for an index, " 2" when taken', () => {
  assert.equal(engine.folderNameFor('https://www.example.com/'), 'example.com (share cards)');
  assert.equal(engine.folderNameFor('https://www.example.com/blog/x'), 'example.com blog-x (share cards)', 'the page path tells the pages of one site apart');
  assert.equal(engine.folderNameFor('example.com:8080/a'), 'example.com-8080 a (share cards)');
  assert.equal(engine.folderNameFor('https://example.com/?open=factory&utm_source=news'), 'example.com open-factory (share cards)', 'a query that is more than tracking, and not the tracking');
  assert.equal(engine.folderNameFor('https://example.com/a/b/?utm_medium=x'), 'example.com a-b (share cards)');
  const site = path.join(dir, 'my site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), '<title>x</title>');
  fs.writeFileSync(path.join(site, 'about.html'), '<title>x</title>');
  assert.equal(engine.folderNameFor(path.join(site, 'index.html')), 'my site (share cards)');
  assert.equal(engine.folderNameFor(path.join(site, 'about.html')), 'about (share cards)');
  assert.equal(engine.defaultFolder(path.join(site, 'about.html')), path.join(site, 'about (share cards)'));
  fs.mkdirSync(path.join(site, 'about (share cards)'));
  assert.equal(engine.defaultFolder(path.join(site, 'about.html')), path.join(site, 'about (share cards) 2'));
});

test('--dry-run writes nothing and names what would be written; -o names the folder', () => {
  const site = path.join(dir, 'dry');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: 'c.png' }));
  fs.writeFileSync(path.join(site, 'c.png'), fx.png(1200, 630));
  const before = fs.readdirSync(site).sort();
  const r = cli([path.join(site, 'index.html'), '--json', '--dry-run', '--platform', 'x', '--light']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(site).sort(), before, 'nothing written');
  const res = r.lines[0];
  assert.equal(res.dryRun, true);
  assert.deepEqual(res.outputs.map((o) => o.path), [path.join(site, 'dry (share cards)', 'x-light.png')]);
  assert.equal(res.export, null);
  const named = cli([path.join(site, 'index.html'), '--json', '--dry-run', '-o', path.join(dir, 'elsewhere'), '--platform', 'x', '--light']);
  assert.deepEqual(named.lines[0].outputs.map((o) => o.path), [path.join(dir, 'elsewhere', 'x-light.png')]);
  assert.ok(!fs.existsSync(path.join(dir, 'elsewhere')));
});

test('-o writes, and the result shares the family\'s top keys', () => {
  const site = path.join(dir, 'out');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: 'c.png' }));
  fs.writeFileSync(path.join(site, 'c.png'), fx.png(1200, 630));
  const folder = path.join(dir, 'cards-out');
  const r = cli([path.join(site, 'index.html'), '--json', '-o', folder, '--format', 'svg', '--platform', 'x,slack', '--light']);
  assert.equal(r.status, 0, r.stderr);
  const res = r.lines[0];
  for (const key of ['tool', 'version', 'input', 'fetched', 'outputs', 'warnings', 'ok']) assert.ok(key in res, key);
  assert.equal(res.tool, 'justpeek');
  assert.equal(res.ok, true);
  assert.deepEqual(res.fetched, []);
  assert.equal(res.outputs.length, 2);
  assert.ok(res.outputs.every((o) => o.kind === 'card' && fs.existsSync(o.path)));
  assert.ok(res.warnings.every((w) => typeof w.code === 'string' && typeof w.message === 'string'));
  assert.ok(res.warnings.some((w) => w.code === 'no-favicon'));
});

test('a list file: one page per line, # comments, each with its own result; a bad line does not stop the rest', () => {
  const site = path.join(dir, 'list');
  fs.mkdirSync(path.join(site, 'about'), { recursive: true });
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: 'c.png' }));
  fs.writeFileSync(path.join(site, 'about', 'index.html'), fx.page({ image: 'c.png' }));
  fs.writeFileSync(path.join(site, 'c.png'), fx.png(1200, 630));
  fs.writeFileSync(path.join(site, 'pages.txt'), '# the pages\nindex.html\n\nabout/index.html  # the about page\nmissing.html\n');
  const r = cli([path.join(site, 'pages.txt'), '--json', '--platform', 'x', '--light', '-o', path.join(dir, 'list-out'), '--format', 'svg']);
  assert.equal(r.status, 3, r.stderr);
  const types = r.lines.map((l) => l.type);
  assert.deepEqual(types, ['result', 'result', 'error', 'done']);
  assert.equal(r.lines[2].code, 'missing');
  assert.equal(r.lines[2].input.endsWith('missing.html'), true);
  assert.deepEqual(r.lines[3], { type: 'done', ok: false, results: 2, skipped: 0, failed: 1, exit: 3 });
  assert.deepEqual(fs.readdirSync(path.join(dir, 'list-out')).sort(), ['about (share cards)', 'list (share cards)']);
  const empty = path.join(dir, 'empty.txt'); fs.writeFileSync(empty, '# nothing\n');
  assert.equal(cli([empty, '--json']).status, 2);
});

test('a list gives every page its own folder, and the dry run names the folders the real run makes', () => {
  const site = path.join(dir, 'same');
  for (const part of ['a', 'b']) {
    fs.mkdirSync(path.join(site, part, 'shop'), { recursive: true });
    fs.writeFileSync(path.join(site, part, 'shop', 'index.html'), fx.page({ title: `Page ${part}`, image: null }));
  }
  fs.writeFileSync(path.join(site, 'pages.txt'), 'a/shop/index.html\nb/shop/index.html\n');
  const out = path.join(dir, 'same-out');
  const args = [path.join(site, 'pages.txt'), '--json', '--platform', 'x', '--light', '-o', out, '--format', 'svg'];
  const dry = cli([...args, '--dry-run']);
  assert.equal(dry.status, 0, dry.stderr);
  const planned = dry.lines.filter((l) => l.type === 'result').map((l) => l.outputs.map((o) => o.path));
  assert.equal(planned.length, 2);
  assert.notEqual(path.dirname(planned[0][0]), path.dirname(planned[1][0]), 'the dry run gives the two pages two folders');
  assert.equal(fs.existsSync(out), false, 'a dry run writes nothing');
  const real = cli(args);
  assert.equal(real.status, 0, real.stderr);
  const made = real.lines.filter((l) => l.type === 'result').map((l) => l.outputs.map((o) => o.path));
  assert.deepEqual(made, planned, 'the real run writes where the dry run said');
  assert.deepEqual(fs.readdirSync(out).sort(), ['shop (share cards) 2', 'shop (share cards)'].sort());
  for (const f of fs.readdirSync(out)) assert.deepEqual(fs.readdirSync(path.join(out, f)), ['x-light.svg'], 'one card in each, no " 2" file');
});

/* --- the tester's open findings ------------------------------------------ */

test('a long Slack title is cut by the width model and kept inside its column in the picture', () => {
  const long = 'The spring collection arrives early this year with a long, long name that no card can hold on one line and keeps going on and on, and then a good deal further than anyone would ever want to read';
  const built = plan.buildCards(plan.parseHead(fx.page({ title: long })), { image: { loaded: true, width: 1200, height: 630, bytes: 1000, format: 'png' }, url: 'https://example.com/', platforms: ['slack'], dark: 'light' });
  const card = built[0];
  assert.equal(card.title.cut, true);
  assert.match(card.title.lines[card.title.lines.length - 1], /…$/, 'the last line ends in an ellipsis');
  const { svg } = cards.cardSvg(card, {});
  assert.match(svg, /<clipPath id="text-slack-light">/, 'the text sits in a clipped column');
  // The column ends before the picture beside it on a small card, and at the card's edge on a large one.
  const m = /<clipPath id="text-slack-light"><rect x="(\d+)" y="0" width="(\d+)"/.exec(svg);
  assert.ok(Number(m[1]) + Number(m[2]) <= card.width - 12);
});

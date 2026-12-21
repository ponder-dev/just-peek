'use strict';

/*
 * What three trials of the tool found, each kept from coming back: a page whose tags only reach the body
 * of an ordinary visit, titles that ran off the card, a transparent or heavy picture, an og:url that names
 * another page, a list whose pages share one picture, an icon of a kind it could not read, a site that is
 * not live yet, a drawing step that fails once. Pages come from a small server on 127.0.0.1 and from
 * temp folders; nothing here reaches the internet.   node test/trial.test.cjs
 */

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = require('../src/engine.cjs');
const plan = require('../src/plan.js');
const cards = require('../src/cards.js');
const fx = require('./fixtures.cjs');

const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-trial-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const crawlerAgents = new Set(Object.values(plan.CRAWLERS));
const ids = (look) => look.warnings.map((w) => w.id);

function site(name, files) {
  const root = path.join(dir, name);
  fs.mkdirSync(root, { recursive: true });
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), data);
  }
  return root;
}

function cli(args, { env = {} } = {}) {
  return new Promise((resolve) => {
    const c = spawn(process.execPath, [CLI, ...args], { cwd: dir, env: { ...process.env, JUSTPEEK_ELECTRON: path.join(dir, 'no-such-electron'), ...env } });
    let stdout = ''; let stderr = '';
    c.stdout.on('data', (d) => { stdout += d; });
    c.stderr.on('data', (d) => { stderr += d; });
    c.on('exit', (status) => resolve({ status, stdout, stderr, lines: args.includes('--json') ? stdout.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l)) : [] }));
  });
}

/* --- 1. a page that puts its tags in the body for an ordinary visitor ------ */

/** What Next.js 15 serves: the tags in the head for a crawler on its list, streamed into the body for anyone else. */
function streamed({ title = 'Fireworks Night', image = '/og.png' } = {}) {
  const tags = `<title>${title}</title><meta name="description" content="Throw axes, with friends."><meta property="og:title" content="${title}"><meta property="og:description" content="Throw axes, with friends."><meta property="og:image" content="${image}"><meta name="twitter:card" content="summary_large_image"><link rel="icon" href="/i.png">`;
  return (req, res) => {
    const crawler = crawlerAgents.has(req.headers['user-agent']);
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    if (crawler) { res.end(`<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width">${tags}</head><body><main>Hello</main></body></html>`); return; }
    // Streamed: the head goes out first with no tags in it, and the body, with them, a moment after.
    res.write('<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>');
    setTimeout(() => res.end(`<body><main>Hello</main><div hidden><!--$-->${tags}<!--/$--></div><script>self.__next_f=[]</script></body></html>`), 60);
  };
}

const pictures = { '/og.png': { type: 'image/png', body: fx.png(1200, 630) }, '/i.png': { type: 'image/png', body: fx.png(32, 32) } };

test('tags that only reach the body of an ordinary visit are read, and said to have come there', async () => {
  const s = await fx.server({ '/p': streamed(), ...pictures });
  try {
    const look = await engine.look(`${s.origin}/p`, { as: 'plain' });
    assert.equal(look.meta.title, 'Fireworks Night');
    assert.equal(look.meta.og.image, '/og.png');
    assert.equal(look.image.loaded, true, 'and the picture they name is fetched');
    assert.ok(look.meta.tagsInBody.includes('og:title'));
    assert.ok(ids(look).includes('tags-in-body'));
    assert.ok(!ids(look).includes('no-title') && !ids(look).includes('no-og-image'), 'not reported as missing');
    assert.deepEqual(look.fetched.filter((f) => f.role === 'page').length, 1, 'the page is listed once, though the head was read first and then the whole');
    assert.equal(s.hits.filter((h) => h.url === '/p').length, 2, 'a head with no tags in it is read again, whole');
  } finally { await s.close(); }
});

test('by default each place is given the head its own crawler gets, so nothing is reported missing', async () => {
  const s = await fx.server({ '/p': streamed(), ...pictures });
  try {
    const look = await engine.look(`${s.origin}/p`);
    assert.equal(look.meta.title, 'Fireworks Night');
    assert.deepEqual(look.meta.tagsInBody, [], 'a crawler is given the head');
    assert.ok(!ids(look).includes('tags-in-body') && !ids(look).includes('agents-differ'));
    const pages = look.fetched.filter((f) => f.role === 'page');
    assert.deepEqual(pages.map((f) => f.as).sort(), [...plan.PLATFORM_IDS].sort(), 'the page once for each place, said whose crawler it was');
    assert.equal(look.cards.length, 16);
    assert.equal(look.options.as, 'each');
  } finally { await s.close(); }
});

test('a page that shows nothing to a visitor and its tags to crawlers is read as the crawlers read it, or as a visitor on request', async () => {
  const bare = (req, res) => {
    const crawler = crawlerAgents.has(req.headers['user-agent']);
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(crawler ? fx.page({ title: 'For crawlers', image: '/og.png' }) : '<html><head><meta charset="utf-8"></head><body>An app</body></html>');
  };
  const s = await fx.server({ '/p': bare, ...pictures });
  try {
    assert.equal((await engine.look(`${s.origin}/p`)).meta.title, 'For crawlers');
    assert.equal((await engine.look(`${s.origin}/p`, { as: 'facebook' })).meta.title, 'For crawlers');
    const plain = await engine.look(`${s.origin}/p`, { as: 'plain' });
    assert.equal(plain.meta.title, null);
    assert.ok(ids(plain).includes('no-title'), 'as a visitor it really has none');
  } finally { await s.close(); }
});

test('a page that answers one crawler differently is said, and that place gets its own card', async () => {
  const split = (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(fx.page({ title: req.headers['user-agent'] === plan.CRAWLERS.x ? 'Hello X' : 'Hello everyone', image: '/og.png' }));
  };
  const s = await fx.server({ '/p': split, ...pictures });
  try {
    const look = await engine.look(`${s.origin}/p`);
    const w = look.warnings.find((x) => x.id === 'agents-differ');
    assert.ok(w && /X/.test(w.message) && /og:title/.test(w.message));
    assert.equal(look.cards.find((c) => c.platform === 'x').title.text, 'Hello X');
    assert.equal(look.cards.find((c) => c.platform === 'facebook').title.text, 'Hello everyone');
    assert.deepEqual(look.cards.map((c) => c.platform), plan.PLATFORM_IDS.flatMap((id) => [id, id]), 'the places keep their order');
  } finally { await s.close(); }
});

test('a crawler that is turned away does not fail the look: its cards come from the page as the first place got it', async () => {
  const picky = (req, res) => {
    if (req.headers['user-agent'] === plan.CRAWLERS.linkedin) { res.writeHead(403, { 'content-type': 'text/plain' }); res.end('no bots'); return; }
    res.writeHead(200, { 'content-type': 'text/html' });
    res.end(fx.page({ image: '/og.png' }));
  };
  const s = await fx.server({ '/p': picky, ...pictures });
  try {
    const look = await engine.look(`${s.origin}/p`);
    assert.equal(look.cards.length, 16);
    const w = look.warnings.find((x) => x.id === 'crawler-refused');
    assert.ok(w && /LinkedIn/.test(w.message) && /403/.test(w.message));
    // A first place that is turned away passes the question on to the next.
    const none = (req, res) => { if (req.headers['user-agent'] === plan.CRAWLERS.facebook) { res.writeHead(403); res.end('no'); return; } res.writeHead(200, { 'content-type': 'text/html' }); res.end(fx.page({})); };
    const s2 = await fx.server({ '/p': none });
    try { assert.equal((await engine.look(`${s2.origin}/p`)).cards.length, 16); } finally { await s2.close(); }
  } finally { await s.close(); }
});

test('the command line asks as each place by default, and --as picks one', async () => {
  const s = await fx.server({ '/p': streamed(), ...pictures });
  try {
    const each = await cli([`${s.origin}/p`, '--json']);
    assert.equal(each.lines[0].as, 'facebook');
    assert.ok(each.lines[0].tags.missing.length <= 3 && each.lines[0].tags.found.includes('og:image'));
    const plain = await cli([`${s.origin}/p`, '--json', '--as', 'plain']);
    assert.equal(plain.lines[0].as, 'plain');
    assert.ok(plain.lines[0].warnings.some((w) => w.code === 'tags-in-body'));
    const bad = await cli([`${s.origin}/p`, '--json', '--as', 'myspace']);
    assert.equal(bad.status, 2);
    assert.equal(bad.lines[0].code, 'usage');
    const help = await cli(['--describe']);
    assert.ok(JSON.parse(help.stdout).options.some((o) => o.name === 'as' && o.values.includes('each')));
  } finally { await s.close(); }
});

/* --- 2. titles that ran off the card ---------------------------------------- */

const LONG_TITLES = [
  'Harbour Lights Festival: Fireworks Night on the Old Pier',
  'Festival Night: the biggest Friday of the whole year, with prizes',
  'Harbour Lights | Fireworks, Food Stalls and Music on the Pier and Along the Seafront',
  'WWWWWWWWWWWWWWWW MMMMMMMMMMMMMMMM WWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWWW',
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiii',
  'Supercalifragilisticexpialidocious-and-then-some-more-words-without-any-break-at-all-until-the-end',
  'Café Résumé Über Straße: a menu for every season of the year, and a few more besides',
  'A short one',
];

test('every title line fits the width its place gives it by the same table that draws it, and a cut one ends in an ellipsis and is said', () => {
  const image = { loaded: true, width: 1200, height: 630, bytes: 100000, format: 'png' };
  for (const title of LONG_TITLES) {
    const meta = plan.parseHead(fx.page({ title: title.replace(/&/g, '&amp;') }));
    for (const withImage of [image, null]) {
      const built = plan.buildCards(meta, { image: withImage, url: 'https://x.test/', platforms: plan.PLATFORM_IDS, dark: 'light' });
      const warnings = plan.findWarnings(meta, { image: withImage, platforms: plan.PLATFORM_IDS, cards: built, source: 'file' });
      for (const c of built) {
        const spec = plan.platformById(c.platform).specs.title;
        const wide = c.layout === 'small' && spec.smallWide ? spec.smallWide : spec.wide;
        for (const line of c.title.lines) assert.ok(plan.textWidth(line, spec.px, !!spec.bold) <= wide + 0.001, `${c.platform}: "${line}" is wider than ${wide}`);
        if (c.title.cut) {
          assert.match(c.title.lines[c.title.lines.length - 1], /(…|\.\.\.)$/, `${c.platform}: a cut title ends in an ellipsis, not a full stop`);
          const w = warnings.find((x) => x.id === 'title-cut' && x.platform === c.platform);
          assert.ok(w && w.limit > 0, `${c.platform}: a cut title is said, with how many characters show`);
        }
      }
    }
  }
});

test('every place\'s card for a long title is cut with an ellipsis, inside a column at least as wide as its lines', () => {
  const meta = plan.parseHead(fx.page({ title: `${LONG_TITLES[0]} and then a good deal more words after that so it cannot fit at all, ${LONG_TITLES[2]} ${LONG_TITLES[1]} ${LONG_TITLES[6]}` }));
  for (const withImage of [{ loaded: true, width: 1200, height: 630, bytes: 1, format: 'png' }, { loaded: true, width: 120, height: 120, bytes: 1, format: 'png' }, null]) {
    const built = plan.buildCards(meta, { image: withImage, url: 'https://x.test/', platforms: plan.PLATFORM_IDS, dark: 'light' });
    for (const c of built) {
      const { svg } = cards.cardSvg(c, {});
      const last = c.title.lines[c.title.lines.length - 1];
      assert.equal(c.title.cut, true, c.platform);
      assert.match(last, /(…|\.\.\.)$/, c.platform);
      assert.ok(svg.includes(cards.esc(last)), 'the line is drawn as it was worked out');
      assert.match(svg, /font-family="Arial, /, 'drawn in the font the widths are from');
      const m = new RegExp(`<clipPath id="text-${c.platform}-light"><rect x="(\\d+)" y="0" width="(\\d+)"`).exec(svg);
      if (!m) continue;   // X's large card draws its title over the picture, in a box of its own
      const spec = plan.platformById(c.platform).specs.title;
      // Discord's text-only card is as wide as its words, so its column must hold the widest line, not the most a line may be.
      const wide = c.platform === 'discord' && c.layout === 'text' ? Math.max(...c.title.lines.map((l) => plan.textWidth(l, spec.px, !!spec.bold))) : c.layout === 'small' && spec.smallWide ? spec.smallWide : spec.wide;
      assert.ok(Number(m[2]) >= wide, `${c.platform} (${c.layout}): the column, ${m[2]}, is at least as wide as the line, ${wide}`);
    }
  }
});

test('the width table is Arial\'s: a known string comes out to the widths Arial has', () => {
  assert.ok(plan.textWidth('The quick brown fox jumps over the lazy dog', 20, false) > 395 && plan.textWidth('The quick brown fox jumps over the lazy dog', 20, false) < 397);
  assert.ok(plan.textWidth('…', 16, false) === 16, 'an ellipsis is a full em');
});

/* --- 3. what Slack and Discord put first ------------------------------------ */

test('Slack and Discord set the text first and the picture below (Discord with a bar down the left, Slack with none); a small picture goes to the right', () => {
  const meta = plan.parseHead(fx.page({ title: 'A title', description: 'A description of it.', extra: '<meta name="theme-color" content="#336699">' }));
  for (const id of ['slack', 'discord']) {
    const large = plan.buildCards(meta, { image: { loaded: true, width: 1200, height: 630, bytes: 1, format: 'png' }, url: 'https://x.test/', platforms: [id], dark: 'light' })[0];
    assert.equal(large.layout, 'large');
    const { svg } = cards.cardSvg(large, { image: 'data:image/png;base64,AAAA' });
    const titleAt = svg.indexOf('font-weight="700"');
    const imageAt = svg.indexOf('<image ');
    assert.ok(titleAt > 0 && imageAt > titleAt, `${id}: the title is drawn before the picture`);
    const textY = Number(/<text x="\d+" y="(\d+)"[^>]*font-weight="700"/.exec(svg)[1]);
    const imageY = Number(/<image [^>]*y="(\d+)"/.exec(svg)[1]);
    assert.ok(imageY > textY, `${id}: the picture is below the text`);
    assert.ok(imageY + large.image.box.h <= large.height, `${id}: and inside the card`);
    assert.equal(/<rect x="0" y="0" width="4" height="\d+" fill=/.test(svg), id === 'discord', `${id}: a bar down the left edge for Discord only`);
    const small = plan.buildCards(meta, { image: { loaded: true, width: 120, height: 120, bytes: 1, format: 'png' }, url: 'https://x.test/', platforms: [id], dark: 'light' })[0];
    if (small.layout === 'small') {
      const s = cards.cardSvg(small, { image: 'data:image/png;base64,AAAA' }).svg;
      const ix = Number(/<image [^>]*x="(\d+)"/.exec(s)[1]);
      assert.ok(ix > small.width / 2, `${id}: a small picture sits at the right`);
    }
  }
  const d = plan.buildCards(meta, { image: null, url: 'https://x.test/', platforms: ['discord'], dark: 'dark' })[0];
  assert.equal(d.accent, '#336699');
  assert.match(cards.cardSvg(d, {}).svg, /fill="#336699"/, 'Discord\'s bar takes the page\'s theme-color');
});

/* --- 4. pictures: transparent, heavy, shared -------------------------------- */

test('a transparent picture is warned about, and an opaque one with an alpha channel is not', async () => {
  const half = fx.pngAlpha(600, 315, (x) => (x < 300 ? 0 : 255));
  const opaque = fx.pngAlpha(600, 315, () => 255);
  const edge = fx.pngAlpha(600, 315, (x, y) => (x === 0 || y === 0 ? 0 : 255));
  const s = await fx.server({
    '/t': { body: fx.page({ image: '/t.png' }) }, '/t.png': { type: 'image/png', body: half },
    '/o': { body: fx.page({ image: '/o.png' }) }, '/o.png': { type: 'image/png', body: opaque },
    '/e': { body: fx.page({ image: '/e.png' }) }, '/e.png': { type: 'image/png', body: edge },
  });
  try {
    const t = await engine.look(`${s.origin}/t`, { as: 'plain' });
    assert.ok(Math.abs(t.image.transparent.share - 0.5) < 0.01);
    const w = t.warnings.find((x) => x.id === 'image-transparent');
    assert.ok(w && /50 percent/.test(w.message) && /solid background/.test(w.fix));
    assert.ok(!ids(await engine.look(`${s.origin}/o`, { as: 'plain' })).includes('image-transparent'));
    assert.ok(!ids(await engine.look(`${s.origin}/e`, { as: 'plain' })).includes('image-transparent'), 'a one pixel edge is not a transparent picture');
    // A local file is read the same way.
    const root = site('transparent', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': half });
    assert.ok(ids(await engine.look(path.join(root, 'index.html'))).includes('image-transparent'));
  } finally { await s.close(); }
});

test('a picture over about 300 KB is warned about for WhatsApp, and the fix names a file and a server that draws it', async () => {
  const big = fx.png(1200, 630, { pad: 400 * 1024 });
  const s = await fx.server({ '/p': { body: fx.page({ image: '/og.png' }) }, '/og.png': { type: 'image/png', body: big } });
  try {
    const look = await engine.look(`${s.origin}/p`, { as: 'plain' });
    const w = look.warnings.find((x) => x.id === 'image-heavy' && x.platform === 'whatsapp');
    assert.ok(w, 'WhatsApp is warned');
    assert.match(w.message, /40\d KB/);
    assert.match(w.fix, /smaller JPEG/);
    assert.match(w.fix, /server draws the picture, have it send a JPEG/);
  } finally { await s.close(); }
});

test('og:url that names another page is a problem, and one that drops the query the address had is a warning', async () => {
  const page = (url) => ({ body: fx.page({ url, canonical: null }) });
  const s = await fx.server({
    '/events/axe': page('/'), '/same/': page('/same'), '/www': page('/www?utm_source=news'), '/q': page('/q'),
    '/gone': page('/other/page'), '/abs': { body: fx.page({ url: null }) },
  });
  try {
    const look = async (p) => engine.look(`${s.origin}${p}`, { as: 'plain', platforms: ['facebook'] });
    const elsewhere = (await look('/events/axe')).warnings.find((w) => w.id === 'og-url-elsewhere');
    assert.ok(elsewhere && elsewhere.severity === 'problem' && /Facebook and LinkedIn follow it/.test(elsewhere.message));
    assert.ok(!ids(await look('/same/')).includes('og-url-elsewhere'), 'a trailing slash is the same page');
    assert.ok(!ids(await look('/www')).some((id) => id.startsWith('og-url-')), 'tracking parameters do not count');
    const dropped = (await look('/q?open=factory')).warnings.find((w) => w.id === 'og-url-drops-query');
    assert.ok(dropped && dropped.severity === 'warn' && /open=factory/.test(dropped.message), 'a query that changes the page is not ignored');
    assert.ok(!ids(await look('/q?utm_source=news')).some((id) => id.startsWith('og-url-')));
    assert.ok((await look('/gone')).warnings.some((w) => w.id === 'og-url-elsewhere'));
    // A local file has no address to compare with.
    const root = site('ogurl-file', { 'index.html': fx.page({ url: 'https://elsewhere.test/' }) });
    assert.ok(!ids(await engine.look(path.join(root, 'index.html'))).some((id) => id.startsWith('og-url-')));
  } finally { await s.close(); }
});

test('the picture\'s description is read, and missing is said', async () => {
  const withAlt = site('alt-yes', { 'index.html': fx.page({ image: 'c.png', extra: '<meta property="og:image:alt" content="A boat in a harbour">' }), 'c.png': fx.png(1200, 630) });
  const without = site('alt-no', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(1200, 630) });
  const a = await engine.look(path.join(withAlt, 'index.html'));
  assert.equal(a.meta.og.imageAlt, 'A boat in a harbour');
  assert.ok(!ids(a).includes('no-image-alt'));
  assert.ok(ids(await engine.look(path.join(without, 'index.html'))).includes('no-image-alt'));
  const r = await cli([path.join(withAlt, 'index.html'), '--json']);
  assert.equal(r.lines[0].image.alt, 'A boat in a harbour');
});

test('X says where its title sits over a large picture', () => {
  const meta = plan.parseHead(fx.page({}));
  const image = { loaded: true, width: 1200, height: 630, bytes: 1, format: 'png' };
  const built = plan.buildCards(meta, { image, url: 'https://x.test/', platforms: ['x'], dark: 'light' });
  const w = plan.findWarnings(meta, { image, platforms: ['x'], cards: built, source: 'file' }).find((x) => x.id === 'x-title-overlay');
  assert.ok(w && w.platform === 'x' && /bottom left/.test(w.message) && /14 percent/.test(w.message));
  assert.ok(built[0].notes.some((n) => /bottom left of the picture/.test(n)));
});

test('a list whose pages name one picture is said once, about the list, and each page has its own folder name', async () => {
  const s = await fx.server({
    '/': { body: fx.page({ image: '/og.png', title: 'Home' }) },
    '/gift-certificates': { body: fx.page({ image: '/og.png', title: 'Gifts' }) },
    '/events/axe': { body: fx.page({ image: '/axe.png', title: 'Axe' }) },
    '/events/darts': { body: fx.page({ image: '/og.png', title: 'Darts' }) },
    '/og.png': { type: 'image/png', body: fx.png(1200, 630) }, '/axe.png': { type: 'image/png', body: fx.png(1200, 630, { rgb: [10, 90, 200] }) },
  });
  try {
    const list = path.join(dir, 'pages.txt');
    fs.writeFileSync(list, ['/', '/gift-certificates', '/events/axe', '/events/darts'].map((p) => `${s.origin}${p}`).join('\n'));
    const r = await cli([list, '--json', '--as', 'plain', '--dry-run', '-o', path.join(dir, 'lists-out')]);
    assert.equal(r.status, 0, r.stderr);
    const results = r.lines.filter((l) => l.type === 'result' && l.action === 'look');
    assert.equal(results.length, 4);
    const folders = results.map((x) => path.basename(path.dirname(x.outputs[0].path)));
    assert.equal(new Set(folders).size, 4, 'four folders, not "host 2, 3, 4"');
    assert.ok(folders.some((f) => / gift-certificates \(share cards\)$/.test(f)), folders.join(' | '));
    assert.ok(folders.some((f) => / events-axe \(share cards\)$/.test(f)));
    assert.ok(folders.some((f) => / events-darts \(share cards\)$/.test(f)));
    const shared = r.lines.find((l) => l.action === 'list');
    assert.ok(shared, 'a line about the list');
    assert.equal(shared.warnings.length, 1);
    assert.equal(shared.warnings[0].code, 'shared-image');
    assert.equal(shared.warnings[0].pages.length, 3);
    assert.match(shared.warnings[0].message, /3 of the 4 pages name the same picture/);
    assert.deepEqual(r.lines.at(-1), { type: 'done', ok: true, results: 4, skipped: 0, failed: 0, exit: 0 });
    // Progress shows without being asked, on a list: one line each as JSON, on stderr.
    const progress = r.stderr.split('\n').filter((l) => l.startsWith('{')).map((l) => JSON.parse(l));
    assert.ok(progress.length > 4 && progress.every((p) => p.type === 'progress'), 'progress lines on stderr');
    assert.ok(progress.some((p) => p.stage === 'page-done' && p.of === 4 && p.index === 4));
    // The human report says it too, and --quiet silences the progress.
    const human = await cli([list, '--as', 'plain']);
    assert.match(human.stdout, /Across the list:/);
    assert.match(human.stderr, /\[1 of 4\] Looking at/);
    assert.match(human.stderr, /done in [\d.]+ s/);
    const quiet = await cli([list, '--json', '--as', 'plain', '--quiet']);
    assert.equal(quiet.stderr, '', '--quiet says nothing');
    // One page on its own is not a list, and says nothing about a shared picture.
    assert.ok(!(await cli([`${s.origin}/`, '--json', '--as', 'plain'])).lines.some((l) => l.action === 'list'));
  } finally { await s.close(); }
});

/* --- 5. icons ---------------------------------------------------------------- */

test('an ICO is read from its directory, and the largest size is the one that counts', () => {
  assert.deepEqual(engine.readImageInfo(fx.ico(16, 32, 48)), { format: 'ico', width: 48, height: 48 });
  assert.deepEqual(engine.readImageInfo(fx.ico(256)), { format: 'ico', width: 256, height: 256 });
  assert.equal(engine.readImageInfo(Buffer.concat([Buffer.from([0, 0, 1, 0, 9, 0]), Buffer.alloc(8)])), null, 'a directory that runs past the bytes is not one');
});

test('a good favicon.ico is used, an SVG icon too, and the first icon that can be read when the first cannot', async () => {
  const s = await fx.server({
    '/a': { body: fx.page({ icon: null, extra: '<link rel="icon" href="/favicon.ico"><link rel="icon" href="/icon.svg" type="image/svg+xml">' }) },
    '/favicon.ico': { type: 'image/vnd.microsoft.icon', body: fx.ico(16, 32, 48) },
    '/icon.svg': { type: 'image/svg+xml', body: fx.svg(32, 32) },
    '/b': { body: fx.page({ icon: null, extra: '<link rel="icon" href="/broken.ico"><link rel="icon" href="/icon.svg">' }) },
    '/broken.ico': { type: 'image/vnd.microsoft.icon', body: Buffer.from('this is not an icon at all, only words') },
    '/c': { body: fx.page({ icon: null, extra: '<link rel="icon" href="/odd.xyz">' }) },
    '/odd.xyz': { type: 'image/x-unknown', body: Buffer.from('nothing a picture reader knows about') },
  });
  try {
    const a = await engine.look(`${s.origin}/a`, { as: 'plain', keepImage: true });
    assert.equal(a.favicon.loaded, true);
    assert.equal(a.favicon.format, 'ico');
    assert.equal(a.favicon.width, 48);
    assert.ok(!ids(a).includes('favicon-not-loaded'));
    const b = await engine.look(`${s.origin}/b`, { as: 'plain', keepImage: true });
    assert.equal(b.favicon.loaded, true, 'the second icon is used when the first cannot be read');
    assert.equal(b.favicon.format, 'svg');
    assert.equal(b.meta.favicon, `${s.origin}/icon.svg`);
    // An SVG icon is drawn beside the site on the Google card.
    const g = b.cards.find((c) => c.platform === 'google');
    assert.match(cards.cardSvg(g, { favicon: `data:image/svg+xml;base64,${fx.svg(32, 32).toString('base64')}` }).svg, /<image href="data:image\/svg\+xml/);
    const c = await engine.look(`${s.origin}/c`, { as: 'plain' });
    assert.equal(c.favicon.loaded, false);
    const w = c.warnings.find((x) => x.id === 'favicon-not-loaded');
    assert.ok(w && /could not be used: /.test(w.message) && /picture format this tool cannot read|not a picture I can read/.test(w.message), w && w.message);
    assert.ok(c.fetched.filter((f) => f.role === 'icon').length === 1);
  } finally { await s.close(); }
});

test('an icon outside a local page\'s folder is said not to have been checked, not to have failed to load', async () => {
  const root = site('subpage', { 'factory/index.html': fx.page({ icon: '../art/favicon.png', image: null }), 'art/favicon.png': fx.png(32, 32) });
  const look = await engine.look(path.join(root, 'factory', 'index.html'));
  assert.ok(ids(look).includes('favicon-outside-folder'));
  assert.ok(!ids(look).includes('favicon-not-loaded'));
  const w = look.warnings.find((x) => x.id === 'favicon-outside-folder');
  assert.match(w.message, /outside this page's own folder, so it was not checked/);
});

/* --- 6. a site that is not live yet ----------------------------------------- */

test('a site that is not live yet: its address stands for a folder or a local server', async () => {
  const root = site('built', { 'index.html': fx.page({ image: 'https://beans.example/img/og.png', icon: 'https://beans.example/favicon.png' }), 'img/og.png': fx.png(1200, 630), 'favicon.png': fx.png(32, 32) });
  const online = await engine.look(path.join(root, 'index.html'));
  assert.equal(online.image, null, 'as a local file the online picture is not fetched');
  const look = await engine.look(path.join(root, 'index.html'), { site: [{ from: 'https://beans.example', to: root }], keepImage: true });
  assert.equal(look.image.loaded, true);
  assert.equal(look.image.mapped, true);
  assert.equal(look.image.width, 1200);
  assert.equal(look.favicon.loaded, true);
  assert.deepEqual(look.fetched, [], 'nothing was fetched');
  assert.ok(ids(look).includes('site-mapped'));
  assert.ok(look.cards.every((c) => c.layout !== 'text' || c.platform === 'google'));
  // A picture that is not in the folder is said so; one outside it is refused.
  const gone = site('built-gone', { 'index.html': fx.page({ image: 'https://beans.example/img/missing.png' }) });
  const g = await engine.look(path.join(gone, 'index.html'), { site: [{ from: 'https://beans.example', to: gone }] });
  assert.equal(g.image.loaded, false);
  const trav = site('built-trav', { 'index.html': fx.page({ image: 'https://beans.example/%2e%2e/secret.png' }) });
  fs.writeFileSync(path.join(path.dirname(trav), 'secret.png'), fx.png(10, 10));
  const t = await engine.look(path.join(trav, 'index.html'), { site: [{ from: 'https://beans.example', to: trav }] });
  assert.equal(t.image.loaded, false, 'a way up out of the folder is not followed');
  await assert.rejects(engine.look(path.join(root, 'index.html'), { site: [{ from: 'https://beans.example', to: path.join(dir, 'no-such-folder') }] }), { code: 'usage' });
  await assert.rejects(engine.look(path.join(root, 'index.html'), { site: [{ from: 'not an address', to: root }] }), { code: 'usage' });
  // A local server stands in for the live one, for a page that is served.
  const s = await fx.server({ '/p': { body: fx.page({ image: 'https://beans.example/live.png' }) }, '/live.png': { type: 'image/png', body: fx.png(1200, 630) } });
  try {
    const served = await engine.look(`${s.origin}/p`, { as: 'plain', site: [{ from: 'https://beans.example', to: s.origin }] });
    assert.equal(served.image.loaded, true);
    assert.deepEqual(s.hits.map((h) => h.url), ['/p', '/live.png']);
  } finally { await s.close(); }
});

test('the command line takes --site, and refuses one that is not an address and a folder', async () => {
  const root = site('built-cli', { 'index.html': fx.page({ image: 'https://beans.example/og.png' }), 'og.png': fx.png(1200, 630) });
  const ok = await cli([path.join(root, 'index.html'), '--json', '--site', `https://beans.example=${root}`]);
  assert.equal(ok.status, 0, ok.stderr);
  assert.equal(ok.lines[0].image.loaded, true);
  assert.equal((await cli([path.join(root, 'index.html'), '--json', '--site', 'https://beans.example'])).status, 2);
  assert.equal((await cli([path.join(root, 'index.html'), '--json', '--site', `https://beans.example=${path.join(dir, 'nope')}`])).status, 2);
});

/* --- 7. a drawing step that fails once -------------------------------------- */

test('cards that did not draw are drawn again before any is written as an SVG, and a page with some left over is not ok', async () => {
  const raster = require('../src/raster.cjs');
  const real = { available: raster.available, rasteriseBatch: raster.rasteriseBatch };
  const png = fx.png(8, 8);
  const calls = [];
  raster.available = () => true;
  try {
    // The first try draws two of the four cards; the second draws the rest.
    raster.rasteriseBatch = async (items) => { calls.push(items.length); return calls.length === 1 ? items.map((_i, k) => (k < 2 ? png : null)) : items.map(() => png); };
    const root = site('retry', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(1200, 630) });
    const look = await engine.look(path.join(root, 'index.html'), { platforms: ['x', 'facebook'], keepImage: true });
    const out = await engine.exportCards(look, path.join(dir, 'retry-out'));
    assert.deepEqual(calls, [4, 2], 'the two that did not come out are asked for again, and only those');
    assert.equal(out.files.every((f) => f.format === 'png'), true, 'all four are PNG in the end');
    assert.equal(out.skipped.length, 0);
    // Never drawn: written as SVG, each said, with the reason once.
    calls.length = 0;
    raster.rasteriseBatch = async (items) => { calls.push(items.length); return Object.assign(items.map(() => null), { failure: new Error('the rasteriser took too long') }); };
    const bad = await engine.exportCards(look, path.join(dir, 'retry-out-2'));
    assert.equal(calls.length, 2, 'tried twice, no more');
    assert.deepEqual(bad.files.map((f) => f.format), ['svg', 'svg', 'svg', 'svg']);
    assert.ok(bad.skipped.some((s) => /took too long/.test(s.reason)));
  } finally { Object.assign(raster, real); }
});

test('a page whose pictures were written as SVG is not an ok result, and the done line says one failed', async () => {
  const root = site('svg-fallback', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(1200, 630) });
  const r = await cli([path.join(root, 'index.html'), '--json', '--platform', 'x', '--light', '-o', path.join(dir, 'svg-fallback-out')]);
  assert.equal(r.status, 3);
  const result = r.lines.find((l) => l.type === 'result');
  assert.equal(result.ok, false);
  assert.equal(r.lines.at(-1).failed, 1);
  assert.equal(r.lines.at(-1).exit, 3);
});

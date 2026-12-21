'use strict';

/*
 * The promises about the network and about files, each proved by watching what
 * actually happened: a server that records every request, a folder with a
 * canary outside it. Everything is on 127.0.0.1 and in a temp folder.
 *
 *   node test/safety.test.cjs
 */

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = require('../src/engine.cjs');
const net = require('../src/net.cjs');
const cards = require('../src/cards.js');
const plan = require('../src/plan.js');
const fx = require('./fixtures.cjs');
const VERSION = require('../package.json').version;

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-safety-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

/** Two servers: `front` plays a public host, `inner` a private one, told apart by port. */
async function pair(frontRoutes, innerRoutes) {
  const inner = await fx.server(innerRoutes);
  const front = await fx.server(typeof frontRoutes === 'function' ? frontRoutes(inner) : frontRoutes);
  const classify = (address, where) => (where && String(where.port) === String(inner.port)) || false;
  const close = async () => { await front.close(); await inner.close(); };
  return { front, inner, classify, close };
}

/* --- only what the rule allows ----------------------------------------- */

test('only http and https are fetched: file, data, ftp, javascript are refused', async () => {
  for (const bad of ['file:///etc/passwd', 'ftp://example.com/a', 'data:text/html,hello', 'javascript:alert(1)', 'gopher://x/']) {
    await assert.rejects(engine.look(bad), { code: 'usage' }, bad);
  }
  await assert.rejects(net.get('file:///etc/passwd'), { code: 'blocked' });
  await assert.rejects(net.get('ftp://example.com/a'), { code: 'blocked' });
});

test('an address with a name and password in it is refused', async () => {
  const s = await fx.server({ '/': { body: fx.page({}) } });
  try {
    await assert.rejects(engine.look(`http://user:pass@127.0.0.1:${s.port}/`), { code: 'blocked' });
    assert.equal(s.hits.length, 0);
  } finally { await s.close(); }
});

test('it fetches the page, the picture and the icon the page names, and nothing else it mentions', async () => {
  const s = await fx.server({
    '/p': { body: fx.page({ image: '/og.png', icon: '/i.png', extra: '<meta name="twitter:image" content="/tw.png"><meta property="og:video" content="/v.mp4"><link rel="stylesheet" href="/s.css"><link rel="alternate" href="/feed.xml"><link rel="manifest" href="/m.json"><script src="/app.js"></script><img src="/pixel.gif">', body: '<img src="/body.png"><a href="/next">next</a>' }) },
    '/og.png': { type: 'image/png', body: fx.png(1200, 630) },
    '/i.png': { type: 'image/png', body: fx.png(32, 32) },
  });
  try {
    await engine.look(`${s.origin}/p`, { as: 'plain', twitterImage: false });
    assert.deepEqual(s.hits.map((h) => h.url), ['/p', '/og.png', '/i.png'], 'no stylesheet, script, feed, video, second picture, or guessed /favicon.ico');
    // X reads twitter:image first, so by default that one picture is fetched too (it is named by the page); nothing else is.
    s.hits.length = 0;
    await engine.look(`${s.origin}/p`, { as: 'plain' });
    assert.deepEqual(s.hits.map((h) => h.url), ['/p', '/og.png', '/tw.png', '/i.png']);
    // The same page asked for as each place's crawler is the page eight times, and still one picture and one icon.
    const each = await fx.server({ '/p': { body: fx.page({ image: '/og.png', icon: '/i.png' }) }, '/og.png': { type: 'image/png', body: fx.png(1200, 630) }, '/i.png': { type: 'image/png', body: fx.png(32, 32) } });
    try {
      await engine.look(`${each.origin}/p`);
      const urls = each.hits.map((h) => h.url);
      assert.equal(urls.filter((u) => u === '/p').length, plan.PLATFORM_IDS.length, 'the page once for each place');
      assert.deepEqual(urls.filter((u) => u !== '/p'), ['/og.png', '/i.png'], 'the picture and the icon once');
    } finally { await each.close(); }
  } finally { await s.close(); }
});

test('with no icon named, /favicon.ico is not guessed', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: null }) }, '/favicon.ico': { type: 'image/png', body: fx.png(16, 16) } });
  try {
    const look = await engine.look(`${s.origin}/p`, { as: 'plain' });
    assert.equal(look.favicon, null);
    assert.deepEqual(s.hits.map((h) => h.url), ['/p']);
  } finally { await s.close(); }
});

test('a request is a plain GET with one fixed User-Agent and nothing of the person\'s', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: '/c.png' }) }, '/c.png': { type: 'image/png', body: fx.png(600, 315) } });
  try {
    await engine.look(`${s.origin}/p`, { as: 'plain' });
    for (const h of s.hits) {
      assert.equal(h.method, 'GET');
      assert.equal(h.headers['user-agent'], `JustPeek/${VERSION}`);
      assert.equal(h.headers.cookie, undefined);
      assert.equal(h.headers.referer, undefined);
      assert.equal(h.headers.authorization, undefined);
      assert.deepEqual(Object.keys(h.headers).sort(), ['accept', 'accept-encoding', 'accept-language', 'connection', 'host', 'user-agent'].filter((k) => k in h.headers).sort(), 'no other header');
    }
  } finally { await s.close(); }
});

test('by default each place is given its own crawler\'s User-Agent, and still nothing of the person\'s', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: '/c.png' }) }, '/c.png': { type: 'image/png', body: fx.png(600, 315) } });
  try {
    await engine.look(`${s.origin}/p`);
    const agents = new Set(s.hits.filter((h) => h.url === '/p').map((h) => h.headers['user-agent']));
    assert.deepEqual([...agents].sort(), Object.values(plan.CRAWLERS).sort(), 'one request for each place, each as that place\'s crawler');
    for (const h of s.hits) {
      assert.equal(h.method, 'GET');
      assert.equal(h.headers.cookie, undefined);
      assert.equal(h.headers.referer, undefined);
      assert.equal(h.headers.authorization, undefined);
      assert.deepEqual(Object.keys(h.headers).sort(), ['accept', 'accept-encoding', 'accept-language', 'connection', 'host', 'user-agent'].filter((k) => k in h.headers).sort(), 'no other header');
    }
    // One place named: everything is asked for as that place's crawler, the picture too.
    s.hits.length = 0;
    await engine.look(`${s.origin}/p`, { as: 'slack' });
    assert.ok(s.hits.length === 2 && s.hits.every((h) => h.headers['user-agent'] === plan.CRAWLERS.slack));
    await assert.rejects(engine.look(`${s.origin}/p`, { as: 'myspace' }), { code: 'usage' });
  } finally { await s.close(); }
});

test('a local file makes no request at all, however many addresses it names', async () => {
  const s = await fx.server({});
  try {
    const file = path.join(dir, 'names.html');
    fs.writeFileSync(file, fx.page({ image: `${s.origin}/og.png`, icon: `${s.origin}/i.png`, url: `${s.origin}/`, canonical: `${s.origin}/` }));
    const look = await engine.look(file);
    assert.equal(s.hits.length, 0);
    assert.deepEqual(look.fetched, []);
  } finally { await s.close(); }
});

test('fetch: false refuses a web address before any request', async () => {
  const s = await fx.server({ '/': { body: fx.page({}) } });
  try {
    await assert.rejects(engine.look(`${s.origin}/`, { fetch: false }), { code: 'offline' });
    assert.equal(s.hits.length, 0);
  } finally { await s.close(); }
});

/* --- never inward from a public page ----------------------------------- */

test('a public page cannot send the tool to a private address through its picture', async () => {
  const p = await pair((inner) => ({ '/p': { body: fx.page({ image: `${inner.origin}/secret.png`, icon: `${inner.origin}/secret-icon.png` }) } }), { '/secret.png': { type: 'image/png', body: fx.png(10, 10) }, '/secret-icon.png': { type: 'image/png', body: fx.png(10, 10) } });
  try {
    const look = await engine.look(`${p.front.origin}/p`, { privateOk: false, classify: p.classify });
    assert.equal(p.inner.hits.length, 0, 'the private server was never asked');
    assert.equal(look.image.loaded, false);
    assert.match(look.image.error, /private or local/);
    assert.equal(look.favicon.loaded, false);
  } finally { await p.close(); }
});

test('a public page cannot redirect the tool to a private address', async () => {
  const p = await pair((inner) => ({ '/go': (req, res) => { res.writeHead(302, { location: `${inner.origin}/in` }); res.end(); } }), { '/in': { body: fx.page({}) } });
  try {
    await assert.rejects(engine.look(`${p.front.origin}/go`, { privateOk: false, classify: p.classify }), { code: 'blocked' });
    assert.equal(p.inner.hits.length, 0);
  } finally { await p.close(); }
});

test('a picture that redirects inward is not followed either', async () => {
  const p = await pair((inner) => ({
    '/p': { body: fx.page({ image: '/hop.png' }) },
    '/hop.png': (req, res) => { res.writeHead(302, { location: `${inner.origin}/in.png` }); res.end(); },
  }), { '/in.png': { type: 'image/png', body: fx.png(10, 10) } });
  try {
    const look = await engine.look(`${p.front.origin}/p`, { privateOk: false, classify: p.classify });
    assert.equal(p.inner.hits.length, 0);
    assert.equal(look.image.loaded, false);
  } finally { await p.close(); }
});

test('the check is on the address actually connected to, not only the one written', async () => {
  // "localhost" is a name, so a literal-address check alone would let it through.
  const s = await fx.server({ '/': { body: fx.page({}) } });
  try {
    await assert.rejects(engine.look(`http://localhost:${s.port}/`, { privateOk: false }), { code: 'blocked' });
    assert.equal(s.hits.length, 0);
  } finally { await s.close(); }
});

/** Make some names resolve to 127.0.0.1 for the connection and for the tool's own earlier look. */
function fakeDns(names) {
  const dns = require('node:dns');
  const real = dns.lookup;
  const realP = dns.promises.lookup;
  dns.lookup = (host, options, cb) => (names.includes(host) ? real('127.0.0.1', options, cb) : real(host, options, cb));
  dns.promises.lookup = (host, options) => (names.includes(host) ? realP('127.0.0.1', options) : realP(host, options));
  return () => { dns.lookup = real; dns.promises.lookup = realP; };
}

test('a typed private host does not make every other host and address private-ok: a picture on another name that resolves inward is not fetched', async () => {
  const other = await fx.server({ '/pic.png': { type: 'image/png', body: fx.png(10, 10) } });
  const typed = await fx.server({ '/p': { body: fx.page({ image: `http://other.test:${other.port}/pic.png` }) } });
  const restore = fakeDns(['typed.test', 'other.test']);
  try {
    const look = await engine.look(`http://typed.test:${typed.port}/p`);
    assert.equal(other.hits.length, 0, 'the other private server was never asked');
    assert.equal(look.image.loaded, false);
  } finally { restore(); await typed.close(); await other.close(); }
});

test('a page the person typed on a private address cannot redirect the tool to another private address', async () => {
  const inner = await fx.server({ '/in': { body: fx.page({}) } });
  const typed = await fx.server({ '/go': (req, res) => { res.writeHead(302, { location: `http://127.0.0.1:${inner.port}/in` }); res.end(); } });
  try {
    await assert.rejects(engine.look(`http://127.0.0.1:${typed.port}/go`), { code: 'blocked' });
    assert.equal(inner.hits.length, 0);
  } finally { await typed.close(); await inner.close(); }
});

test('a picture url written as a private address is not fetched, even from a page typed on a private host', async () => {
  const inner = await fx.server({ '/pic.png': { type: 'image/png', body: fx.png(10, 10) } });
  const typed = await fx.server({ '/p': { body: fx.page({ image: `http://127.0.0.1:${inner.port}/pic.png` }) } });
  try {
    const look = await engine.look(`http://127.0.0.1:${typed.port}/p`);
    assert.equal(inner.hits.length, 0);
    assert.equal(look.image.loaded, false);
  } finally { await typed.close(); await inner.close(); }
});

test('a host that answers public the first time and private after is stopped at the connection, for every request', async () => {
  const typed = await fx.server({ '/p': { body: fx.page({ image: '/pic.png' }) }, '/pic.png': { type: 'image/png', body: fx.png(10, 10) } });
  const restore = fakeDns(['rebind.test']);
  let calls = 0;
  const classify = () => calls++ > 0; // the first answer looks public, every later one private
  try {
    const look = await engine.look(`http://rebind.test:${typed.port}/p`, { classify }).catch((e) => e);
    assert.ok(look.code === 'blocked' || (look.image && look.image.loaded === false), 'a later connection is refused, not trusted from the first answer');
    assert.ok(!typed.hits.some((h) => /pic\.png/.test(h.url || h.path || JSON.stringify(h))), 'the picture was never fetched');
  } finally { restore(); await typed.close(); }
});

test('a page the person typed on a private address may use private pictures: they asked', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: '/c.png' }) }, '/c.png': { type: 'image/png', body: fx.png(600, 315) } });
  try {
    const look = await engine.look(`${s.origin}/p`);
    assert.equal(look.image.loaded, true);
  } finally { await s.close(); }
});

test('a redirect to file:// is refused, and a redirect loop stops', async () => {
  const s = await fx.server({
    '/f': (req, res) => { res.writeHead(302, { location: 'file:///etc/passwd' }); res.end(); },
    '/loop': (req, res) => { res.writeHead(302, { location: '/loop' }); res.end(); },
  });
  try {
    await assert.rejects(engine.look(`${s.origin}/f`), { code: 'blocked' });
    await assert.rejects(engine.look(`${s.origin}/loop`), { code: 'fetch-failed', message: /redirect/i });
    assert.ok(s.hits.length <= net.MAX_REDIRECTS + 3, 'a loop is not asked again as another crawler');
  } finally { await s.close(); }
});

/* --- limits ------------------------------------------------------------ */

test('a page past the size cap is cut off, flagged, and not read to the end', async () => {
  let sent = 0;
  const s = await fx.server({ '/big': (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.write('<html><head><title>Big</title>');
    const filler = Buffer.alloc(64 * 1024, 0x20);
    let paused = false; res.on('drain', () => { paused = false; });
    const t = setInterval(() => { if (paused) return; sent += filler.length; if (!res.write(filler)) paused = true; if (sent > 40 * 1024 * 1024) { clearInterval(t); res.end(); } }, 1);
    res.on('close', () => clearInterval(t));
  } });
  try {
    const look = await engine.look(`${s.origin}/big`, { maxPage: 256 * 1024 });
    assert.equal(look.source.truncated, true);
    assert.equal(look.meta.title, 'Big');
    assert.ok(look.warnings.some((w) => w.id === 'page-truncated'));
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(sent < 8 * 1024 * 1024, `it hung up early (${sent} bytes sent)`);
  } finally { await s.close(); }
});

test('reading stops at the end of the head, so a huge body is never fetched', async () => {
  let sent = 0;
  const s = await fx.server({ '/p': (req, res) => {
    res.writeHead(200, { 'content-type': 'text/html' });
    res.write('<html><head><title>Early</title></head><body>');
    const filler = Buffer.alloc(64 * 1024, 0x61);
    let paused = false; res.on('drain', () => { paused = false; });
    const t = setInterval(() => { if (paused) return; sent += filler.length; if (!res.write(filler)) paused = true; if (sent > 40 * 1024 * 1024) { clearInterval(t); res.end(); } }, 1);
    res.on('close', () => clearInterval(t));
  } });
  try {
    const look = await engine.look(`${s.origin}/p`);
    assert.equal(look.meta.title, 'Early');
    assert.equal(look.source.truncated, false);
    await new Promise((r) => setTimeout(r, 100));
    assert.ok(sent < 8 * 1024 * 1024);
  } finally { await s.close(); }
});

test('a picture past the cap is not kept, though its size is still read and its weight reported', async () => {
  const big = fx.png(1200, 630, { pad: 3 * 1024 * 1024 });
  const s = await fx.server({ '/p': { body: fx.page({ image: '/big.png' }) }, '/big.png': { type: 'image/png', body: big } });
  try {
    const look = await engine.look(`${s.origin}/p`, { keepImage: true, maxImage: 1024 * 1024 });
    assert.equal(look.image.data, null, 'dropped, not kept');
    assert.equal(look.image.bytes, big.length, 'the real weight is still reported');
    assert.equal(look.image.width, 1200);
  } finally { await s.close(); }
});

test('a gzip bomb is capped on what it expands to, not what was sent', async () => {
  const zlib = require('node:zlib');
  const bomb = zlib.gzipSync(Buffer.alloc(64 * 1024 * 1024, 0x20), { level: 9 });
  const s = await fx.server({ '/z': { body: bomb, type: 'text/html', headers: { 'content-encoding': 'gzip' } } });
  try {
    const started = process.memoryUsage().rss;
    const look = await engine.look(`${s.origin}/z`, { maxPage: 512 * 1024 }).catch((e) => e);
    // Either the cut-off page is read (nothing in it) or it is refused; it must not be held in full.
    assert.ok(process.memoryUsage().rss - started < 48 * 1024 * 1024, 'memory stayed small');
    if (!(look instanceof Error)) assert.equal(look.source.truncated, true);
  } finally { await s.close(); }
});

test('a request that never answers stops at the time limit', async () => {
  const s = await fx.server({ '/slow': { body: fx.page({}), delayMs: 4000 } });
  try {
    const started = Date.now();
    await assert.rejects(engine.look(`${s.origin}/slow`, { requestMs: 300 }), { code: 'fetch-failed', message: /too long/ });
    assert.ok(Date.now() - started < 2500);
  } finally { await s.close(); }
});

test('the whole look has a time limit too', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: '/slow.png' }) }, '/slow.png': { type: 'image/png', body: fx.png(10, 10), delayMs: 4000 } });
  try {
    const started = Date.now();
    await assert.rejects(engine.look(`${s.origin}/p`, { wholeMs: 400 }), { code: 'fetch-failed' });
    assert.ok(Date.now() - started < 2500);
  } finally { await s.close(); }
});

/* --- files ------------------------------------------------------------- */

function folderWithCanary(name) {
  const root = path.join(dir, name);
  const site = path.join(root, 'site');
  fs.mkdirSync(site, { recursive: true });
  fs.writeFileSync(path.join(root, 'secret.png'), fx.png(500, 500, { rgb: [1, 2, 3] }));
  fs.writeFileSync(path.join(root, 'secret.txt'), 'SECRET-TEXT');
  return { root, site };
}

test('a local page cannot make the tool read outside its own folder', async () => {
  const { root, site } = folderWithCanary('outside');
  const tries = {
    parent: '../secret.png',
    deeper: 'a/../../secret.png',
    absolute: path.join(root, 'secret.png'),
    fileUrl: `file://${path.join(root, 'secret.png')}`,
    encoded: '..%2Fsecret.png',
  };
  for (const [name, ref] of Object.entries(tries)) {
    fs.writeFileSync(path.join(site, `${name}.html`), fx.page({ image: ref }));
    const look = await engine.look(path.join(site, `${name}.html`), { keepImage: true });
    assert.equal(look.image, null, `${name}: nothing was read`);
    assert.ok(look.warnings.some((w) => w.id === 'image-outside-folder'), name);
  }
});

test('a link inside the folder that points outside is not followed', { skip: process.platform === 'win32' }, async () => {
  const { root, site } = folderWithCanary('linked');
  fs.symlinkSync(path.join(root, 'secret.png'), path.join(site, 'card.png'));
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: 'card.png' }));
  const look = await engine.look(path.join(site, 'index.html'), { keepImage: true });
  assert.equal(look.image, null);
  assert.ok(look.warnings.some((w) => w.id === 'image-outside-folder'));
});

test('a file that is not a picture is never put into a card, whatever it is called', async () => {
  const { site } = folderWithCanary('notpic');
  fs.copyFileSync(path.join(site, '..', 'secret.txt'), path.join(site, 'card.png'));
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: 'card.png' }));
  const look = await engine.look(path.join(site, 'index.html'), { keepImage: true });
  const out = await engine.exportCards(look, path.join(dir, 'notpic-out'), { format: 'svg' });
  for (const f of out.files) assert.ok(!fs.readFileSync(f.file, 'utf8').includes('U0VDUkVU'), 'SECRET in base64 is nowhere');
});

test('an export writes only into the folder it was given, and only the cards', async () => {
  const { site } = folderWithCanary('exp');
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: null }));
  const look = await engine.look(path.join(site, 'index.html'));
  const out = path.join(dir, 'exp-out');
  const before = fs.readdirSync(site).sort();
  await engine.exportCards(look, out, { format: 'svg' });
  assert.deepEqual(fs.readdirSync(site).sort(), before, 'the page\'s own folder is untouched');
  assert.ok(fs.readdirSync(out).every((n) => /^[a-z]+-(light|dark)\.svg$/.test(n)));
});

test('looking at a page writes nothing anywhere', async () => {
  const { site } = folderWithCanary('readonly');
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ image: null }));
  const snapshot = () => fs.readdirSync(path.join(dir, 'readonly'), { recursive: true }).sort().join('|');
  const tmp = fs.readdirSync(os.tmpdir()).filter((n) => /justpeek/.test(n)).length;
  const before = snapshot();
  await engine.look(path.join(site, 'index.html'));
  assert.equal(snapshot(), before);
  assert.equal(fs.readdirSync(os.tmpdir()).filter((n) => /justpeek/.test(n)).length, tmp);
});

/* --- what goes into a card --------------------------------------------- */

test('hostile text cannot break out of the SVG', async () => {
  const evil = '</text><script>alert(1)</script><image href="https://evil.test/x.png"/>"&\'';
  const m = plan.parseHead(`<title>${evil.replace(/</g, '&lt;')}</title><meta property="og:title" content="${evil.replace(/</g, '&lt;').replace(/"/g, '&quot;')}"><meta property="og:description" content="${'x<'.repeat(5)}">`);
  const cs = plan.buildCards(m, { url: 'https://x.test/', dark: 'light' });
  for (const c of cs) {
    const { svg } = cards.cardSvg(c, {});
    assert.ok(!/<script/i.test(svg), c.key);
    assert.ok(!/evil\.test/.test(svg.replace(/&quot;|&amp;|&lt;|&gt;/g, '')) || !/<image[^>]*evil/.test(svg), c.key);
    assert.ok(!/<image[^>]*href="https?:/.test(svg), 'no remote picture can be drawn');
    // Well formed enough that every tag opened is closed.
    assert.equal((svg.match(/<text /g) || []).length, (svg.match(/<\/text>/g) || []).length, c.key);
  }
});

test('a card draws with no site name, no address and no title', () => {
  const cs = plan.buildCards(plan.parseHead(''), { dark: 'light', image: { loaded: true, width: 1200, height: 630 } });
  for (const c of cs) assert.doesNotThrow(() => cards.cardSvg(c, {}), c.key);
});

test('no card carries a platform logo or brand art, and each says it is a preview', () => {
  const m = plan.parseHead(fx.page({}));
  for (const c of plan.buildCards(m, { url: 'https://x.test/', image: { loaded: true, width: 1200, height: 630 } })) {
    const { svg } = cards.cardSvg(c, {});
    assert.ok(!/<image/.test(svg), 'no picture but the page\'s own');
    assert.ok(!/<path/.test(svg), 'no drawn marks');
    assert.match(svg, /a preview, drawn by Just Peek/);
  }
});

test('the page\'s own picture is the only <image> a card may hold', () => {
  const m = plan.parseHead(fx.page({}));
  const card = plan.buildCards(m, { platforms: ['facebook'], dark: 'light', url: 'https://x.test/', image: { loaded: true, width: 1200, height: 630 } })[0];
  const { svg } = cards.cardSvg(card, { image: 'data:image/png;base64,AAAA' });
  assert.equal((svg.match(/<image /g) || []).length, 1);
});

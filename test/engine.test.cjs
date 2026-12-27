'use strict';

/*
 * The engine on generated pages, pictures and a server on 127.0.0.1. Nothing
 * here reaches the internet.   node test/engine.test.cjs
 */

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const engine = require('../src/engine.cjs');
const fx = require('./fixtures.cjs');

const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-engine-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function site(name, files) {
  const root = path.join(dir, name);
  fs.mkdirSync(root, { recursive: true });
  for (const [file, data] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), data);
  }
  return root;
}

test('readImageInfo reads the size of every format from its header', () => {
  assert.deepEqual(engine.readImageInfo(fx.png(1200, 630)), { format: 'png', width: 1200, height: 630 });
  assert.deepEqual(engine.readImageInfo(fx.jpegHeader(640, 480)), { format: 'jpeg', width: 640, height: 480 });
  assert.deepEqual(engine.readImageInfo(fx.gif(32, 16)), { format: 'gif', width: 32, height: 16 });
  assert.deepEqual(engine.readImageInfo(fx.webpLossy(300, 200)), { format: 'webp', width: 300, height: 200 });
  assert.deepEqual(engine.readImageInfo(fx.webpExtended(1200, 630)), { format: 'webp', width: 1200, height: 630 });
  assert.deepEqual(engine.readImageInfo(fx.svg(100, 50)), { format: 'svg', width: 100, height: 50 });
  assert.deepEqual(engine.readImageInfo(Buffer.from('<svg viewBox="0 0 24 12" xmlns="http://www.w3.org/2000/svg"></svg>')), { format: 'svg', width: 24, height: 12 });
  const avif = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypavif'), Buffer.alloc(8), Buffer.from('ispe'), Buffer.alloc(4), Buffer.from([0, 0, 4, 176, 0, 0, 2, 118])]);
  assert.deepEqual(engine.readImageInfo(avif), { format: 'avif', width: 1200, height: 630 });
  for (const junk of [Buffer.alloc(0), Buffer.from('hello world, not a picture'), Buffer.from('<!doctype html><html></html>'), Buffer.from([0xff, 0xd8, 0xff]), null, 'text']) {
    assert.equal(engine.readImageInfo(junk), null);
  }
});

test('a local page with its picture beside it works offline and draws every card', async () => {
  const root = site('local', { 'index.html': fx.page({ image: 'img/card.png', icon: 'icon.png', title: 'Local page' }), 'img/card.png': fx.png(1200, 630), 'icon.png': fx.png(64, 64) });
  const look = await engine.look(path.join(root, 'index.html'), { keepImage: true });
  assert.equal(look.schema, 'justpeek.look/1');
  assert.equal(look.source.kind, 'file');
  assert.deepEqual(look.fetched, [], 'a local file fetches nothing');
  assert.equal(look.image.loaded, true);
  assert.equal(look.image.width, 1200);
  assert.ok(Buffer.isBuffer(look.image.data));
  assert.equal(look.favicon.loaded, true);
  assert.equal(look.cards.length, 16);
  assert.ok(look.cards.every((c) => c.layout !== 'text' || c.platform === 'google'));
});

test('without keepImage the picture bytes are not held', async () => {
  const root = site('keep', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(600, 315) });
  const look = await engine.look(path.join(root, 'index.html'));
  assert.equal(look.image.loaded, true);
  assert.equal(look.image.data, null);
});

test('a missing local picture is a warning, not a crash', async () => {
  const root = site('gone', { 'index.html': fx.page({ image: 'nope.png' }) });
  const look = await engine.look(path.join(root, 'index.html'));
  assert.equal(look.image.loaded, false);
  assert.ok(look.warnings.some((w) => w.id === 'image-not-loaded' && w.severity === 'problem'));
  assert.ok(look.warnings.some((w) => w.id === 'image-relative'));
  assert.equal(look.cards.find((c) => c.platform === 'facebook').layout, 'text');
});

test('a local page naming an online picture does not fetch it, and says so', async () => {
  const s = await fx.server({ '/card.png': { type: 'image/png', body: fx.png(1200, 630) } });
  try {
    const root = site('online-image', { 'index.html': fx.page({ image: `${s.origin}/card.png` }) });
    const look = await engine.look(path.join(root, 'index.html'));
    assert.equal(s.hits.length, 0);
    assert.equal(look.image, null);
    assert.ok(look.warnings.some((w) => w.id === 'image-not-checked'));
  } finally { await s.close(); }
});

test('a picture file that is not a picture is not loaded', async () => {
  const root = site('liar', { 'index.html': fx.page({ image: 'card.png' }), 'card.png': 'this is just text' });
  const look = await engine.look(path.join(root, 'index.html'), { keepImage: true });
  assert.equal(look.image.loaded, false);
  assert.equal(look.image.data, null);
});

test('look reports the page it was given when it cannot read it', async () => {
  await assert.rejects(engine.look(path.join(dir, 'missing.html')), { code: 'missing' });
  await assert.rejects(engine.look(dir), { code: 'usage' });
  await assert.rejects(engine.look(''), { code: 'usage' });
  fs.writeFileSync(path.join(dir, 'bin.html'), Buffer.from([0, 1, 2, 3, 0, 0, 0]));
  await assert.rejects(engine.look(path.join(dir, 'bin.html')), { code: 'not-html' });
  fs.writeFileSync(path.join(dir, 'plain.txt'), 'just some words, no markup at all');
  await assert.rejects(engine.look(path.join(dir, 'plain.txt')), { code: 'not-html' });
});

test('an unknown platform is a usage error', async () => {
  const root = site('plat', { 'index.html': fx.page({ image: null }) });
  await assert.rejects(engine.look(path.join(root, 'index.html'), { platforms: ['myspace'] }), { code: 'usage' });
});

test('a web address is read, with its picture and icon, and each fetch is listed', async () => {
  const s = await fx.server({
    '/p': { body: fx.page({ image: '/card.png', icon: '/i.png', title: 'Served' }) },
    '/card.png': { type: 'image/png', body: fx.png(1200, 630) },
    '/i.png': { type: 'image/png', body: fx.png(48, 48) },
  });
  try {
    const look = await engine.look(`${s.origin}/p`, { keepImage: true, as: 'plain' });
    assert.equal(look.source.kind, 'url');
    assert.equal(look.source.status, 200);
    assert.equal(look.meta.title, 'Served');
    assert.equal(look.image.url, `${s.origin}/card.png`);
    assert.equal(look.image.relative, true);
    assert.equal(look.image.width, 1200);
    assert.equal(look.favicon.loaded, true);
    assert.deepEqual(look.fetched.map((f) => f.role), ['page', 'image', 'icon']);
    assert.deepEqual(s.hits.map((h) => h.url), ['/p', '/card.png', '/i.png']);
  } finally { await s.close(); }
});

test('a bare host name gets https, and a failure to connect is fetch-failed', async () => {
  assert.equal(engine.classify('example.com/a').url, 'https://example.com/a');
  assert.equal(engine.classify('http://example.com').type, 'url');
  const s = await fx.server({});
  const origin = s.origin;
  await s.close();
  await assert.rejects(engine.look(`${origin}/`), { code: 'fetch-failed' });
});

test('page answers other than 200, and other kinds of content', async () => {
  const s = await fx.server({
    '/gone': { status: 404, body: 'x' },
    '/png': { type: 'image/png', body: fx.png(10, 10) },
    '/utf8': { body: Buffer.from(fx.page({ title: 'Café – 日本', image: null })), type: 'text/html; charset=utf-8' },
    '/latin': { body: Buffer.concat([Buffer.from('<html><head><title>Caf'), Buffer.from([0xe9]), Buffer.from('</title></head>')]), type: 'text/html; charset=iso-8859-1' },
  });
  try {
    await assert.rejects(engine.look(`${s.origin}/gone`), { code: 'fetch-failed', message: /404/ });
    await assert.rejects(engine.look(`${s.origin}/png`), { code: 'not-html' });
    assert.equal((await engine.look(`${s.origin}/utf8`)).meta.title, 'Café – 日本');
    assert.equal((await engine.look(`${s.origin}/latin`)).meta.title, 'Café');
  } finally { await s.close(); }
});

test('a page that redirects is followed and the redirect is noted', async () => {
  const s = await fx.server({
    '/old': (req, res) => { res.writeHead(301, { location: '/new' }); res.end(); },
    '/new': { body: fx.page({ image: null }) },
  });
  try {
    const look = await engine.look(`${s.origin}/old`);
    assert.equal(look.source.finalUrl, `${s.origin}/new`);
    assert.ok(look.warnings.some((w) => w.id === 'redirected'));
  } finally { await s.close(); }
});

test('an image that 404s or is not a picture is a warning with the reason', async () => {
  const s = await fx.server({
    '/a': { body: fx.page({ image: '/missing.png' }) },
    '/b': { body: fx.page({ image: '/text.png' }) },
    '/text.png': { type: 'image/png', body: 'not really' },
  });
  try {
    const a = await engine.look(`${s.origin}/a`);
    assert.equal(a.image.loaded, false);
    assert.match(a.image.error, /404/);
    const b = await engine.look(`${s.origin}/b`);
    assert.equal(b.image.loaded, false);
    assert.match(b.image.error, /not a picture/);
    assert.ok(b.warnings.some((w) => w.id === 'image-not-loaded'));
  } finally { await s.close(); }
});

test('the weight comes from what the server said, and big pictures are noticed', async () => {
  const big = fx.png(1200, 630, { pad: 6 * 1024 * 1024 });
  const s = await fx.server({ '/p': { body: fx.page({ image: '/big.png' }) }, '/big.png': { type: 'image/png', body: big } });
  try {
    const look = await engine.look(`${s.origin}/p`);
    assert.equal(look.image.bytes, big.length);
    assert.ok(look.warnings.some((w) => w.id === 'image-heavy' && w.platform === 'x'));
  } finally { await s.close(); }
});

test('exportCards writes SVG, one file per card, and never overwrites', async () => {
  const root = site('exp', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(1200, 630) });
  const look = await engine.look(path.join(root, 'index.html'), { keepImage: true, platforms: ['x', 'facebook'] });
  const out = path.join(dir, 'exported');
  const first = await engine.exportCards(look, out, { format: 'svg' });
  assert.deepEqual(first.files.map((f) => path.basename(f.file)).sort(), ['facebook-dark.svg', 'facebook-light.svg', 'x-dark.svg', 'x-light.svg']);
  const marker = path.join(out, 'x-light.svg');
  fs.writeFileSync(marker, 'MINE');
  const second = await engine.exportCards(look, out, { format: 'svg', only: ['x-light'] });
  assert.equal(fs.readFileSync(marker, 'utf8'), 'MINE', 'the file that was there is untouched');
  assert.equal(path.basename(second.files[0].file), 'x-light 2.svg');
  assert.deepEqual(fs.readdirSync(out).filter((n) => n.includes('.part-')), []);
  const svg = fs.readFileSync(path.join(out, 'facebook-light.svg'), 'utf8');
  assert.match(svg, /^<svg /);
  assert.match(svg, /data:image\/png;base64,/, 'the picture is inside the card, so it opens anywhere');
});

test('exportCards makes PNG through the rasteriser it is given, and checks what it returns', async () => {
  const root = site('exp2', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(1200, 630) });
  const look = await engine.look(path.join(root, 'index.html'), { keepImage: true, platforms: ['x'], dark: 'light' });
  const calls = [];
  const good = await engine.exportCards(look, path.join(dir, 'png-good'), { rasterise: async (svg, size) => { calls.push(size); return fx.png(size.width, size.height); } });
  assert.equal(good.files[0].format, 'png');
  assert.equal(good.skipped.length, 0);
  assert.ok(calls[0].width > 0 && calls[0].height > 0);
  const bad = await engine.exportCards(look, path.join(dir, 'png-bad'), { rasterise: async () => Buffer.from('not a png at all') });
  assert.equal(bad.files[0].format, 'svg', 'a rasteriser that hands back rubbish gets SVG instead');
  assert.equal(bad.skipped[0].reason, 'no-rasteriser');
});

test('exportCards refuses a file as the folder and an empty choice', async () => {
  const root = site('exp3', { 'index.html': fx.page({ image: null }) });
  const look = await engine.look(path.join(root, 'index.html'));
  fs.writeFileSync(path.join(dir, 'afile'), 'x');
  await assert.rejects(engine.exportCards(look, path.join(dir, 'afile'), { format: 'svg' }), { code: 'usage' });
  await assert.rejects(engine.exportCards(look, path.join(dir, 'never'), { format: 'svg', only: ['nope-light'] }), { code: 'usage' });
  assert.equal(fs.existsSync(path.join(dir, 'never')), false, 'nothing is created for a request that cannot be met');
});

test('a cancelled look rejects with cancelled and stops its fetch', async () => {
  const s = await fx.server({ '/slow': { body: fx.page({}), delayMs: 5000 } });
  try {
    const ctl = engine.control();
    const started = Date.now();
    const pending = engine.look(`${s.origin}/slow`, { ctl });
    setTimeout(() => ctl.cancel(), 150);
    await assert.rejects(pending, (e) => e.cancelled === true && e.code === 'cancelled');
    assert.ok(Date.now() - started < 3000);
  } finally { await s.close(); }
});

test('progress runs through the stages in order', async () => {
  const root = site('prog', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(600, 315) });
  const stages = [];
  await engine.look(path.join(root, 'index.html'), { onProgress: (p) => { if (!stages.length || stages[stages.length - 1] !== p.stage) stages.push(p.stage); assert.ok(p.fraction >= 0 && p.fraction <= 1); } });
  assert.deepEqual(stages, ['page', 'cards']);
});

test('a picture or icon step is said only when something is asked for', async () => {
  const s = await fx.server({ '/card.png': { type: 'image/png', body: fx.png(1200, 630) } });
  const root = site('said', { 'beside.png': fx.png(1200, 630) });
  const look = async (name, image, opts = {}) => {
    const file = path.join(root, name);
    fs.writeFileSync(file, `<html><head><title>T</title>${image ? `<meta property="og:image" content="${image}"><link rel="icon" href="${image}">` : ''}</head></html>`);
    const said = [];
    await engine.look(file, { ...opts, onProgress: (p) => { if (p.stage === 'image' || p.stage === 'icon') said.push(`${p.stage} ${p.fraction}`); } });
    return said;
  };
  try {
    assert.deepEqual(await look('said-beside.html', 'beside.png'), []);
    assert.deepEqual(await look('said-missing.html', 'gone.png'), []);
    assert.deepEqual(await look('said-none.html', null), []);
    assert.deepEqual(await look('said-online.html', `${s.origin}/card.png`), []);
    assert.deepEqual(await look('said-data.html', 'data:image/png;base64,AAAA'), []);
    assert.deepEqual(await look('said-mapped.html', 'https://example.invalid/card.png', { site: [{ from: 'https://example.invalid', to: s.origin }] }), ['image 0', 'image 1', 'icon 0', 'icon 1']);
    assert.deepEqual(await look('said-folder.html', 'https://example.invalid/beside.png', { site: [{ from: 'https://example.invalid', to: root }] }), []);
  } finally { await s.close(); }
});

test('platforms and the dark choice narrow the cards', async () => {
  const root = site('narrow', { 'index.html': fx.page({ image: null }) });
  const look = await engine.look(path.join(root, 'index.html'), { platforms: ['slack', 'google'], dark: 'dark' });
  assert.deepEqual(look.cards.map((c) => c.key), ['slack-dark', 'google-dark']);
});

test('a local page cannot make the tool touch a network share or any absolute path: refused before any file call', async () => {
  const refs = ['//zzserver/zzshare/x.png', '\\\\zzserver\\zzshare\\x.png', '/zzabsolute/x.png', 'C:\\zzdrive\\x.png', 'C:zzdrive.png', '%5C%5Czzserver%5Czzshare%5Cx.png'];
  for (const ref of refs) {
    const root = site(`share-${refs.indexOf(ref)}`, {
      'index.html': `<!doctype html><html><head><title>T</title><meta property="og:image" content="${ref}"><meta name="twitter:image" content="${ref}"><link rel="icon" href="${ref}"></head><body></body></html>`,
    });
    const touched = [];
    const spied = {};
    for (const name of ['realpathSync', 'existsSync', 'statSync', 'lstatSync', 'openSync', 'accessSync', 'readFileSync']) {
      spied[name] = fs[name];
      const real = fs[name];
      fs[name] = function spy(...args) { touched.push(String(args[0])); return real.apply(this, args); };
      if (real.native) fs[name].native = real.native;
    }
    let look;
    try { look = await engine.look(path.join(root, 'index.html'), { twitterImage: true, platforms: ['x', 'google'] }); }
    finally { for (const [name, real] of Object.entries(spied)) fs[name] = real; }
    const bad = touched.filter((t) => /zzserver|zzshare|zzabsolute|zzdrive/.test(t));
    assert.deepEqual(bad, [], `${ref}: no file call names it`);
    assert.ok(!look.image || look.image.loaded === false, `${ref}: no picture was read`);
    assert.ok(!look.favicon || !look.favicon.loaded, `${ref}: no icon was read`);
  }
});

test('a relative picture beside the page is still read', async () => {
  const root = site('share-ok', { 'index.html': fx.page({ image: 'img/c.png', icon: 'i.png' }), 'img/c.png': fx.png(1200, 630), 'i.png': fx.png(32, 32) });
  const look = await engine.look(path.join(root, 'index.html'), { platforms: ['x'] });
  assert.equal(look.image.loaded, true);
  assert.equal(look.favicon.loaded, true);
});

test('the icon checked is the icon shown: an apple-touch-icon listed first does not stand in for the icon', async () => {
  const links = '<link rel="apple-touch-icon" href="touch.png"><link rel="icon" href="fav.png">';
  const head = (tags) => `<!doctype html><html><head><title>T</title>${tags}</head><body></body></html>`;
  const only = site('fav-touch-only', { 'index.html': head(links), 'touch.png': fx.png(180, 180) });
  const a = await engine.look(path.join(only, 'index.html'), { platforms: ['google'] });
  assert.equal(a.meta.favicon, 'fav.png');
  assert.equal(a.favicon.loaded, false, 'fav.png is missing, so the icon is not loaded, whatever the touch icon is');
  const w = a.warnings.find((x) => x.id === 'favicon-not-loaded');
  assert.ok(w && w.where === 'fav.png', 'and the warning names the file that was checked');
  const both = site('fav-touch-fav', { 'index.html': head(links), 'fav.png': fx.png(32, 32) });
  const b = await engine.look(path.join(both, 'index.html'), { platforms: ['google'] });
  assert.equal(b.favicon.loaded, true, 'a missing touch icon is not blamed on the icon');
  assert.ok(!b.warnings.some((x) => x.id === 'favicon-not-loaded'));
});

test('saving works on a disk that cannot make hard links, and still overwrites nothing', async () => {
  const root = site('exp-nolink', { 'index.html': fx.page({ image: 'c.png' }), 'c.png': fx.png(1200, 630) });
  const look = await engine.look(path.join(root, 'index.html'), { keepImage: true, platforms: ['x'] });
  const realLink = fs.linkSync;
  try {
    for (const code of ['EPERM', 'ENOSYS', 'EOPNOTSUPP', 'ENOTSUP', 'EXDEV', 'EWHATEVER']) {
      fs.linkSync = () => { throw Object.assign(new Error('no links here'), { code }); };
      const out = path.join(dir, `nolink-${code}`);
      fs.mkdirSync(out);
      fs.writeFileSync(path.join(out, 'x-light.svg'), 'MINE');
      const r = await engine.exportCards(look, out, { format: 'svg' });
      assert.equal(fs.readFileSync(path.join(out, 'x-light.svg'), 'utf8'), 'MINE', `${code}: the file that was there is untouched`);
      assert.deepEqual(r.files.map((f) => path.basename(f.file)).sort(), ['x-dark.svg', 'x-light 2.svg'], code);
      assert.match(fs.readFileSync(path.join(out, 'x-light 2.svg'), 'utf8'), /^<svg /);
      assert.deepEqual(fs.readdirSync(out).filter((n) => n.includes('.part-')), [], `${code}: no part file is left`);
    }
  } finally { fs.linkSync = realLink; }
});

test('an online picture a local page names is given its full address and said to be unchecked, never to have failed', async () => {
  const root = site('no-scheme', { 'index.html': fx.page({ image: '//example.invalid/p.png' }) });
  const look = await engine.look(path.join(root, 'index.html'));
  assert.deepEqual(look.fetched, []);
  const ids = look.warnings.map((w) => w.id);
  assert.ok(ids.includes('image-not-checked'), ids.join());
  assert.ok(!ids.includes('image-not-loaded'), ids.join());
});

test('a password or token in an address is asked with and never repeated', async () => {
  const routes = {};
  const s = await fx.server(routes);
  try {
    routes['/p'] = { body: fx.page({ image: `http://bob:secretpw@127.0.0.1:${s.port}/c.png`, url: `${s.origin}/q?token=tok123`, canonical: null }) };
    const names = [];
    const look = await engine.look(`${s.origin}/p?password=hunter2`, { onProgress: (p) => names.push(p.name) });
    assert.ok(s.hits.every((h) => h.url === '/p?password=hunter2'), 'the page is asked for with the real one');
    const out = JSON.stringify([look, engine.reword(look).warnings, names]);
    for (const secret of ['secretpw', 'hunter2', 'tok123']) assert.ok(!out.includes(secret), secret);
    assert.match(look.image.url, /^http:\/\/\*\*\*@127\.0\.0\.1:\d+\/c\.png$/);
    assert.ok(!engine.folderNameFor(`${s.origin}/p?password=hunter2`).includes('hunter2'));
  } finally { await s.close(); }
});

test('a picture stored sideways is measured the way it is shown', () => {
  // A JPEG with an Exif orientation in either byte order, and an AVIF with a rotation.
  const jpeg = (o, le) => {
    const t = Buffer.alloc(26);
    t.write(le ? 'II' : 'MM', 0);
    const u16 = (v, at) => (le ? t.writeUInt16LE(v, at) : t.writeUInt16BE(v, at));
    const u32 = (v, at) => (le ? t.writeUInt32LE(v, at) : t.writeUInt32BE(v, at));
    u16(42, 2); u32(8, 4); u16(1, 8); u16(0x112, 10); u16(3, 12); u32(1, 14); u16(o, 18);
    const body = Buffer.concat([Buffer.from('Exif\0\0'), t]);
    const plain = fx.jpegHeader(1600, 900);
    return Buffer.concat([plain.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, body.length + 2]), body, plain.subarray(2)]);
  };
  const size = (b) => { const i = engine.readImageInfo(b); return [i.width, i.height]; };
  for (const le of [false, true]) {
    for (const o of [1, 2, 3, 4]) assert.deepEqual(size(jpeg(o, le)), [1600, 900], `orientation ${o}`);
    for (const o of [5, 6, 7, 8]) assert.deepEqual(size(jpeg(o, le)), [900, 1600], `orientation ${o}`);
  }
  const u32 = (...n) => Buffer.concat(n.map((v) => { const b = Buffer.alloc(4); b.writeUInt32BE(v); return b; }));
  const box = (type, data) => Buffer.concat([u32(data.length + 8), Buffer.from(type), data]);
  const avif = (turn) => Buffer.concat([box('ftyp', Buffer.from('avif\0\0\0\0avif')), box('ispe', u32(0, 800, 400)), box('irot', Buffer.from([turn]))]);
  assert.deepEqual([0, 1, 2, 3].map((t) => size(avif(t))), [[800, 400], [400, 800], [800, 400], [400, 800]]);
});

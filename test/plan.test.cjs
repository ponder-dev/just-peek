'use strict';

/*
 * The decisions, with no disk and no network: reading tags, choosing text,
 * cutting it, deciding crops, finding warnings.   node test/plan.test.cjs
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const plan = require('../src/plan.js');
const { page } = require('./fixtures.cjs');

const ids = (ws) => ws.map((w) => `${w.id}${w.platform ? ':' + w.platform : ''}`);
const loaded = (w, h, extra = {}) => ({ loaded: true, width: w, height: h, bytes: 100000, format: 'png', ...extra });

test('parseHead reads the tags, decodes entities and resolves addresses', () => {
  const html = page({ title: 'Fish &amp; Chips', description: 'It&#39;s &quot;good&quot;', image: '/img/c.png', icon: '/f.ico', url: 'https://x.test/a' });
  const m = plan.parseHead(html, { base: 'https://x.test/a/b' });
  assert.equal(m.title, 'Fish & Chips');
  assert.equal(m.og.description, 'It\'s "good"');
  assert.equal(m.og.image, '/img/c.png', 'kept as written; resolving is imageRef\'s job');
  assert.equal(m.favicon, 'https://x.test/f.ico');
  assert.equal(m.canonical, 'https://example.com/page');
  assert.equal(m.lang, 'en');
  assert.ok(m.tagsFound.includes('og:image') && m.tagsFound.includes('twitter:card'));
});

test('every named HTML entity is decoded, and numeric ones too, before any width is worked out', () => {
  const m = plan.parseHead('<head><title>Caf&eacute; Fran&ccedil;ais &ndash; Gr&uuml;&szlig;e</title><meta property="og:description" content="I &hearts; caf&#233; &#xE9; &#x1F600; &Eacute;t&eacute; &NotEqualTilde; &notanentity; &amp;lt;"></head>');
  assert.equal(m.title, 'Café Français – Grüße');
  assert.equal(m.og.description, 'I ♥ café é 😀 Été \u2242\u0338 &notanentity; &lt;');
  // The width maths sees the letters, not the eight characters of the name.
  const built = plan.buildCards(m, { image: null, url: 'https://x.test/', platforms: ['slack'], dark: 'light' });
  assert.ok(built[0].title.lines.join(' ').includes('Café'));
  assert.ok(!built[0].title.lines.join(' ').includes('&eacute;'));
  assert.equal(plan.decodeEntities('&AMP; &amp; &Amp;'), '& & &Amp;', 'names are case sensitive, as in a browser');
  assert.equal(plan.decodeEntities('a&#0;b&#xD800;c&#x110000;d&#65;'), 'abcdA', 'an impossible number is dropped');
});

test('parseHead survives bad HTML and never throws', () => {
  for (const html of ['', null, undefined, '<', '<meta', '<meta property="og:title" content="no close', '<title>open', '\u0000\u0001<head><meta content=x>', '<!-- <meta property="og:title" content="hidden"> -->', 'a'.repeat(100000)]) {
    assert.doesNotThrow(() => plan.parseHead(html));
  }
  const m = plan.parseHead('<!-- <meta property="og:title" content="hidden"> --><title>t</title>');
  assert.equal(m.og.title, null, 'a commented tag is not a tag');
});

test('a > inside a quoted value does not end the tag', () => {
  const m = plan.parseHead('<head><title>A > B</title><meta property="og:title" content="Fish > chips"><meta property="og:description" content=\'Fish > chips, "fresh"\'><meta property="og:image" content="https://x.test/a>b.png"><meta name="twitter:card" content="summary"><link rel="icon" href="/f>.ico"></head>');
  assert.equal(m.title, 'A > B');
  assert.equal(m.og.title, 'Fish > chips');
  assert.equal(m.og.description, 'Fish > chips, "fresh"');
  assert.equal(m.og.image, 'https://x.test/a>b.png');
  assert.equal(m.twitter.card, 'summary', 'the tag after it is still read');
  assert.equal(m.icons[0].declared, '/f>.ico');
  assert.ok(!plan.findWarnings(m, { platforms: ['x'], source: 'file' }).some((w) => w.id === 'no-og-description' || w.id === 'no-description'));
});

test('parseHead reads tags in the body too (a streamed head), but never from a script, a comment, a template or a drawing', () => {
  const html = '<head><title>Real</title><script>var s = \'<meta property="og:title" content="from script">\'</script></head><body><meta property="og:image" content="/late.png"><svg><title>A drawing</title></svg><template><meta property="og:description" content="in a template"></template></body>';
  const m = plan.parseHead(html);
  assert.equal(m.title, 'Real');
  assert.equal(m.og.title, null, 'a script is not a tag');
  assert.equal(m.og.description, null, 'a template is not shown');
  assert.equal(m.og.image, '/late.png', 'a tag that came in the body is read');
  assert.deepEqual(m.tagsInBody, ['og:image'], 'and said to be from the body');
  const next = plan.parseHead('<html><head><meta charset="utf-8"></head><body><div hidden><!--$--><title>Streamed title</title><meta name="description" content="Streamed description"/><meta property="og:image" content="https://x.test/o.png"/><link rel="icon" href="/i.ico"/><!--/$--></div><svg><title>Logo</title></svg></body></html>', { base: 'https://x.test/p' });
  assert.equal(next.title, 'Streamed title', 'a title streamed into the body is the title, and an svg title is not');
  assert.equal(next.description, 'Streamed description');
  assert.equal(next.favicon, 'https://x.test/i.ico');
  assert.ok(next.tagsInBody.includes('title') && next.tagsInBody.includes('og:image'));
  assert.ok(plan.findWarnings(next, { platforms: ['facebook'], source: 'url' }).some((w) => w.id === 'tags-in-body'));
  // The head wins where a tag is in both.
  assert.equal(plan.parseHead('<head><title>Head</title></head><body><title>Body</title></body>').title, 'Head');
});

test('parseHead takes the first of a repeated tag, reads single quotes and unquoted values', () => {
  const m = plan.parseHead("<meta property='og:title' content='One'><meta property=og:title content=Two><meta name=twitter:card content=summary>");
  assert.equal(m.og.title, 'One');
  assert.equal(m.twitter.card, 'summary');
});

test('resolveUrl only ever gives http and https', () => {
  assert.equal(plan.resolveUrl('/a.png', 'https://x.test/p/q'), 'https://x.test/a.png');
  assert.equal(plan.resolveUrl('//cdn.test/a.png', 'https://x.test/'), 'https://cdn.test/a.png');
  assert.equal(plan.resolveUrl('a.png', 'https://x.test/p/q'), 'https://x.test/p/a.png');
  for (const bad of ['javascript:alert(1)', 'data:image/png;base64,AAAA', 'file:///etc/passwd', 'ftp://x/y', '', null, 'a.png']) {
    assert.equal(plan.resolveUrl(bad, bad === 'a.png' ? null : 'https://x.test/'), null, String(bad));
  }
});

test('imageRef flags a relative address and prefers twitter:image for X only', () => {
  const m = plan.parseHead(page({ image: 'og.png', extra: '<meta name="twitter:image" content="https://x.test/tw.png">' }));
  const og = plan.imageRef(m, 'https://x.test/dir/page', 'og');
  assert.equal(og.relative, true);
  assert.equal(og.url, 'https://x.test/dir/og.png');
  const tw = plan.imageRef(m, 'https://x.test/dir/page', 'twitter');
  assert.equal(tw.source, 'twitter:image');
  assert.equal(tw.relative, false);
  assert.equal(plan.imageRef(plan.parseHead(page({ image: null })), 'https://x.test/'), null);
});

test('fitText cuts after the line limit and says where', () => {
  const text = 'one two three four five six seven eight nine ten eleven twelve';
  const r = plan.fitText(text, { widthPx: 120, fontPx: 14, maxLines: 2 });
  assert.equal(r.cut, true);
  assert.equal(r.lines.length, 2);
  assert.ok(r.lines[1].endsWith('…'));
  assert.ok(text.startsWith(r.shown), 'shown is a prefix of the original');
  assert.equal(r.cutAt, r.shown.length);
  const fits = plan.fitText('short', { widthPx: 300, fontPx: 14, maxLines: 2 });
  assert.deepEqual(fits, { lines: ['short'], cut: false, shown: 'short', cutAt: null });
  assert.deepEqual(plan.fitText('', { widthPx: 100 }).lines, []);
});

test('fitText breaks a word wider than the line, and keeps every line within the width', () => {
  const r = plan.fitText('x'.repeat(200), { widthPx: 100, fontPx: 14, maxLines: 3 });
  assert.equal(r.cut, true);
  for (const line of r.lines) assert.ok(plan.textWidth(line, 14, false) <= 100 + 14, line);
});

test('X cuts a long title and description at its documented lengths', () => {
  const m = plan.parseHead(page({ title: 'T'.repeat(90), description: 'd '.repeat(150) }));
  const cards = plan.buildCards(m, { image: null, url: 'https://x.test/', platforms: ['x'], dark: 'light' });
  assert.equal(cards.length, 1);
  assert.equal(cards[0].title.cut, true);
  assert.equal(cards[0].title.cutAt <= 70, true);
  assert.equal(cards[0].description.cut, true);
});

test('which tag each platform reads', () => {
  const m = plan.parseHead('<title>Plain</title><meta property="og:title" content="OG"><meta name="twitter:title" content="TW"><meta name="description" content="meta d"><meta property="og:description" content="og d">');
  const by = (id) => plan.buildCards(m, { platforms: [id], dark: 'light', url: 'https://x.test/' })[0];
  assert.equal(by('x').title.text, 'TW');
  assert.equal(by('facebook').title.text, 'OG');
  assert.equal(by('google').title.text, 'Plain');
  assert.equal(by('google').description.text, 'meta d');
  assert.equal(by('facebook').description.text, 'og d');
  assert.equal(by('imessage').description, null, 'iMessage shows no description');
  assert.equal(by('linkedin').description.text, 'og d', 'LinkedIn shows og:description');
});

test('the layout follows the picture: large, small, or none', () => {
  const m = plan.parseHead(page({}));
  const layout = (id, img) => plan.buildCards(m, { platforms: [id], dark: 'light', url: 'https://x.test/', image: img })[0].layout;
  assert.equal(layout('facebook', loaded(1200, 630)), 'large');
  assert.equal(layout('facebook', loaded(400, 400)), 'small');
  assert.equal(layout('facebook', loaded(100, 100)), 'text');
  assert.equal(layout('x', loaded(1200, 600)), 'large');
  assert.equal(layout('x', loaded(200, 157)), 'small');
  assert.equal(layout('x', null), 'text');
  assert.equal(layout('x', { loaded: false }), 'text');
  assert.equal(layout('google', null), 'result');
  const summary = plan.parseHead(page({ card: 'summary' }));
  assert.equal(plan.buildCards(summary, { platforms: ['x'], dark: 'light', image: loaded(1200, 630), url: 'https://x.test/' })[0].layout, 'small');
});

test('crop: a square picture loses half of itself on X and a 1.91:1 one loses nothing on Facebook', () => {
  const m = plan.parseHead(page({}));
  const get = (id, img) => plan.buildCards(m, { platforms: [id], dark: 'light', url: 'https://x.test/', image: img })[0].image;
  assert.equal(get('x', loaded(1000, 1000)).lostPercent, 50);
  assert.equal(get('facebook', loaded(1200, 628)).lostPercent <= 1, true);
  assert.equal(get('facebook', loaded(1200, 630)).scale, 'ok');
  assert.equal(get('facebook', loaded(620, 330)).scale, 'ok');
  assert.equal(get('x', loaded(310, 160)).scale, 'upscaled');
});

test('dark and light cards share their text and cuts', () => {
  const m = plan.parseHead(page({ title: 'w '.repeat(60) }));
  const cards = plan.buildCards(m, { platforms: ['facebook'], url: 'https://x.test/', image: loaded(1200, 630) });
  assert.deepEqual(cards.map((c) => c.key), ['facebook-light', 'facebook-dark']);
  assert.deepEqual(cards[0].title, cards[1].title);
  assert.equal(plan.buildCards(m, { platforms: ['facebook'], dark: 'dark', url: 'https://x.test/' }).length, 1);
});

test('every platform has a card, and none names a logo or brand asset', () => {
  assert.deepEqual(plan.PLATFORM_IDS, ['imessage', 'whatsapp', 'discord', 'slack', 'x', 'facebook', 'linkedin', 'google']);
  const m = plan.parseHead(page({}));
  assert.equal(plan.buildCards(m, { url: 'https://x.test/', image: loaded(1200, 630) }).length, 16);
  for (const p of plan.PLATFORMS) assert.ok(!/logo|icon\.svg|brand/i.test(JSON.stringify(p)), p.id);
});

test('a perfect page has no problems or warnings', () => {
  const m = plan.parseHead(page({ icon: '/f.png', title: 'Short title', description: 'A short, clear line.' }));
  const image = loaded(1200, 630);
  const cards = plan.buildCards(m, { image, favicon: { loaded: true }, url: 'https://example.com/page' });
  const ref = plan.imageRef(m, 'https://example.com/page');
  const ws = plan.findWarnings(m, { image, favicon: { loaded: true }, url: 'https://example.com/page', cards, imageRef: ref, source: 'url' });
  assert.deepEqual(ws.filter((w) => w.severity !== 'info'), []);
});

test('every missing tag is named', () => {
  const m = plan.parseHead('<html><head></head></html>');
  const ws = ids(plan.findWarnings(m, { cards: [], source: 'url', url: 'https://x.test/' }));
  for (const id of ['no-title', 'no-description', 'no-og-image', 'no-og-url', 'no-twitter-card:x', 'no-canonical:google', 'no-meta-description:google', 'no-favicon']) assert.ok(ws.includes(id), id);
  const partial = ids(plan.findWarnings(plan.parseHead('<title>T</title><meta name="description" content="d">'), { cards: [], source: 'url' }));
  assert.ok(partial.includes('no-og-title') && partial.includes('no-og-description'));
  assert.ok(!partial.includes('no-title') && !partial.includes('no-meta-description:google'));
});

test('platform filters keep warnings to the platforms asked for', () => {
  const m = plan.parseHead('<title>T</title>');
  const ws = ids(plan.findWarnings(m, { cards: [], source: 'url', platforms: ['facebook'] }));
  assert.ok(!ws.includes('no-twitter-card:x') && !ws.includes('no-canonical:google'));
});

test('picture warnings: none, relative, not loaded, not checked, outside, http', () => {
  const m = plan.parseHead(page({ image: 'c.png' }));
  const ref = plan.imageRef(m, 'https://x.test/');
  assert.ok(ids(plan.findWarnings(m, { cards: [], source: 'url', url: 'https://x.test/', imageRef: ref, image: null })).includes('image-relative'));
  assert.ok(ids(plan.findWarnings(m, { cards: [], source: 'url', imageRef: ref, image: { loaded: false, error: 'The server answered 404.' } })).includes('image-not-loaded'));
  const remote = plan.imageRef(plan.parseHead(page({ image: 'https://x.test/c.png' })), null);
  assert.ok(ids(plan.findWarnings(plan.parseHead(page({})), { cards: [], source: 'file', imageRef: remote, image: null })).includes('image-not-checked'));
  assert.ok(ids(plan.findWarnings(m, { cards: [], source: 'file', imageRef: ref, image: null, imageOutside: true })).includes('image-outside-folder'));
  const http = plan.imageRef(plan.parseHead(page({ image: 'http://x.test/c.png' })), null);
  assert.ok(ids(plan.findWarnings(plan.parseHead(page({})), { cards: [], source: 'url', url: 'https://x.test/', imageRef: http, image: loaded(1200, 630) })).includes('image-http'));
});

test('LinkedIn: a picture the warning says it leaves out is not drawn, and the other way round', () => {
  const m = plan.parseHead(page({}));
  for (const [w, h] of [[300, 100], [401, 50], [199, 400], [1200, 150]]) {
    const image = loaded(w, h);
    const cards = plan.buildCards(m, { image, url: 'https://x.test/', platforms: ['linkedin'], dark: 'light' });
    const warns = plan.findWarnings(m, { cards, image, url: 'https://x.test/', platforms: ['linkedin'], source: 'url', imageRef: plan.imageRef(m, 'https://x.test/') });
    assert.ok(warns.some((x) => x.id === 'image-small'), `${w}x${h} warned`);
    assert.equal(cards[0].layout, 'text', `${w}x${h} is not drawn`);
  }
  const ok = plan.buildCards(m, { image: loaded(300, 300), url: 'https://x.test/', platforms: ['linkedin'], dark: 'light' })[0];
  assert.equal(ok.layout, 'small');
  assert.equal(plan.buildCards(m, { image: loaded(1200, 627), url: 'https://x.test/', platforms: ['linkedin'], dark: 'light' })[0].layout, 'large');
});

test('picture warnings: too small, wrong shape, too heavy, wrong format', () => {
  const m = plan.parseHead(page({}));
  const run = (image, platforms = plan.PLATFORM_IDS) => {
    const cards = plan.buildCards(m, { image, url: 'https://x.test/', platforms, dark: 'light' });
    return plan.findWarnings(m, { cards, image, url: 'https://x.test/', platforms, source: 'url', imageRef: plan.imageRef(m, 'https://x.test/') });
  };
  assert.ok(ids(run(loaded(100, 100))).includes('image-small:facebook'));
  assert.ok(ids(run(loaded(100, 100))).includes('image-small:x'));
  assert.ok(ids(run(loaded(1000, 1000))).includes('image-ratio:x'));
  assert.ok(!ids(run(loaded(1200, 630))).includes('image-ratio:facebook'));
  assert.ok(ids(run(loaded(1200, 630, { bytes: 6 * 1024 * 1024 }))).includes('image-heavy:x'));
  assert.ok(!ids(run(loaded(1200, 630, { bytes: 6 * 1024 * 1024 }))).includes('image-heavy:facebook'), 'Facebook takes 8 MB');
  assert.ok(ids(run(loaded(1200, 630, { bytes: 9 * 1024 * 1024 }))).includes('image-heavy:facebook'));
  const whats = run(loaded(1200, 630, { bytes: 400 * 1024 }), ['whatsapp']).find((w) => w.id === 'image-heavy');
  assert.equal(whats.severity, 'warn', 'WhatsApp\'s limit is reported, not documented, so it is a warning');
  assert.ok(ids(run(loaded(1200, 630, { format: 'svg' }))).includes('image-format'));
  assert.equal(run(loaded(1200, 630, { format: 'svg' })).find((w) => w.id === 'image-format').severity, 'problem');
  assert.equal(run(loaded(1200, 630, { format: 'avif' })).find((w) => w.id === 'image-format').severity, 'warn');
});

test('cut text is reported with where it is cut', () => {
  const m = plan.parseHead(page({ title: 'A title that is going to run on for far too long to fit on a card ' + 'more '.repeat(10) }));
  const cards = plan.buildCards(m, { url: 'https://x.test/', platforms: ['google'], dark: 'both' });
  const ws = plan.findWarnings(m, { cards, url: 'https://x.test/', platforms: ['google'], source: 'url' });
  const cut = ws.filter((w) => w.id === 'title-cut');
  assert.equal(cut.length, 1, 'light and dark are one warning');
  assert.match(cut[0].where, /after character \d+/);
});

test('a missing icon points to the sibling that makes one', () => {
  const w = plan.findWarnings(plan.parseHead('<title>t</title>'), { cards: [], source: 'url' }).find((x) => x.id === 'no-favicon');
  assert.equal(w.family, 'icons');
  assert.ok(!/Just Icons/.test(JSON.stringify(w)), 'the name is the window\'s to show');
});

// Built from parts: addresses written out in a file are not welcome in this repo.
const dotted = (...n) => n.join('.');

test('isPrivateAddress', () => {
  for (const ip of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', dotted(100, 64, 0, 1), '0.0.0.0', '::1', '::', 'fe80::1', 'fc00::1', 'fd12::1', '::ffff:127.0.0.1', '::ffff:7f00:1', '[::1]', 'not-an-ip', '']) assert.equal(plan.isPrivateAddress(ip), true, ip);
  for (const ip of ['8.8.8.8', dotted(93, 184, 216, 34), dotted(172, 32, 0, 1), dotted(172, 15, 0, 1), '2606:4700::1111', '::ffff:8.8.8.8']) assert.equal(plan.isPrivateAddress(ip), false, ip);
});

test('readAddress: one reading of what was typed', () => {
  const kind = (s, exists = false) => plan.readAddress(s, exists).kind;
  const url = (s) => plan.readAddress(s, false).url;
  assert.equal(kind('https://a.test'), 'url');
  assert.equal(url('HTTP://a.test/x'), 'http://a.test/x');
  assert.equal(kind('a.test/x'), 'url');
  assert.equal(url('a.test'), 'https://a.test/');
  assert.equal(url('example.com/a.html'), 'https://example.com/a.html', 'host/path.html is an address');
  assert.equal(url('localhost:8080'), 'http://localhost:8080/');
  assert.equal(url('localhost'), 'http://localhost/');
  assert.equal(url('127.0.0.1:8080/'), 'http://127.0.0.1:8080/');
  assert.equal(url('127.0.0.1:8080/x'), 'http://127.0.0.1:8080/x');
  assert.equal(url('192.168.1.5/page'), 'http://192.168.1.5/page');
  assert.equal(url('[::1]:3000/x'), 'http://[::1]:3000/x');
  for (const name of ['list.txt', 'notes.md', 'page.php', 'page.html', 'a.htm', 'a.xhtml', 'package.json', 'rows.csv', 'LIST.TXT']) {
    assert.equal(kind(name), 'missing', `${name} that is not there is missing, never an address`);
    assert.equal(plan.readAddress(name, false).url, null);
  }
  assert.equal(kind('list.txt', true), 'path', 'a name that exists is a local file');
  assert.equal(kind('/tmp/page.html'), 'missing');
  assert.equal(kind('page'), 'missing');
  for (const s of ['ftp://a.test', 'javascript:alert(1)', 'file:///etc/passwd', 'mailto:someone', 'data:text/html,x']) assert.equal(kind(s), 'other-scheme', s);
  assert.equal(kind(''), 'missing');
});

test('plan.js has no require, so it loads in the window', () => {
  const src = require('node:fs').readFileSync(require.resolve('../src/plan.js'), 'utf8');
  assert.ok(!/require\s*\(/.test(src.replace(/\/\*[\s\S]*?\*\//g, '')));
  const cs = require('node:fs').readFileSync(require.resolve('../src/cards.js'), 'utf8');
  assert.ok(!/require\s*\(/.test(cs.replace(/\/\*[\s\S]*?\*\//g, '')));
});

test('the Slack card keeps its title inside the card, with an ellipsis when it is cut', () => {
  const long = 'This is an extremely long page title that goes on and on well beyond anything a share card could ever show in two lines of text '.repeat(3);
  const m = plan.parseHead(page({ title: long }));
  for (const [image, width] of [[loaded(1200, 630), 440], [loaded(100, 100), 360]]) {
    const card = plan.buildCards(m, { image, url: 'https://x.test/', platforms: ['slack'], dark: 'light' })[0];
    assert.ok(card.title.cut);
    assert.ok(card.title.lines[card.title.lines.length - 1].endsWith('…'));
    for (const l of card.title.lines) assert.ok(plan.textWidth(l, 15, true) <= width, `${l} fits ${width}`);
  }
  const svg = require('../src/cards.js').cardSvg(plan.buildCards(m, { image: loaded(1200, 630), url: 'https://x.test/', platforms: ['slack'], dark: 'light' })[0], {}).svg;
  assert.ok(/font-size="15"[^>]*font-weight="700"/.test(svg), 'drawn at the size it was measured for');
});

test('the image warning does not end in two full stops', () => {
  const m = plan.parseHead(page({}));
  const ref = plan.imageRef(m, 'https://x.test/');
  const w = plan.findWarnings(m, { cards: [], source: 'url', url: 'https://x.test/', imageRef: ref, image: { loaded: false, error: 'The server answered 404.' } }).find((x) => x.id === 'image-not-loaded');
  assert.ok(w.message.endsWith('answered 404.') && !w.message.includes('..'));
});

test('a root-relative icon in a local file is said to be unreadable, not "did not load"', () => {
  const m = plan.parseHead(page({ icon: '/img/favicon.png' }));
  const ws = plan.findWarnings(m, { cards: [], source: 'file', favicon: { attempted: true, loaded: false, error: 'No file there.' }, imageRef: null });
  assert.ok(ids(ws).includes('favicon-root-relative'));
  assert.ok(!ids(ws).includes('favicon-not-loaded'));
});

test('the width a title and a description are fitted to is no wider than the column the card clips them to', () => {
  const cards = require('../src/cards.js');
  const long = 'Notes from the training floor on how a very long title runs on and on and on until it must be cut somewhere';
  const m = plan.parseHead(page({ title: long, description: long + ' ' + long, card: 'summary' }));
  const sizes = [null, loaded(1200, 630), loaded(300, 300)];
  const metas = [m, plan.parseHead(page({ title: long, description: long + ' ' + long}))];
  let n = 0;
  for (const meta of metas) for (const image of sizes) {
    for (const c of plan.buildCards(meta, { image, url: 'https://x.test/', dark: 'light', favicon: { loaded: true } })) {
      if (c.layout === 'result' || (c.platform === 'x' && c.layout === 'large')) continue;
      const { svg } = cards.cardSvg(c, { favicon: c.favicon ? 'data:image/png;base64,AAAA' : null });
      const clip = new RegExp(`<clipPath id="text-${c.key}"><rect x="([\\d.]+)" y="0" width="([\\d.]+)"[^>]*/></clipPath><g clip-path="url\\(#text-${c.key}\\)"><text x="([\\d.]+)"`).exec(svg);
      assert.ok(clip, `${c.key} ${c.layout} has a text column`);
      // The room the text really has: from where its first line starts to the column's right edge.
      const room = Number(clip[1]) + Number(clip[2]) - Number(clip[3]);
      assert.ok(c.title.fit <= room, `${c.key} ${c.layout}: title fitted to ${c.title.fit}, room from where it starts ${room}`);
      if (c.description) assert.ok(c.description.fit <= room, `${c.key} ${c.layout}: description fitted to ${c.description.fit}, room ${room}`);
      n++;
    }
  }
  assert.ok(n > 20);
});

test('every title and description line is drawn at the width the cut was worked out for, whatever font draws it', () => {
  const cards = require('../src/cards.js');
  const long = 'Notes from the training floor on how a very long title runs on and on and on until it must be cut somewhere';
  const metas = [plan.parseHead(page({ title: long, description: long + ' ' + long, card: 'summary' })), plan.parseHead(page({ title: long, description: long + ' ' + long })), plan.parseHead(page({ title: 'Notes from the trails', description: null }))];
  let n = 0;
  for (const meta of metas) for (const image of [null, loaded(1200, 630), loaded(300, 300)]) {
    for (const c of plan.buildCards(meta, { image, url: 'https://x.test/', dark: 'light' })) {
      const { svg } = cards.cardSvg(c, {});
      for (const part of [c.title, c.description]) {
        if (!part) continue;
        assert.equal(part.widths.length, part.lines.length, `${c.key} has a width for each line`);
        part.lines.forEach((line, i) => {
          const esc = cards.esc(line).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          const m = new RegExp(`textLength="([\\d.]+)" lengthAdjust="spacingAndGlyphs"[^>]*>${esc}</text>`).exec(svg);
          assert.ok(m, `${c.key} ${c.layout}: "${line}" is drawn with the width the model gave it`);
          const want = part === c.title && c.platform === 'x' && c.layout === 'large' ? part.widths[i] * 13 / 15 : part.widths[i]; // X draws its title over the picture at 13
          assert.ok(Math.abs(Number(m[1]) - want) < 0.6, `${c.key}: ${m[1]} against ${part.widths[i]}`);
          n++;
        });
      }
      if (c.title.cut && c.layout !== 'result') assert.ok(c.title.lines[c.title.lines.length - 1].endsWith('\u2026') || c.title.lines[c.title.lines.length - 1].endsWith('...'), `${c.key}: the drawn cut carries its ellipsis`);
    }
  }
  assert.ok(n > 40);
});

test('a short title is whole on every card, on a narrow Discord card without a picture too, and the caption is not cut', () => {
  const cards = require('../src/cards.js');
  const meta = plan.parseHead(page({ title: 'Notes from the trails', description: null, image: null }));
  const c = plan.buildCards(meta, { image: null, url: 'https://x.test/', platforms: ['discord'], dark: 'light' })[0];
  assert.equal(c.title.cut, false);
  const { svg, width } = cards.cardSvg(c, { caption: 'Discord, light: a preview, drawn by Just Peek' });
  const col = /<clipPath id="text-discord-light"><rect x="[\d.]+" y="0" width="([\d.]+)"/.exec(svg);
  assert.ok(Number(col[1]) >= c.title.widths[0] + 12, 'the column holds the title with room to spare');
  assert.ok(width >= 24 + [...'Discord, light: a preview, drawn by Just Peek'].length * 11 * 0.6, 'the picture is wide enough for its caption in a wide font');
});

test('on a development server a live og:url for the same path is right; another path is still said', () => {
  const found = (pageUrl, url) => ids(plan.findWarnings(plan.parseHead(page({ url })), { source: 'url', pageUrl, url: pageUrl, cards: [] })).filter((i) => i.startsWith('og-url'));
  for (const here of ['http://localhost:3000/a', 'http://127.0.0.1:8080/a', 'http://192.168.1.5/a', 'http://[::1]:4000/a', 'http://my-mac.local/a', 'http://app.localhost/a']) {
    assert.deepEqual(found(here, 'https://example.com/a'), [], here);
    assert.deepEqual(found(here, 'https://example.com/b'), ['og-url-elsewhere'], here);
  }
  assert.deepEqual(found('http://localhost:3000/a', 'http://localhost:4000/a'), ['og-url-elsewhere'], 'two local addresses are two places');
  assert.deepEqual(found('https://staging.example.org/a', 'https://example.com/a'), ['og-url-elsewhere']);
});

test('a picture too small for the large card on Facebook, LinkedIn or X says so', () => {
  const small = (w, h, extra = {}) => {
    const meta = plan.parseHead(page(extra));
    const ctx = { image: loaded(w, h), dark: 'light', url: 'https://example.com/page' };
    return plan.findWarnings(meta, { ...ctx, cards: plan.buildCards(meta, ctx) }).filter((x) => /too small for the large card/.test(x.message)).map((x) => x.platform);
  };
  assert.deepEqual(small(400, 400), ['facebook', 'linkedin'], '400 square is large on X (300 by 157), small on the other two');
  assert.deepEqual(small(250, 250), ['x', 'facebook', 'linkedin']);
  assert.deepEqual(small(250, 250, { card: 'summary' }), ['facebook', 'linkedin'], 'a page that asks X for the small card is not told off');
  assert.deepEqual(small(1200, 630, { card: null }), [], 'a big picture is not the reason X draws it small');
  assert.deepEqual(small(1200, 630), []);
});

test('number codes 128 to 159 and codes without a semicolon read as a browser reads them', () => {
  const m = plan.parseHead('<head><title>It&#146;s &#147;new&#x94; &#150; &#X80;5 &copy 2020 &copy2021 it&#39s &ampx &nosuch</title><meta property="og:description" content="A &amp B &lt C &#8217"><link rel="canonical" href="https://x.test/?a=1&copy=2&lt3=4&amp=5"></head>');
  assert.equal(m.title, 'It\u2019s \u201cnew\u201d \u2013 \u20ac5 \u00a9 2020 \u00a92021 it\'s &x &nosuch');
  assert.equal(m.og.description, 'A & B < C \u2019');
  assert.equal(m.canonical, 'https://x.test/?a=1&copy=2&lt3=4&amp=5', 'an address keeps its own parameters');
});

test('a stray quote in one tag neither hides the tags after it nor takes their text, as in a browser', () => {
  const og = '<meta property="og:title" content="Real title"><meta property="og:image" content="c.png">';
  for (const stray of ['<meta name="viewport" content="width=device-width, initial-scale=1"">', '<meta name="description" content="Our 12" pizzas">', '<link rel="stylesheet" href="a.css"">', "<meta name=x content='it's'>"]) {
    const m = plan.parseHead(`<head>${stray}${og}</head>`);
    assert.deepEqual([m.title, m.og.title, m.og.image], [null, 'Real title', 'c.png'], stray);
  }
  assert.equal(plan.parseHead('<head><meta property="og:title" content = "a > b"></head>').og.title, 'a > b');
});

'use strict';

/*
 * The share-card fixes the published documentation backs, and the plain "close" label on every place that
 * could not be checked against the real app.   node test/share-fixes.test.cjs
 */

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const plan = require('../src/plan.js');
const switches = require('../src/switches.js');
const { page } = require('./fixtures.cjs');
const cards = require('../src/cards.js');

const loaded = (w, h) => ({ loaded: true, width: w, height: h, bytes: 100000, format: 'png' });
const one = (id, meta, image) => plan.buildCards(meta, { platforms: [id], dark: 'light', url: 'https://x.test/', image })[0];
const LONG = 'A title that is going to run on for far too long to fit on a card ' + 'more '.repeat(30);

test('LinkedIn: a picture under 401 px wide is a thumbnail, 401 and up is the large card', () => {
  const m = plan.parseHead(page({}));
  assert.equal(one('linkedin', m, loaded(400, 300)).layout, 'small');
  assert.equal(one('linkedin', m, loaded(401, 300)).layout, 'large');
});

test('LinkedIn shows og:description', () => {
  const m = plan.parseHead(page({ description: 'What the page is about' }));
  const card = one('linkedin', m, loaded(1200, 627));
  assert.ok(card.description && card.description.text === 'What the page is about');
  assert.ok(plan.platformById('linkedin').reads.includes('og:description'));
  assert.ok(!card.notes.some((n) => /description is not used/.test(n)));
});

test('the cut warnings say "may cut" for Facebook and Google, never "will cut"', () => {
  const m = plan.parseHead(page({ title: LONG, description: LONG }));
  for (const id of ['facebook', 'google']) {
    const cards = plan.buildCards(m, { url: 'https://x.test/', platforms: [id], dark: 'light', image: loaded(1200, 630) });
    const ws = plan.findWarnings(m, { cards, url: 'https://x.test/', platforms: [id], source: 'url' }).filter((w) => /-cut$/.test(w.id));
    assert.ok(ws.length, id);
    for (const w of ws) { assert.match(w.message, /may cut/, id); assert.doesNotMatch(w.message, /will cut/, id); }
  }
});

test('X documents its title and description cut, so it still says "will cut"', () => {
  const m = plan.parseHead(page({ title: LONG }));
  const cards = plan.buildCards(m, { url: 'https://x.test/', platforms: ['x'], dark: 'light' });
  const ws = plan.findWarnings(m, { cards, url: 'https://x.test/', platforms: ['x'], source: 'url' }).filter((w) => w.id === 'title-cut');
  assert.match(ws[0].message, /will cut/);
});

test('X reads twitter:image first: fetching it is the default, and off only when asked', () => {
  assert.equal(switches.TWITTER_IMAGE, true);
});

test('which cards are close: what was compared with the real app is not, the rest is', () => {
  const m = plan.parseHead(page({}));
  const built = plan.buildCards(m, { url: 'https://x.test/', image: loaded(1200, 630) });
  const closeOf = (theme) => built.filter((c) => c.theme === theme && c.close).map((c) => c.platform).sort();
  // A big picture, light: Discord and iMessage were seen on the real app (Discord dark only), Slack's big picture was not.
  assert.deepEqual(closeOf('light'), ['discord', 'linkedin', 'slack', 'whatsapp', 'x']);
  assert.deepEqual(closeOf('dark'), ['imessage', 'linkedin', 'slack', 'whatsapp', 'x']);
  assert.deepEqual([...switches.SOLID_PLACES].sort(), ['facebook', 'google']);
  const by = (id, theme) => built.find((c) => c.platform === id && c.theme === theme);
  assert.match(by('discord', 'light').closeNote, /light card is a close guess/);
  assert.match(by('imessage', 'dark').closeNote, /dark card is a close guess/);
  assert.match(by('slack', 'dark').closeNote, /big picture is a close guess/);
  assert.equal(by('discord', 'dark').closeNote, null);
  assert.equal(by('imessage', 'light').closeNote, null);
  // iMessage's small-picture card was not seen.
  const small = plan.buildCards(m, { url: 'https://x.test/', image: loaded(120, 120), platforms: ['imessage'], dark: 'light' })[0];
  assert.equal(small.layout, 'small');
  assert.match(small.closeNote, /small picture is a close guess/);
});

test('every close card carries one plain sentence saying it is a guess not checked against the real app', () => {
  const m = plan.parseHead(page({}));
  const built = plan.buildCards(m, { url: 'https://x.test/', image: loaded(1200, 630) });
  for (const c of built) {
    if (!c.close) { assert.equal(c.closeNote, null, c.key); continue; }
    assert.match(c.closeNote, /close guess/, c.key);
    assert.match(c.closeNote, /not checked against the real app/, c.key);
    assert.ok(c.notes.includes(c.closeNote), `${c.key}: it is also in the card's notes`);
    assert.equal((c.closeNote.match(/\./g) || []).length, 1, 'one sentence');
  }
  assert.match(built.find((c) => c.platform === 'x').closeNote, /shape/, 'X says it is the picture shape that is unchecked');
  assert.ok(built.filter((c) => c.platform === 'whatsapp' || c.platform === 'linkedin').every((c) => c.close));
});

/* --- what the real Discord, iMessage and Slack showed ------------------------------------------ */

const cardFor = (id, meta, image, o = {}) => plan.buildCards(plan.parseHead(meta), { platforms: [id], dark: 'dark', url: 'https://www.example.com/p', image, ...o })[0];
const WORDS = (n) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

test('Discord cuts a title at 70 characters and a description at 350, each with three dots', () => {
  const title = 'GitHub - expressjs/express: Fast, unopinionated, minimalist web framework for node.';
  const c = cardFor('discord', page({ title, description: 'a '.repeat(200) }), loaded(1200, 600));
  assert.equal(c.title.lines.join(' '), 'GitHub - expressjs/express: Fast, unopinionated, minimalist web fra...');
  assert.equal([...c.title.shown].length, 67);
  assert.equal(c.title.lines.length, 2);
  const long = Array.from({ length: 140 }, (_, i) => `w${i}`).join(' ');
  const d = cardFor('discord', page({ title: 'T', description: long }), loaded(1200, 600));
  assert.ok(d.description.lines.join(' ').endsWith('...'));
  assert.equal([...d.description.shown].length, 347);
});

test('Discord draws a small picture inside 80 by 80 with its own shape, in a wider card', () => {
  const m = page({ card: 'summary' });
  const c = cardFor('discord', m, loaded(1200, 700));
  assert.equal(c.layout, 'small');
  assert.deepEqual(c.image.box, { w: 80, h: 47 });
  assert.equal(c.image.lostPercent, 0, 'not cropped');
  assert.equal(c.width, 472);
  assert.equal(cardFor('discord', page({}), loaded(1200, 600)).width, 432);
});

test('a Discord card with no picture is as wide as its words, and its bar is the theme colour unless that is white', () => {
  const none = cardFor('discord', page({ title: 'Image Article - NASA', description: 'Image Article Archive - NASA', site: 'NASA' }), null);
  assert.equal(none.layout, 'text');
  assert.ok(none.width < 260 && none.width > 150, `${none.width}`);
  const white = cards.cardSvg({ ...none, accent: '#ffffff' }, {}).svg;
  const named = cards.cardSvg({ ...none, accent: '#1e2327' }, {}).svg;
  assert.ok(!white.includes('#ffffff" clip-path'), 'white is not drawn as the bar');
  assert.ok(named.includes('fill="#1e2327" clip-path'), 'a named colour is');
  assert.match(white, /<rect x="0" y="0" width="4" height="\d+" fill="#3a3a44"/, 'a plain grey bar, 4 wide, flush with the card edge');
});

test('iMessage leaves the site name off the title, shows up to three lines, and the address under them', () => {
  const m = (title, site) => page({ title, site });
  assert.equal(cardFor('imessage', m('GitHub - expressjs/express: Fast words.', 'GitHub'), loaded(1200, 600)).title.text, 'expressjs/express: Fast words.');
  assert.equal(cardFor('imessage', m('Image Article - NASA', 'NASA'), null).title.text, 'Image Article');
  assert.equal(cardFor('imessage', m('Plain title', 'NASA'), null).title.text, 'Plain title');
  assert.equal(cardFor('imessage', m('NASA', 'NASA'), null).title.text, 'NASA', 'a title that is only the name stays');
  const long = cardFor('imessage', m("Google's Neural Machine Translation System: Bridging the Gap between Human and Machine Translation", 'arXiv.org'), loaded(1200, 700));
  assert.equal(long.title.lines.length, 3);
  assert.equal(long.title.cut, false);
  const svg = cards.cardSvg(long, {}).svg;
  assert.ok(svg.indexOf('Translation</text>') < svg.indexOf('example.com</text>'), 'the address comes after the title');
  assert.ok(!svg.includes('EXAMPLE.COM'), 'not in capitals');
});

test('an iMessage card with no picture carries the site icon at the right', () => {
  const c = cardFor('imessage', page({ title: 'Image Article' }), null, { favicon: { loaded: true } });
  assert.equal(c.layout, 'text');
  assert.equal(c.favicon, true);
  assert.match(cards.cardSvg(c, { favicon: 'data:image/png;base64,AAAA' }).svg, /<image href="data:image\/png;base64,AAAA"[^>]*width="40"/);
});

test('Slack: twitter:card summary is the small card, with a one line title, two lines of description, and the site last', () => {
  const m = page({ title: 'T '.repeat(80), description: 'd '.repeat(300), card: 'summary' });
  const c = cardFor('slack', m, loaded(1200, 700));
  assert.equal(c.layout, 'small');
  assert.equal(c.title.lines.length, 1);
  assert.equal(c.description.lines.length, 2);
  assert.ok(c.title.cut && c.description.cut);
  const svg = cards.cardSvg(c, { favicon: 'data:image/png;base64,AAAA', image: 'data:image/png;base64,BBBB' }).svg;
  assert.ok(!/width="4" height/.test(svg), 'no bar down the side');
  assert.ok(svg.indexOf('Example</text>') > svg.lastIndexOf('d d'), 'the site comes after the description');
  assert.match(svg, /<image href="data:image\/png;base64,BBBB" x="\d+" y="0" width="(\d+)" height="\1"/, 'a square as high as the card, at the right');
  assert.equal(cardFor('slack', page({ card: 'summary_large_image' }), loaded(1200, 630)).layout, 'large', 'with a large card the big picture is kept');
});

test('Slack keeps a grey box where a card promised a picture and gave none, and draws none when it promised nothing', () => {
  const promised = cardFor('slack', page({}), null);
  assert.equal(promised.layout, 'small');
  assert.equal(promised.image.placeholder, true);
  assert.ok(cards.cardSvg(promised, {}).svg.includes('stroke-width="1.6"'), 'the picture mark');
  assert.equal(cardFor('slack', page({ card: null }), null).layout, 'text');
});

test('the command line says which places are close, in the report and in the JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-close-'));
  try {
    const file = path.join(dir, 'p.html');
    fs.writeFileSync(file, page({}));
    const run = (extra) => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'cli.cjs'), file, '--light', ...extra], { encoding: 'utf8' });
    const human = run([]);
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout, /close:.*WhatsApp.*LinkedIn.*close guess, not checked against the real app/);
    assert.match(human.stdout, /close:\s+X: .*shape.*not checked against the real app/);
    assert.match(human.stdout, /close:\s+Discord, Slack: The light card is a close guess/);
    assert.doesNotMatch(human.stdout, /close:.*Facebook/);
    const json = JSON.parse(run(['--json']).stdout.split('\n').filter(Boolean)[0]);
    for (const c of json.cards) assert.equal(!!c.closeNote, c.close, c.platform);
    assert.equal(json.cards.find((c) => c.platform === 'x').close, true);
    assert.equal(json.cards.find((c) => c.platform === 'facebook').close, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

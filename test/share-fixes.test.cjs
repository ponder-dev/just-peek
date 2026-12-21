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

test('exactly iMessage, WhatsApp, Discord, Slack, LinkedIn and X are close; Facebook and Google are not', () => {
  const m = plan.parseHead(page({}));
  const built = plan.buildCards(m, { url: 'https://x.test/', dark: 'light', image: loaded(1200, 630) });
  const close = built.filter((c) => c.close).map((c) => c.platform).sort();
  assert.deepEqual(close, ['discord', 'imessage', 'linkedin', 'slack', 'whatsapp', 'x']);
  assert.deepEqual([...switches.SOLID_PLACES].sort(), ['facebook', 'google']);
});

test('every close card carries one plain sentence saying it is a guess not checked against the real app', () => {
  const m = plan.parseHead(page({}));
  const built = plan.buildCards(m, { url: 'https://x.test/', dark: 'light', image: loaded(1200, 630) });
  for (const c of built) {
    if (!c.close) { assert.equal(c.closeNote, null, c.platform); continue; }
    assert.match(c.closeNote, /close guess/, c.platform);
    assert.match(c.closeNote, /not checked against the real app/, c.platform);
    assert.ok(c.notes.includes(c.closeNote), `${c.platform}: it is also in the card's notes`);
    assert.equal((c.closeNote.match(/\./g) || []).length, 1, 'one sentence');
  }
  assert.match(built.find((c) => c.platform === 'x').closeNote, /shape/, 'X says it is the picture shape that is unchecked');
});

test('the command line says which places are close, in the report and in the JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-close-'));
  try {
    const file = path.join(dir, 'p.html');
    fs.writeFileSync(file, page({}));
    const run = (extra) => spawnSync(process.execPath, [path.join(__dirname, '..', 'src', 'cli.cjs'), file, '--light', ...extra], { encoding: 'utf8' });
    const human = run([]);
    assert.equal(human.status, 0, human.stderr);
    assert.match(human.stdout, /close:.*iMessage.*WhatsApp.*Discord.*Slack.*LinkedIn.*close guess, not checked against the real app/);
    assert.match(human.stdout, /close:\s+X: .*shape.*not checked against the real app/);
    assert.doesNotMatch(human.stdout, /close:.*Facebook/);
    const json = JSON.parse(run(['--json']).stdout.split('\n').filter(Boolean)[0]);
    for (const c of json.cards) assert.equal(!!c.closeNote, c.close, c.platform);
    assert.equal(json.cards.find((c) => c.platform === 'x').close, true);
    assert.equal(json.cards.find((c) => c.platform === 'facebook').close, false);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

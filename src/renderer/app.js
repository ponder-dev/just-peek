'use strict';

/*
 * The interface, and nothing that decides anything.
 *
 * Every judgement Just Peek makes (what each platform shows, where text is
 * cut, what to warn about) is made by the engine from src/plan.js, and arrives
 * here as cards and warnings. This page only draws them: cards.js, loaded as a
 * plain script, turns each card into the same picture the saved file shows.
 *
 * Three screens, one at a time (data-screen on #app):
 *   start    an address to look at, or a page on this computer
 *   looking  the workspace, with the run part at its foot and what will be made, dimmed, on the right
 *   result   the workspace: the page and the choices on the left, the cards and what to fix on the right
 * The workspace is the family's two panes (FLOWS.md): the left scrolls on its own with the
 * main button at its foot; the right scrolls on its own; under 900 px they stack.
 *
 * The bridge is window.justpeek, exposed by src/preload.cjs. There is no
 * node here, no require, and no way to reach the network from the page: the
 * address goes to main, which gives it to the engine.
 */

const { t, tn } = Kit;
const api = window.justpeek;
const cardDraw = window.justpeekCards;

const el = (id) => document.getElementById(id);
const app = el('app');

// theme: both | light | dark. hidden: places the person turned off. solid: only places with solid
// documentation (SWITCHES.md, choice 2). fetchMode: named | ask | never, and xPicture: the other
// network choices (choice 1). fetchAs: who the page is fetched as (each | plain | a place). siteFrom and
// siteLocal: a site that is not live yet, read from a folder or a local address. carry: across a language switch, once.
const settings = Kit.store('justpeek', { theme: 'both', hidden: [], solid: false, fetchMode: 'named', fetchAs: 'each', xPicture: true, siteFrom: '', siteLocal: '', carry: {} });

// The language first, before anything shows a word: main is told it (so its
// pickers follow), a wrong translation opens this tool's issue page, and
// picking another language reloads the window through main. keep is told
// just before, so the look on screen, or the address being typed, is put back.
Kit.languages({ tell: api.language, mistake: api.translationMistake, busy: () => busy, reload: api.reloadWindow, keep: () => keepForSwitch() });

let shown = null;        // the look being shown, as main gave it
let busy = false;        // a look or a save is running
let saved = null;        // what the last save wrote, for "show me the folder"
let lastInput = null;    // what to look at again, if the look failed
let failedSave = null;   // the cards of a save that failed, for "Try again"

function make(tag, cls, content) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (content !== undefined) n.textContent = content;
  return n;
}

function screen(name) {
  app.dataset.screen = name;
  el('column').hidden = name !== 'start';
  el('work').hidden = name === 'start';
  el('plan').hidden = name !== 'looking';
  el('outcome').hidden = name !== 'result';
  // One Fetching choice, in whichever place can be seen.
  (name === 'start' ? el('fetch-slot-start') : el('fetch-slot-work')).append(fetchBox);
  if (name === 'start') el('ask').hidden = true;
}

// ipcRenderer.invoke wraps a handler's error as "Error invoking remote
// method 'x': Error: <message>"; only the message is ours to show.
function plainError(err) {
  const raw = String((err && err.message) || err || '');
  return raw.replace(/^Error invoking remote method '[^']*': (?:\w*Error: )?/, '');
}

const hostOfUrl = (u) => { try { return new URL(u).host; } catch (e) { return ''; } };
const sizeText = (n) => (n >= 1048576 ? t('{size} MB', { size: Kit.num(Math.round(n / 104857.6) / 10) }) : t('{size} KB', { size: Kit.num(Math.max(1, Math.round(n / 1024))) }));

/* --- the places ------------------------------------------------------------ */

// The names are the places' own, so they are not translated, except Google's, which is a description.
const PLACES = [['imessage', 'iMessage'], ['whatsapp', 'WhatsApp'], ['discord', 'Discord'], ['slack', 'Slack'], ['x', 'X'], ['facebook', 'Facebook'], ['linkedin', 'LinkedIn'], ['google', t('Google search')]];
const SOLID_FALLBACK = ['facebook', 'google'];   // main sends the real list with every look (switches.js)
const solidList = () => (shown && Array.isArray(shown.solid) ? shown.solid : SOLID_FALLBACK);
const placeShown = (id) => !settings.get('hidden').includes(id) && (!settings.get('solid') || solidList().includes(id));

/* --- the fetching choice (SWITCHES.md, choice 1) ------------------------------ */

const fetchBox = make('div', 'pv-fetch');
fetchBox.id = 'fetch-box';
const fetchMode = make('select', '');
fetchMode.id = 'fetch-mode';
fetchMode.setAttribute('aria-label', t('Fetching'));
for (const [v, label] of [['named', t('Fetch the page and the pictures it names')], ['ask', t('Ask me first')], ['never', t('Pages on this computer only')]]) {
  const o = make('option', '', label); o.value = v; fetchMode.append(o);
}
fetchMode.value = settings.get('fetchMode');
const fetchSay = make('p', 'pv-fetch-say');
fetchSay.id = 'fetch-say';
// Who the page is fetched as: a page may answer a place's crawler differently from a visitor.
const fetchAs = make('select', '');
fetchAs.id = 'fetch-as';
fetchAs.setAttribute('aria-label', t('Fetch as'));
for (const [v, label] of [['each', t('As each place')], ['plain', t('As Just Peek')], ...PLACES.map(([id, name]) => [id, t('As {place}', { place: name })])]) {
  const o = make('option', '', label); o.value = v; fetchAs.append(o);
}
fetchAs.value = settings.get('fetchAs');
if (fetchAs.value !== settings.get('fetchAs')) { fetchAs.value = 'each'; settings.set('fetchAs', 'each'); }
fetchAs.title = t('A page can answer a place\'s crawler differently from a visitor, so by default each place\'s cards are made from the page as its own crawler is given it.');
const xLabel = make('label', 'k-check');
const xBox = make('input');
xBox.type = 'checkbox'; xBox.id = 'x-picture'; xBox.checked = settings.get('xPicture');
xLabel.append(xBox, make('span', '', t("Use X's own picture")));
// The choice of who to fetch as shares a line with X's own picture, so the box is no taller for it.
const fetchRow = make('div', 'pv-fetch-row');
fetchRow.append(fetchAs, xLabel);
fetchBox.append(fetchMode, fetchSay, fetchRow);
const fetchWords = () => ({
  named: t('Only the address you give, and the picture and icon that page names, are fetched. Nothing else.'),
  ask: t('The same, but you are asked before the first request for each address.'),
  never: t('Nothing is fetched. Pages on this computer are read as they are.'),
}[settings.get('fetchMode')]);
const paintFetch = () => { fetchSay.textContent = fetchWords(); };
paintFetch();
fetchMode.addEventListener('change', () => { settings.set('fetchMode', fetchMode.value); paintFetch(); });
xBox.addEventListener('change', () => { settings.set('xPicture', xBox.checked); });
fetchAs.addEventListener('change', () => { settings.set('fetchAs', fetchAs.value); });

/* --- a site that is not live yet: its pictures from a folder or a local address ---------- */

// Pictures and icons a page names on the typed address are read from a folder (chosen here, held by the app,
// never a path typed in) or from a local address, instead of online. It sits under the results, where Look again
// is one press away: the left column has no room for it.
const siteBox = make('section', 'pv-site');
siteBox.id = 'site-box';
const siteTitle = make('h3', '', t('A site that is not live yet'));
const siteFrom = make('input', 'k-input');
siteFrom.id = 'site-from';
siteFrom.type = 'text'; siteFrom.spellcheck = false; siteFrom.autocomplete = 'off';
siteFrom.placeholder = 'https://example.com';
siteFrom.setAttribute('aria-label', t('The address of a site that is not live yet'));
siteFrom.value = settings.get('siteFrom');
const siteFolderBtn = make('button', 'btn btn-ghost btn-tight', t('Choose its folder'));
siteFolderBtn.type = 'button'; siteFolderBtn.id = 'site-folder';
const siteFolderName = make('span', 'pv-site-name', '');
siteFolderName.id = 'site-folder-name';
const siteRow = make('div', 'pv-site-row');
siteRow.append(siteFolderBtn, siteFolderName);
const siteLocal = make('input', 'k-input');
siteLocal.id = 'site-local';
siteLocal.type = 'text'; siteLocal.spellcheck = false; siteLocal.autocomplete = 'off';
siteLocal.placeholder = 'http://localhost:3000';
siteLocal.setAttribute('aria-label', t('or the address of a local server'));
siteLocal.value = settings.get('siteLocal');
const siteSay = make('p', 'pv-fetch-say', t('To check a picture that is not online yet: the pictures and icons the page names on this address are read from a folder, or a local address, instead.'));
const siteAgain = make('button', 'btn btn-ghost btn-tight', t('Look again'));
siteAgain.type = 'button'; siteAgain.id = 'site-again';
siteBox.append(siteTitle, siteSay, siteFrom, siteRow, siteLocal, siteAgain);
el('site-slot').append(siteBox);
siteFrom.addEventListener('change', () => { settings.set('siteFrom', siteFrom.value.trim()); });
siteLocal.addEventListener('change', () => { settings.set('siteLocal', siteLocal.value.trim()); });
const paintSiteFolder = (name) => { siteFolderName.textContent = name || ''; siteFolderBtn.textContent = name ? t('Change its folder') : t('Choose its folder'); };
siteFolderBtn.addEventListener('click', async () => {
  try { const picked = await api.pickSiteFolder(); if (picked) paintSiteFolder(picked.name); } catch (err) { /* nothing was chosen */ }
});
Promise.resolve(api.siteFolder ? api.siteFolder() : null).then((name) => paintSiteFolder(name)).catch(() => {});

/* --- the run part, at the foot of the left column ----------------------------- */

const run = Kit.run(el('run'), {
  onCancel: () => { api.cancel(); },
  onRetry: () => {
    if (!failedSave) { if (lastInput) lookAt(lastInput); return; }
    const keys = shown.cards.filter((c) => failedSave.includes(c.key) && placeShown(c.platform)).map((c) => c.key);
    if (keys.length) saveCards(keys); else run.failed(t('Turn a place on to save its pictures.'));
  },
  onAgain: () => again(),
  onReveal: () => { if (saved && saved.files[0]) api.revealFile(saved.files[0].file); },
});
run.buttons.cancel.id = 'cancel';
run.buttons.retry.id = 'retry';
run.buttons.reveal.id = 'saved-show';

// Another page while something is still running says why it waits, instead of doing nothing.
let working = null;   // 'look' or 'save' while one runs
function another() {
  if (busy) {
    el('save-note').textContent = working === 'save' ? t('Saving the pictures. Stop that first to choose another page.') : t('Still reading the page. Stop that first to choose another page.');
    return;
  }
  again();
}

const veil = Kit.veil({
  say: t('Drop a web page'),
  icon: 'file',
  when: () => !busy,
  onDrop: (files) => dropped(files),
  onOver: (on) => start.over(on),
});
void veil;

// Without a handler of its own, a drop outside the page's own targets would
// have the window navigate to the file. Main refuses the navigation as well.
for (const type of ['dragover', 'drop']) {
  document.addEventListener(type, (e) => e.preventDefault());
}

Kit.footer(document.querySelector('footer'), {
  onSite: () => api.openSite(),
  onLicences: () => api.openLicences(),
});

/* --- drawing a card as a picture, when main asks ------------------------------ */

// Main saves the pictures but cannot draw: this window can. It is given the
// card's SVG and answers with a PNG, or with why not.
api.onRasterise(async ({ id, svg, width, height }) => {
  try {
    const img = new Image();
    img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
    await img.decode();
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const g = canvas.getContext('2d');
    g.drawImage(img, 0, 0, width, height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) throw new Error(t('A card could not be drawn.'));
    await api.rasterised(id, new Uint8Array(await blob.arrayBuffer()));
  } catch (err) {
    await api.rasterised(id, null, plainError(err) || t('A card could not be drawn.'));
  }
});

/* --- getting a page in ---------------------------------------------------- */

async function pickPage() {
  try {
    const picked = await api.pickPage();
    if (picked) lookAt({ file: picked.path });
  } catch (err) {
    start.error(plainError(err) || t('That page could not be opened.'));
  }
}

async function dropped(files) {
  try {
    const paths = await api.admitDropped([...files]);
    if (!paths.length) { start.error(t('That could not be read as a page.')); return; }
    await lookAt({ file: paths[0] });
    sayLeftOut(paths);
  } catch (err) {
    start.error(plainError(err) || t('That could not be read as a page.'));
  }
}

// Several files dropped: the first is looked at, and the others are named as left alone, so nothing is quietly dropped.
function sayLeftOut(paths) {
  const names = paths.map((p) => p.split(/[\\/]/).pop());
  const others = names.length - 1;
  if (!others) return;
  const vars = { names: names.slice(1, 4).join(', '), n: Kit.num(others) };
  el('dropped-note').textContent = [
    app.dataset.screen === 'result' ? t('Opened {name}, the first of {count} dropped. Just Peek looks at one page at a time.', { name: names[0], count: Kit.num(names.length) }) : '',
    others > 3
      ? tn(others, '{n} other was left alone: {names} and more.', '{n} others were left alone: {names} and more.', vars)
      : tn(others, '{n} other was left alone: {names}.', '{n} others were left alone: {names}.', vars),
  ].filter(Boolean).join(' ');
}

function again() {
  shown = null; saved = null;
  run.reset();
  el('save-note').textContent = '';
  screen('start');
  address.focus();
}

const stageWord = (stage) => ({ page: t('Reading the page'), image: t('Fetching the picture'), icon: t('Fetching the icon'), cards: t('Drawing the cards'), export: t('Saving the pictures') }[stage] || t('Working'));

api.onProgress((p) => {
  if (!busy) return;
  const what = stageWord(p.stage);
  const known = typeof p.fraction === 'number' && p.fraction > 0;
  run.working({ what, fraction: known ? p.fraction : null, unknown: !known, file: p.name || '' });
});

// The choices that go with every look.
const lookChoices = () => ({ fetchMode: settings.get('fetchMode'), fetchAs: settings.get('fetchAs'), twitterImage: !!settings.get('xPicture'), siteFrom: settings.get('siteFrom'), siteLocal: settings.get('siteLocal') });

async function lookAt(request) {
  failedSave = null;
  el('dropped-note').textContent = '';
  const full = { ...request, ...lookChoices() };
  busy = true; working = 'look';
  lastInput = request;
  start.error('');
  el('ask').hidden = true;
  screen('looking');
  drawPlan();
  lookAgainBtn.disabled = true;
  el('save-all').disabled = true;
  el('save-note').textContent = '';
  const isAddress = !!request.address;
  pageFile.set({ name: isAddress ? request.address : String(request.file || '').split(/[\\/]/).pop(), facts: isAddress ? t('Looking…') : t('Reading from this computer'), icon: isAddress ? 'link' : 'file' });
  el('fetched').textContent = '';
  el('fetched-list').hidden = true;
  run.working({ what: isAddress ? t('Reading the page') : t('Reading the page from this computer'), unknown: true, file: request.address || '' });
  let out;
  try {
    out = await api.look(full);
  } catch (err) {
    out = { ok: false, code: 'failed', message: plainError(err) };
  }
  busy = false; working = null;
  if (out.ok) { showResult(out.view); return; }
  if (out.code === 'cancelled') { run.reset(); screen('start'); start.error(t('Stopped. Nothing was kept.')); return; }
  if (out.code === 'offline' && request.address) { run.reset(); screen('start'); start.error(out.message); return; }
  // The card on the left stops saying it is looking, and Look again tries the same page once more.
  pageFile.set({ name: isAddress ? request.address : String(request.file || '').split(/[\\/]/).pop(), facts: t('Could not be read'), icon: isAddress ? 'link' : 'file' });
  lookAgainBtn.disabled = false;
  run.failed(out.message || t('That page could not be read.'));
}

/* --- the start ------------------------------------------------------------ */

const start = Kit.start(el('start'), {
  name: 'Just Peek',
  version: api.version,
  line: t('See how a link or a web page will look when it is shared, and what to fix.'),
  icon: 'link',
  say: t('Paste a web address, or drop a page or a folder here'),
  choose: t('Choose a page'),
  takes: t('An address, an .html file, or a site folder with an index.html. Only that page, and the pictures it names, are fetched.'),
  onChoose: () => { if (!busy) pickPage(); },
  onDrop: (files) => { if (!busy) dropped(files); },
});
start.buttons.choose.id = 'choose-page';
start.buttons.choose.className = 'btn btn-ghost';

// The address row sits in the zone above the choose button, because pasting a
// link is the main way in.
const address = make('input', 'k-input pv-field');
address.id = 'address';
address.type = 'text';
address.placeholder = t('example.com/a-page');
address.spellcheck = false;
address.autocomplete = 'off';
address.setAttribute('aria-label', t('Web address'));
const addressGo = make('button', 'btn btn-primary', t('Show me'));
addressGo.type = 'button';
addressGo.id = 'address-go';
const addressRow = make('div', 'pv-address');
addressRow.append(address, addressGo);
const zoneActions = start.buttons.choose.closest('.k-zone-actions');
// Own hooks on the kit's start parts, so the short-window rules in styles.css name this tool's classes, not the kit's.
const zoneBox = start.buttons.choose.closest('.k-zone');
zoneBox.classList.add('pv-zone');
zoneBox.querySelector('.k-icon').classList.add('pv-zone-icon');
zoneBox.querySelector('.k-zone-takes').classList.add('pv-zone-takes');
zoneActions.classList.add('pv-zone-actions');
zoneBox.closest('.k-start').classList.add('pv-start');
zoneActions.before(addressRow);
zoneActions.before(make('p', 'pv-or', t('or')));

// Ask first (SWITCHES.md, choice 1, "Ask me first"): once per address in a session.
const consented = new Set();
let asking = null;
const hostOfTyped = (typed) => { try { return new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(typed) ? typed : 'https://' + typed).host; } catch (e) { return typed; } };

const submitAddress = () => {
  const typed = address.value.trim();
  if (!typed) { start.error(t('Type or paste the address of a page first.')); address.focus(); return; }
  if (busy) return;
  const mode = settings.get('fetchMode');
  if (mode === 'ask' && !consented.has(hostOfTyped(typed))) {
    asking = typed;
    el('ask-say').textContent = t('This will fetch {host} and the picture and icon it names. Go?', { host: hostOfTyped(typed) });
    el('ask').hidden = false;
    start.error('');
    // The question itself takes the focus, not "Fetch it": a key press that is
    // still going (the Enter that asked) must never be the yes.
    el('ask-say').tabIndex = -1;
    el('ask-say').focus({ preventScroll: true });
    // The whole question, buttons too, in view above the footer.
    el('ask').scrollIntoView({ block: 'nearest' });
    return;
  }
  lookAt({ address: typed, consent: mode === 'ask' });
};
addressGo.addEventListener('click', submitAddress);
address.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !e.repeat) { e.preventDefault(); submitAddress(); } });
el('ask-yes').addEventListener('click', () => {
  if (!asking || busy) return;
  const typed = asking; asking = null;
  consented.add(hostOfTyped(typed));
  lookAt({ address: typed, consent: true });
});
el('ask-no').addEventListener('click', () => { asking = null; el('ask').hidden = true; address.focus(); });

/* --- the left column ---------------------------------------------------------- */


const pageFile = Kit.fileRow(el('page-file'), { icon: 'link', onChange: () => another(), changeLabel: t('Another page') });
pageFile.change.id = 'another';
pageFile.change.textContent = t('Another page');
const lookAgainBtn = make('button', 'btn btn-ghost btn-tight', t('Look again'));
lookAgainBtn.type = 'button';
lookAgainBtn.id = 'look-again';
lookAgainBtn.title = t('Read the page again, after you have changed it');
pageFile.change.before(lookAgainBtn);
lookAgainBtn.addEventListener('click', async () => {
  if (busy) { another(); return; }
  if (!shown) { if (lastInput) lookAt(lastInput); return; }
  busy = true; working = 'look';
  lookAgainBtn.disabled = true;
  let out;
  // A yes already given for this address stands while the choice stays "Ask me first"; main drops it if the choice changed.
  const yes = settings.get('fetchMode') === 'ask' && !!(lastInput && lastInput.address) && consented.has(hostOfTyped(lastInput.address));
  try { out = await api.lookAgain(Object.assign({}, lookChoices(), yes ? { consent: true } : {})); } catch (err) { out = { ok: false, message: plainError(err) }; }
  busy = false; working = null;
  lookAgainBtn.disabled = false;
  if (out.ok) showResult(out.view);
  else el('save-note').textContent = out.message || t('That page could not be read again.');
});

siteAgain.addEventListener('click', () => { settings.set('siteFrom', siteFrom.value.trim()); settings.set('siteLocal', siteLocal.value.trim()); lookAgainBtn.click(); });

const theme = Kit.segmented(el('theme'), [['both', t('Light and dark')], ['light', t('Light')], ['dark', t('Dark')]], {
  value: settings.get('theme'),
  onChange: (v) => { settings.set('theme', v); if (shown) drawAll(); },
});

// The left column's choices: the Show switch stays in view, and the rest (places, solid documentation,
// fetching) sit behind one disclosure, shut until it is opened, so the page and the cards come first.
const choices = el('choices');
el('choices-sum').prepend(Kit.icon('chevron-right'));
el('notes-sum').prepend(Kit.icon('chevron-right'));

// Places: which of the eight to draw and save. A choice of what to look at, kept between looks.
const placeBoxes = {};
for (const [id, label] of PLACES) {
  const l = make('label', 'k-check');
  const b = make('input');
  b.type = 'checkbox'; b.dataset.place = id; b.checked = !settings.get('hidden').includes(id);
  l.append(b, make('span', '', label));
  el('places').append(l);
  placeBoxes[id] = b;
  b.addEventListener('change', () => {
    const hidden = new Set(settings.get('hidden'));
    if (b.checked) hidden.delete(id); else hidden.add(id);
    settings.set('hidden', [...hidden]);
    if (shown) drawAll(); else paintPlaces();
  });
}
const solidBox = el('solid');
solidBox.checked = settings.get('solid');
solidBox.addEventListener('change', () => { settings.set('solid', solidBox.checked); if (shown) drawAll(); else paintPlaces(); });
function paintPlaces() {
  const solid = settings.get('solid');
  let n = 0;
  for (const [id] of PLACES) {
    const on = placeShown(id);
    if (on) n++;
    placeBoxes[id].disabled = solid && !solidList().includes(id);
  }
  el('places-count').textContent = t('{n} of {total}', { n: Kit.num(n), total: Kit.num(PLACES.length) });
}

/* --- what will be made, dimmed, while a look runs ----------------------------- */

function drawPlan() {
  const box = el('plan');
  box.replaceChildren(make('p', 'pv-plan-title', t('What will be made: one card for each place, light and dark.')));
  const row = make('div', 'pv-ghost-row');
  for (const [id, label] of PLACES) {
    if (!placeShown(id)) continue;
    const g = make('div', 'pv-ghost');
    g.dataset.place = id;
    g.append(make('span', 'pv-card-name', label), make('div', 'pv-ghost-bar'));
    row.append(g);
  }
  box.append(row);
}

/* --- the result ----------------------------------------------------------- */

function showResult(view) {
  shown = view;
  failedSave = null;
  lookAgainBtn.disabled = false;
  saved = null;
  run.reset();
  screen('result');

  const src = view.source || {};
  const isFile = src.kind === 'file';
  const name = view.meta.title || (isFile ? String(src.input || '').split(/[\\/]/).pop() : hostOfUrl(src.finalUrl || src.url));
  const where = isFile ? String(src.input || '').split(/[\\/]/).pop() : (src.finalUrl || src.url || src.input || '');
  pageFile.set({ name: name || where, facts: isFile ? t('{name} · on this computer', { name: where }) : where, icon: isFile ? 'file' : 'link' });

  fetchedLine(view);
  // Every new look starts with the notes fold shut; only the person opens it, and only for that look.
  el('notes').open = false;
  drawAll();
  paintPlaces();
  savePlaceNote();

  // The picture's own description, as the page wrote it (og:image:alt, or twitter:image:alt), under the cards.
  const alt = (view.meta.og && view.meta.og.imageAlt) || (view.meta.twitter && view.meta.twitter.imageAlt) || '';
  const altLine = el('hint-alt');
  altLine.hidden = !alt;
  altLine.replaceChildren();
  if (alt) altLine.append(Kit.icon('info'), document.createTextNode(t('The picture\'s description: "{alt}"', { alt })));

  const hint = el('hint-shots');
  hint.replaceChildren(Kit.icon('info'), document.createTextNode(t('Whole-page pictures with Just Shots.')));
}

function fetchedLine(view) {
  const list = el('fetched-list');
  list.replaceChildren();
  const got = view.fetched || [];
  const line = el('fetched');
  if (!got.length) {
    line.textContent = t('Read from this computer. Nothing was fetched.');
    list.hidden = true;
    return;
  }
  // "Fetched example.com/ and 2 pictures, 1.2 MB, 11:42": the same words in every tool that fetches.
  const pageGot = got.find((f) => f.role === 'page') || got[0];
  const pictures = got.filter((f) => f.role !== 'page').length;
  const total = got.reduce((n, f) => n + (f.bytes || 0), 0);
  const time = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const pageName = (() => { try { const u = new URL(pageGot.url); return u.host + (u.pathname === '/' && !u.search ? '/' : u.pathname + u.search); } catch (e) { return pageGot.url; } })();
  const vars = { page: pageName, size: sizeText(total), time };
  line.textContent = (pictures
    ? tn(pictures, 'Fetched {page} and {n} picture, {size}, {time}', 'Fetched {page} and {n} pictures, {size}, {time}', vars)
    : t('Fetched {page}, {size}, {time}', vars)) + ' ';
  const toggle = make('button', 'linky', t('What was fetched'));
  toggle.type = 'button';
  toggle.id = 'fetched-toggle';
  toggle.addEventListener('click', () => { list.hidden = !list.hidden; });
  line.append(toggle);
  for (const f of got) {
    const li = make('li', 'k-row');
    li.append(make('span', 'k-row-name', f.role === 'page' ? t('page: {url}', { url: f.url }) : f.role === 'icon' ? t('icon: {url}', { url: f.url }) : t('image: {url}', { url: f.url })));
    // A page fetched once for each place says which place's crawler it was asked for as.
    const asName = f.role === 'page' && f.as ? (f.as === 'plain' ? t('Just Peek') : (PLACES.find(([id]) => id === f.as) || [])[1] || '') : '';
    const note = [asName, f.error ? f.error : `${f.status || ''}${f.bytes ? ` · ${sizeText(f.bytes)}` : ''}`.trim()].filter(Boolean).join(' · ');
    if (note) li.append(make('span', 'k-row-note', note));
    list.append(li);
  }
  list.hidden = true;
}

function drawAll() {
  drawWarnings(shown);
  drawCards();
  savePlaceNote();
  paintPlaces();
}

function drawWarnings(view) {
  const ul = el('warnings');
  ul.replaceChildren();
  const rank = { problem: 0, warn: 1, info: 2 };
  const all = [...view.warnings].filter((w) => !w.platform || placeShown(w.platform)).sort((a, b) => (rank[a.severity] ?? 3) - (rank[b.severity] ?? 3));
  const notes = el('notes');
  if (!all.length) {
    // Nothing to open: the line is the whole answer.
    el('notes-sum').hidden = true;
    notes.open = true;
    const li = make('li', '');
    li.append(Kit.icon('check'), document.createTextNode(t('Nothing to fix. The tags are all there and nothing is cut off.')));
    ul.append(li);
    return;
  }
  // The same cut-off warning for six places reads as noise, so those are one
  // line each for the title and the description. The cards say it again, each
  // under its own platform, with where.
  const grouped = {};
  const lines = [];
  for (const w of all) {
    if (w.platform && (w.id === 'title-cut' || w.id === 'description-cut')) {
      const g = (grouped[w.id] = grouped[w.id] || { first: w, labels: [], least: Infinity });
      // Each place with how many characters it shows, and the smallest of them: keep what matters under that.
      g.labels.push(typeof w.limit === 'number' ? tn(w.limit, '{place} after {n} character', '{place} after {n} characters', { place: cardLabel(w.platform) }) : cardLabel(w.platform));
      if (typeof w.limit === 'number') g.least = Math.min(g.least, w.limit);
      if (g.labels.length === 1) lines.push({ group: w.id });
    } else lines.push({ w });
  }
  el('notes-sum').hidden = false;
  const sentence = (parts) => parts.filter(Boolean).map((p) => (/[.!?。！？]$/.test(p) ? p : p + '.')).join(' ');
  for (const item of lines) {
    const g = item.group ? grouped[item.group] : null;
    const w = g ? g.first : item.w;
    const li = make('li', w.severity === 'problem' ? 'bad' : w.severity === 'warn' ? 'warn' : '');
    li.dataset.warning = w.id;
    li.append(Kit.icon(w.severity === 'info' ? 'info' : 'warning'));
    const label = w.platform ? cardLabel(w.platform) : '';
    const message = g
      ? (w.id === 'title-cut' ? t('The title will be cut off on {places}.', { places: g.labels.join(', ') }) : t('The description will be cut off on {places}.', { places: g.labels.join(', ') }))
      : (label && !w.message.startsWith(label) ? t('{platform}: {message}', { platform: label, message: w.message }) : w.message);
    const fix = g && Number.isFinite(g.least) ? tn(g.least, 'Put what matters in the first {n} character.', 'Put what matters in the first {n} characters.') : w.fix;
    const body = make('span', '', sentence([message, g ? '' : w.where, g ? fix : w.fix]));
    // The family hint (FLOWS.md): a missing or broken icon points at Just Icons, in one line.
    if (w.family === 'icons') body.append(' ', make('span', 'pv-family', t('Make them with Just Icons.')));
    li.append(body);
    ul.append(li);
  }
  // The list is one line until it is opened: how many, and how many of them are warnings.
  const fix = lines.filter((item) => { const w = item.group ? grouped[item.group].first : item.w; return w.severity !== 'info'; }).length;
  const rest = lines.length - fix;
  const sum = el('notes-sum');
  sum.replaceChildren(Kit.icon('chevron-right'), document.createTextNode(tn(lines.length, '{n} thing to look at', '{n} things to look at')));
  const split = [fix ? tn(fix, '{n} warning', '{n} warnings') : '', rest ? tn(rest, '{n} note', '{n} notes') : ''].filter(Boolean).join(', ');
  if (split) sum.append(make('span', 'pv-notes-split', ' (' + split + ')'));
}

function cardLabel(id) {
  const found = (shown.cards || []).find((c) => c.platform === id);
  return found ? found.label : id;
}

const wanted = () => (shown ? shown.cards.filter((c) => (theme.get() === 'both' || c.theme === theme.get()) && placeShown(c.platform)) : []);

function pictureOf(card) {
  const caption = card.theme === 'dark'
    ? t('{label}, dark: a preview, drawn by Just Peek', { label: card.label })
    : t('{label}, light: a preview, drawn by Just Peek', { label: card.label });
  const made = cardDraw.cardSvg(card, { ...shown.images, images: shown.images, caption });
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(made.svg);
}

function drawCards() {
  const box = el('cards');
  box.replaceChildren();
  const cards = wanted();
  const order = [];
  for (const c of shown.cards) if (!order.includes(c.platform)) order.push(c.platform);
  for (const id of order) {
    const mine = cards.filter((c) => c.platform === id);
    if (!mine.length) continue;
    const section = make('section', 'pv-platform');
    section.dataset.platform = id;
    const h = make('h3', '', mine[0].label);
    // Honest about how sure a card is: a place not checked against the real app says "close", and why.
    const closeCard = mine.find((c) => c.close);
    if (closeCard) {
      const pill = make('span', 'pill', t('close'));
      pill.title = closeCard.closeNote || '';
      h.append(pill);
    }
    section.append(h);
    const row = make('div', 'pv-row');
    for (const c of mine) row.append(cardView(c));
    section.append(row);
    const notes = make('ul', 'k-notes');
    const said = new Set();
    const addNote = (text, cls) => { if (said.has(text)) return; said.add(text); const li = make('li', cls || ''); li.append(Kit.icon(cls ? 'warning' : 'info'), document.createTextNode(text)); notes.append(li); };
    const first = mine[0];
    // Where the text is cut, and how many characters this place shows: the number to keep what matters under.
    const shownCount = (part) => [...(part.shown || '')].length;
    if (first.title && first.title.cut) addNote(first.title.shown ? t('The title is cut off after "{after}", character {n}.', { after: first.title.shown.slice(-28), n: Kit.num(shownCount(first.title)) }) : t('The title is cut off.'), 'warn');
    if (first.description && first.description.cut) addNote(first.description.shown ? t('The description is cut off after "{after}", character {n}.', { after: first.description.shown.slice(-28), n: Kit.num(shownCount(first.description)) }) : t('The description is cut off.'), 'warn');
    if (first.image && first.image.lostPercent > 0) addNote(t('The picture is cropped to fit; about {percent} percent is lost.', { percent: Kit.num(first.image.lostPercent) }));
    for (const n of first.notes || []) addNote(n);
    if (notes.children.length) section.append(notes);
    box.append(section);
  }
  const n = cards.length;
  const save = el('save-all');
  save.textContent = n === 1 ? t('Save this picture') : tn(n, 'Save {n} picture', 'Save {n} pictures');
  save.disabled = n === 0 || busy;
}

function cardView(card) {
  const art = make('article', 'pv-card');
  art.dataset.key = card.key;
  const head = make('header', 'pv-card-head');
  head.append(make('span', 'pv-card-name', card.theme === 'dark' ? t('Dark') : t('Light')));
  const one = make('button', 'btn btn-ghost btn-tight pv-save-one', t('Save'));
  one.type = 'button';
  one.title = card.theme === 'dark' ? t('Save the {label} dark card as a picture', { label: card.label }) : t('Save the {label} light card as a picture', { label: card.label });
  one.addEventListener('click', () => saveCards([card.key]));
  head.append(one);
  let drawn = null;
  try {
    drawn = pictureOf(card);
  } catch (err) {
    // One card that cannot be drawn must not take the others with it.
    art.append(head, make('p', 'k-error', t('This card could not be drawn.')));
    return art;
  }
  const img = make('img', 'pv-card-img');
  img.src = drawn;
  img.alt = card.theme === 'dark' ? t('How the link looks on {label}, dark theme', { label: card.label }) : t('How the link looks on {label}, light theme', { label: card.label });
  img.draggable = false;
  art.append(head, img);
  return art;
}

/* --- saving the pictures --------------------------------------------------- */

el('save-all').addEventListener('click', () => saveCards(wanted().map((c) => c.key)));

// Where the pictures will go, said before the button is pressed: one new folder, never over anything.
let noteTurn = 0;   // the latest asking wins, however the answers arrive
async function savePlaceNote() {
  const note = el('save-note');
  const turn = ++noteTurn;
  if (!shown) { note.textContent = ''; return; }
  const n = wanted().length;
  if (!n) { note.textContent = t('Turn a place on to save its pictures.'); return; }
  let place = null;
  try { place = await api.savePlace(); } catch (err) { place = null; }
  if (turn !== noteTurn) return;
  if (!place || !shown) { note.textContent = ''; return; }
  const vars = { folder: place.name, n: Kit.num(n) };
  if (place.flow) note.textContent = tn(n, 'Saves {n} picture in a new folder, "{folder}", for the flow.', 'Saves {n} pictures in a new folder, "{folder}", for the flow.', vars);
  else if (place.fixed) note.textContent = t('More pictures go into "{folder}".', vars);
  else if (place.ask) note.textContent = tn(n, 'Saves {n} picture in a new folder, "{folder}", inside a folder you choose.', 'Saves {n} pictures in a new folder, "{folder}", inside a folder you choose.', vars);
  else note.textContent = tn(n, 'Saves {n} picture in a new folder, "{folder}", beside the page.', 'Saves {n} pictures in a new folder, "{folder}", beside the page.', vars);
}

async function saveCards(keys) {
  if (busy || !shown) return;
  busy = true; working = 'save';
  el('save-all').disabled = true;
  run.working({ what: t('Saving the pictures'), unknown: true });
  let out;
  try { out = await api.saveCards({ only: keys }); } catch (err) { out = { ok: false, message: plainError(err) }; }
  busy = false; working = null;
  el('save-all').disabled = wanted().length === 0;
  if (!out.ok) {
    if (out.code === 'cancelled') { run.reset(); el('save-note').textContent = t('Stopped.'); return; }
    failedSave = keys;
    run.failed(out.message || t('Those could not be saved.'));
    return;
  }
  if (out.canceled) { run.reset(); return; }
  saved = out;
  if (out.files.length) belt.made(out.folder);   // in a flow, the folder of pictures in the flow's folder wakes Done up
  savedLine(out);
  savePlaceNote();
}

// What a save says: what was written, where, and the two ways on.
function savedLine(out) {
  const pngs = out.files.filter((f) => f.format === 'png').length;
  const svgs = out.files.length - pngs;
  const folder = String(out.folder).split(/[\\/]/).pop();
  // A picture saved where one of the same name already was gets a number added; the line says how many.
  const renamed = out.files.filter((f) => String(f.file).split(/[\\/]/).pop() !== `${f.platform}-${f.theme}.${f.format}`);
  let title;
  if (!out.files.length) title = t('Nothing was saved.');
  else if (out.files.length === 1) title = t('Saved {name}', { name: String(out.files[0].file).split(/[\\/]/).pop() });
  else if (pngs && svgs) title = t('Saved {png} PNG and {svg} SVG pictures', { png: Kit.num(pngs), svg: Kit.num(svgs) });
  else if (pngs) title = tn(pngs, 'Saved {n} picture', 'Saved {n} pictures');
  else title = tn(svgs, 'Saved {n} drawing (SVG)', 'Saved {n} drawings (SVG)');
  const detail = [
    renamed.length ? tn(renamed.length, '{n} was already there, so this one has a number added to its name.', '{n} were already there, so these have a number added to their names.') : '',
    out.skipped && out.skipped.length ? tn(out.skipped.length, '{n} card could not be drawn as a picture.', '{n} cards could not be drawn as a picture.') : '',
  ].filter(Boolean).join(' ');
  run.done({ title, detail, where: t('In the folder "{folder}"', { folder }), reveal: out.files.length > 0, revealLabel: t('Show me the folder') });
}

screen('start');

/* --- across a language switch -------------------------------------------- */

/*
 * Picking another language reloads the window, which would drop what is on
 * screen. Told just before, this keeps the look being shown (what main gave
 * the page, so nothing is fetched again) and what the last save said, or the
 * address being typed, once, for the page that loads next to put back. The
 * look is only drawn: main still holds the page it was made from, so Look
 * again and Save work on it as before, and no path from here is read.
 */
function keepForSwitch() {
  if (app.dataset.screen === 'result' && shown) settings.set('carry', { view: shown, saved, choices: choices.open });
  else if (address.value.trim()) settings.set('carry', { address: address.value });
}

function restore() {
  const carry = settings.get('carry');
  settings.set('carry', {});
  if (!carry) return;
  if (carry.choices === true) choices.open = true;
  if (carry.view && carry.view.meta && Array.isArray(carry.view.cards) && Array.isArray(carry.view.warnings)) {
    try {
      showResult(carry.view);
      if (carry.saved && Array.isArray(carry.saved.files)) { saved = carry.saved; savedLine(saved); }
      // The notes under the cards and the list of things to fix were said by main in the language the look was made in:
      // main says them again in this one, from the same page, with nothing fetched.
      const carried = carry.view;
      Promise.resolve(api.viewAgain ? api.viewAgain() : null).then((out) => {
        if (out && out.ok && out.view && shown === carried) { shown = out.view; drawAll(); }
      }).catch(() => {});
    } catch (err) { again(); }
  } else if (typeof carry.address === 'string') address.value = carry.address;
}
restore();

// Last, so everything it uses is defined before a flow's page arrives.
// Opened by a flow for one step: the page handed in takes the dropped-file path, and a flow that
// carries a web address loads it as a typed one that was said yes to (the flow's author chose it;
// "pages on this computer only" still refuses it). A bar says where this is, and Done and Skip
// answer (the kit's turn part). Outside a flow it does nothing.
const takeTurn = (info) => {
  if (info && info.address && !(info.files && info.files.length)) lookAt({ address: info.address, consent: true });
  return info;
};
const belt = Kit.turn({
  bridge: {
    current: () => Promise.resolve((api.turn ? api.turn.current() : null)).then(takeTurn),
    answer: (a) => (api.turn ? api.turn.answer(a) : { ok: false }),
    onTurn: (cb) => (api.turn ? api.turn.onTurn((info) => cb(takeTurn(info))) : () => {}),
  },
  onFiles: (paths) => lookAt({ file: paths[0] }),
});

#!/usr/bin/env node
'use strict';

/*
 * Just Peek on the command line.
 *
 * The decisions live in plan.js and cards.js and the work in engine.cjs, none
 * of which knows about Electron, so this is a wrapper rather than a second
 * implementation: the window and this make identical cards from identical
 * input. With --json stdout is JSON lines and nothing else (CONTRACT.md
 * section 7); progress goes to stderr.
 */

const fs = require('node:fs');
const path = require('node:path');

const plan = require('./plan.js');
const engine = require('./engine.cjs');
const { switchOn } = require('./kit/options.cjs');

const VERSION = require('../package.json').version;

const OPTIONS = [
  { flags: ['-o', '--out', '--export'], name: 'out', metavar: 'folder', type: 'path', default: null,
    help: 'write the cards as pictures into this folder (made if it is missing); for a list file, one folder per page inside it. Nothing is written without it. A file already there is never overwritten: a new one is named "name 2". --export is the old name.' },
  { flags: ['--dry-run'], name: 'dry-run', type: 'boolean', help: 'look at the page and say which pictures would be written and where (a new folder beside the page, "name (share cards)", unless -o names one), and write nothing. It still fetches the page, as any look does.' },
  { flags: ['--solid-only'], name: 'solid-only', type: 'boolean', help: 'draw only the places whose cards come from published documentation (facebook, google).' },
  { flags: ['--twitter-image'], name: 'twitter-image', type: 'boolean', help: 'fetch twitter:image when it differs from og:image, so the X card is drawn from the picture X reads first. This is the default; one more request, still only what the page names.' },
  { flags: ['--no-twitter-image'], name: 'no-twitter-image', type: 'boolean', help: 'do not fetch twitter:image: the X card is drawn from og:image, and a warning says X reads the other one first.' },
  { flags: ['--as'], name: 'as', metavar: 'who', type: 'string', default: 'each', values: plan.FETCH_AS_IDS,
    help: `who the page is fetched as: each (default: every place's cards are made from the page as that place's own crawler is given it), one place (${plan.PLATFORM_IDS.join(', ')}: everything from that crawler's view), or plain (as Just Peek itself). A page may answer a crawler differently from a visitor (a framework that streams its tags into the body, a site that checks who asks), and the warnings say when it does.` },
  { flags: ['--site'], name: 'site', metavar: 'address=folder', type: 'string', repeatable: true, default: null,
    help: 'pictures and icons a page names on this address are read from a folder (or a local server address) instead of online, for checking a picture that is not live yet: --site https://example.com=./site. A folder is read from, never written to. Repeat for more than one.' },
  { flags: ['--platform'], name: 'platform', metavar: 'a,b', type: 'string', default: null, values: plan.PLATFORM_IDS,
    help: `only these places, comma separated: ${plan.PLATFORM_IDS.join(', ')}. Default all.` },
  { flags: ['--dark'], name: 'dark', type: 'boolean', help: 'dark cards only.' },
  { flags: ['--light'], name: 'light', type: 'boolean', help: 'light cards only. Neither flag: both.' },
  { flags: ['--format'], name: 'format', metavar: 'name', type: 'string', default: 'png', values: ['png', 'svg'],
    help: 'with --export: png (default) or svg. PNG needs Electron to draw with (the app\'s own, or one an npm install fetches once); without it SVG is written and the run ends with code 3.' },
  { flags: ['--no-fetch'], name: 'no-fetch', type: 'boolean', help: 'never touch the network: a web address is then refused (exit 2). A local file never touches the network for the page; the one exception is the first PNG export from an npm install fetching Electron, which this stops.' },
  { flags: ['--json'], name: 'json', type: 'boolean', help: 'results as JSON lines on stdout, and nothing else there.' },
  { flags: ['--progress'], name: 'progress', type: 'boolean', help: 'with --json, progress as JSON lines on stderr. A run over a list, or one that writes pictures, shows progress without it (--quiet turns that off); this asks for it on any run.' },
  { flags: ['--quiet'], name: 'quiet', type: 'boolean', help: 'nothing on stderr but errors.' },
  { flags: ['-h', '--help'], name: 'help', type: 'boolean', help: 'this, and nothing else.' },
  { flags: ['-V', '--version'], name: 'version', type: 'boolean', help: 'the version number.' },
  { flags: ['--describe'], name: 'describe', type: 'boolean', help: 'what this command line accepts and promises, as JSON.' },
];

const EXIT = [
  { code: 0, meaning: 'Done. Warnings about the page are the answer, not a failure.' },
  { code: 1, meaning: 'Failed: the page could not be read or fetched.' },
  { code: 2, meaning: 'Usage: a bad option, no input, an export path that is a file, or --no-fetch with a web address. Nothing was started.' },
  { code: 3, meaning: 'Partly done: the page was read and some of the export was not made (no PNG drawing available, so SVG was written). Each is named.' },
  { code: 129, meaning: 'Stopped by a hang-up.' },
  { code: 130, meaning: 'Stopped with Ctrl-C.' },
  { code: 143, meaning: 'Stopped by a terminate signal.' },
];

class UsageError extends Error {
  constructor(message) { super(message); this.code = 'usage'; }
}

function parseArgs(argv) {
  const parsed = { inputs: [], export: null, dryRun: false, solidOnly: false, twitterImage: null, as: 'each', sites: [], platforms: null, dark: false, light: false, format: 'png', noFetch: false, json: false, quiet: false, progress: false };
  let optionsDone = false;
  for (let i = 0; i < argv.length; i++) {
    let flag = argv[i];
    let inline = null;
    if (optionsDone) { parsed.inputs.push(flag); continue; }
    if (flag === '--') { optionsDone = true; continue; }
    if (flag.startsWith('--')) {
      const eq = flag.indexOf('=');
      if (eq > 0) { inline = flag.slice(eq + 1); flag = flag.slice(0, eq); }
    }
    const value = () => {
      const next = inline !== null ? inline : argv[++i];
      if (next === undefined || next === '' || next.startsWith('-')) throw new UsageError(`${flag} needs a value.`);
      return next;
    };
    const on = () => switchOn(flag, inline, UsageError);
    switch (flag) {
      case '-o': case '--out': case '--export': parsed.export = value(); break;
      case '--dry-run': parsed.dryRun = on(); break;
      case '--solid-only': parsed.solidOnly = on(); break;
      case '--twitter-image': parsed.twitterImage = on(); break;
      case '--no-twitter-image': parsed.twitterImage = on() ? false : null; break;
      case '--as': parsed.as = value().trim().toLowerCase(); break;
      case '--site': {
        const given = value();
        const cut = given.indexOf('=', given.indexOf('://') + 1 || 0);
        if (cut <= 0 || cut === given.length - 1) throw new UsageError('--site wants an address and a folder (or a local address) joined by =, like https://example.com=./site.');
        parsed.sites.push({ from: given.slice(0, cut), to: given.slice(cut + 1) });
        break;
      }
      case '--platform': parsed.platforms = value().split(',').map((s) => s.trim().toLowerCase()).filter(Boolean); break;
      case '--dark': parsed.dark = on(); break;
      case '--light': parsed.light = on(); break;
      case '--format': parsed.format = value().toLowerCase(); break;
      case '--no-fetch': parsed.noFetch = on(); break;
      case '--json': parsed.json = on(); break;
      case '--progress': parsed.progress = on(); break;
      case '--quiet': parsed.quiet = on(); break;
      // Answered before this, unless written as off.
      case '-h': case '--help': case '-V': case '--version': case '--describe': on(); break;
      default:
        if (flag.startsWith('-') && flag !== '-') throw new UsageError(`I do not know the option ${flag}.`);
        parsed.inputs.push(flag);
    }
  }
  if (parsed.platforms) {
    if (!parsed.platforms.length) throw new UsageError('--platform needs at least one name.');
    for (const id of parsed.platforms) {
      if (!plan.platformById(id)) throw new UsageError(`--platform ${id}: pick from ${plan.PLATFORM_IDS.join(', ')}.`);
    }
  }
  if (!plan.FETCH_AS_IDS.includes(parsed.as)) throw new UsageError(`--as ${parsed.as}: pick from ${plan.FETCH_AS_IDS.join(', ')}.`);
  if (!['png', 'svg'].includes(parsed.format)) throw new UsageError('--format: pick png or svg.');
  if (parsed.inputs.length !== 1) throw new UsageError(parsed.inputs.length ? 'Give me one web address, one HTML file, or one list file.' : 'Give me a web address, an HTML file or a list file to preview.');
  if (parsed.export === '-') throw new UsageError('Cards are pictures, so they cannot go to stdout. Name a folder with -o.');
  return parsed;
}

/* --- saying what happened ---------------------------------------------- */

function many(n, one, plural = `${one}s`) { return `${n} ${n === 1 ? one : plural}`; }

// A page's own text must not be able to forge a line or move the cursor.
function shown(text) {
  // eslint-disable-next-line no-control-regex
  return String(text == null ? '' : text).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, (c) => {
    const code = c.charCodeAt(0);
    return code === 10 ? '\\n' : code === 13 ? '\\r' : code === 9 ? '\\t' : `\\u${code.toString(16).padStart(4, '0')}`;
  });
}

const report = {
  on: false,
  counts: { results: 0, skipped: 0, failed: 0 },
  line(object) { if (this.on) process.stdout.write(`${JSON.stringify(object)}\n`); },
  result(object) { this.counts.results++; this.line({ type: 'result', ok: true, ...object }); },
  error(code, message, extra = {}) { this.counts.failed++; this.line({ type: 'error', ok: false, code, message, ...extra }); },
  done(exit) { this.line({ type: 'done', ok: exit === 0, ...this.counts, exit }); },
};

// A run that takes a while (a list of pages, or one that writes pictures) says how far it is without being asked;
// --progress asks for it on any run, and --quiet turns it off.
const wantsProgress = (parsed) => !parsed.quiet && (parsed.progress || running.long);

function reporter(parsed) {
  if (!wantsProgress(parsed)) return () => {};
  let last = -1; let lastStage = '';
  return ({ stage, fraction, name }) => {
    const percent = Math.round(Math.min(1, fraction || 0) * 100);
    if (percent === last && stage === lastStage) return;
    last = percent; lastStage = stage;
    if (parsed.json) {
      const extra = running.page ? { index: running.page.index, of: running.page.of } : {};
      process.stderr.write(`${JSON.stringify({ type: 'progress', stage, percent, ...extra })}\n`);
    } else if (percent === 0 && stage !== 'cards' && stage !== 'export') {
      process.stderr.write(`  ${{ page: 'reading the page', image: 'fetching the picture', icon: 'fetching the icon' }[stage] || stage}${name ? `: ${shown(name)}` : ''}\n`);
    }
  };
}

function say(parsed, text) {
  if (!parsed.quiet && !parsed.json) process.stderr.write(`${text}\n`);
}

const TAGS_WANTED = ['title', 'description', 'og:title', 'og:description', 'og:image', 'og:url', 'twitter:card', 'canonical', 'icon'];

const running = { ctl: null, signal: null, long: false, page: null, writing: false };

/* --- the one command --------------------------------------------------- */

const isWebAddress = (s) => plan.readAddress(s, fs.existsSync(s)).kind === 'url';

/**
 * A list file: one address or page per line, blank lines and # comments skipped. The same format
 * Just Shots reads, so one list serves both. A line that is a path is taken from the list's own
 * folder when it is found there.
 */
function readList(file) {
  const dir = path.dirname(path.resolve(file));
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch (e) { throw Object.assign(new Error(engine.plainError(e, { name: path.basename(file), doing: 'read' })), { code: 'unreadable' }); }
  const lines = text.split(/\r?\n/).map((l) => l.replace(/\s+#.*$/, '').trim()).filter((l) => l && !l.startsWith('#'));
  if (!lines.length) throw new UsageError(`${path.basename(file)} has no addresses in it.`);
  if (lines.length > 200) throw new UsageError(`${path.basename(file)} lists ${lines.length} pages; the most one run takes is 200.`);
  return lines.map((l) => {
    // A name found beside the list is that page, even when it looks like a host name (index.html).
    if (/^https?:\/\//i.test(l)) return l;
    const beside = path.resolve(dir, l);
    return fs.existsSync(beside) ? beside : l;
  });
}

const isListFile = (input) => /\.txt$/i.test(input) && fs.existsSync(input) && fs.statSync(input).isFile();

async function preview(parsed) {
  const input = engine.pageIn(parsed.inputs[0]);
  if (parsed.export && fs.existsSync(parsed.export) && !fs.statSync(parsed.export).isDirectory()) {
    throw new UsageError(`${path.basename(parsed.export)} is a file, not a folder. Choose a folder for -o.`);
  }
  if (isListFile(input)) {
    const list = readList(input).map(engine.pageIn);
    running.long = true;
    return previewMany(parsed, list);
  }
  running.long = !!parsed.export && !parsed.dryRun;
  return previewOne(parsed, input, { folder: parsed.export || null });
}

// A list: each page in turn. One failing does not stop the rest; the exit says how it went.
async function previewMany(parsed, list) {
  let worst = 0; let failed = 0;
  // Every page's folder is claimed here, before any is made, so a dry run names the folders a real run makes.
  const folders = parsed.export ? engine.planFolders(path.resolve(parsed.export), list) : [];
  const images = new Map();
  for (const [i, entry] of list.entries()) {
    if (running.signal) break;
    running.page = { index: i + 1, of: list.length };
    const began = Date.now();
    try {
      const code = await previewOne(parsed, entry, { folder: parsed.export ? folders[i] : null, images, label: `${i + 1} of ${list.length}` });
      worst = Math.max(worst, code);
      if (wantsProgress(parsed)) {
        const seconds = Math.round((Date.now() - began) / 100) / 10;
        if (parsed.json) process.stderr.write(`${JSON.stringify({ type: 'progress', stage: 'page-done', percent: 100, index: i + 1, of: list.length, seconds })}\n`);
        else process.stderr.write(`  done in ${seconds} s\n`);
      }
    } catch (err) {
      if (err.cancelled || running.signal) throw err;
      failed++;
      const code = ['missing', 'not-html', 'unreadable', 'offline', 'fetch-failed', 'blocked', 'too-big', 'export-failed', 'usage'].includes(err.code) ? err.code : 'failed';
      report.error(code, sentence(err), { input: engine.hidden(entry) });
      process.stderr.write(`${code}: ${shown(engine.hidden(entry))}: ${sentence(err)}\n`);
    }
  }
  running.page = null;
  sharedPictures(parsed, images, list.length);
  if (failed === list.length) return 1;
  return failed ? 3 : worst;
}

// Several pages of a list naming one picture is a thing to say once, about the list: whoever shares them
// gets the same card for every page.
function sharedPictures(parsed, images, pages) {
  const shared = [...images.entries()].filter(([, who]) => who.length > 1);
  if (!shared.length) return;
  const warnings = shared.map(([asked, who]) => [engine.hidden(asked), who]).map(([url, who]) => ({
    code: 'shared-image', id: 'shared-image', severity: 'warn', platform: null, image: url, pages: who,
    message: `${who.length} of the ${pages} pages name the same picture (${url}), so they will all look the same when shared.`,
    fix: 'Give each page its own picture, at least the ones that are shared most.',
  }));
  report.line({ type: 'result', ok: true, tool: 'justpeek', version: VERSION, action: 'list', input: parsed.inputs[0], pages, warnings, problems: 0, warns: warnings.length });
  if (!parsed.json) {
    const out = ['', 'Across the list:'];
    for (const w of warnings) out.push(`  warn    ${w.message} ${w.fix}`);
    process.stdout.write(`${out.join('\n')}\n`);
  }
}

async function previewOne(parsed, input, { folder, images = null, label = null }) {
  if (parsed.noFetch && isWebAddress(input)) {
    throw Object.assign(new UsageError('That is a web address and --no-fetch is on, so nothing was fetched. Open a local HTML file instead.'), { code: 'offline' });
  }

  running.ctl = engine.control();
  if (running.signal) running.ctl.cancel();
  const onProgress = reporter(parsed);
  const dark = parsed.dark && !parsed.light ? 'dark' : parsed.light && !parsed.dark ? 'light' : 'both';
  const writing = !!folder && !parsed.dryRun;
  say(parsed, `${label ? `[${label}] ` : ''}Looking at ${shown(engine.hidden(input))}`);
  let look;
  try {
    look = await engine.look(input, { platforms: parsed.platforms, dark, keepImage: writing, fetch: !parsed.noFetch, solidOnly: parsed.solidOnly || undefined, twitterImage: parsed.twitterImage === null ? undefined : parsed.twitterImage, as: parsed.as, site: parsed.sites.length ? parsed.sites : undefined, onProgress, ctl: running.ctl });
  } catch (err) {
    if (err.code === 'usage') throw new UsageError(err.message);
    throw err;
  }

  if (images && look.image && look.image.url) {
    images.set(look.imageKey, [...(images.get(look.imageKey) || []), engine.hidden(input)]);
  }
  let exported = null;
  let planned = null;
  let exitCode = 0;
  if (parsed.dryRun) {
    const where = folder || engine.defaultFolder(input);
    planned = engine.planExport(look, where, { format: parsed.format });
  } else if (writing) {
    say(parsed, `Writing the cards into ${folder}`);
    running.writing = true;
    try {
      // One plain line, on stderr only, before Electron is downloaded for the first time; nothing under --quiet or --json.
      // --no-fetch means no network at all, so nothing is downloaded either.
      const onFetch = ({ sizeMB, folder: where }) => {
        if (parsed.quiet || parsed.json) return;
        process.stderr.write(`Just Peek needs Electron to draw the cards as pictures. Getting it once (about ${Math.max(1, Math.round(Number(sizeMB) || 0))} MB) into ${shown(where)}.\n`);
      };
      exported = await engine.exportCards(look, folder, { format: parsed.format, onProgress, ctl: running.ctl, onFetch, download: !parsed.noFetch });
    } catch (err) {
      if (err.cancelled) throw err;
      if (err.code === 'usage') throw new UsageError(err.message);
      err.code = err.code || 'export-failed';
      throw err;
    }
    if (exported.skipped.length) exitCode = 3;
  }

  const missing = TAGS_WANTED.filter((t) => !look.meta.tagsFound.includes(t));
  const problems = look.warnings.filter((w) => w.severity === 'problem').length;
  const warns = look.warnings.filter((w) => w.severity === 'warn').length;
  const img = look.image;
  const written = exported ? exported.files : planned ? planned.files : [];
  report.result({
    // A card written as an SVG because it could not be drawn as a PNG is not a whole success for this page.
    ok: !(exported && exported.skipped.length),
    tool: 'justpeek', version: VERSION,
    action: 'look', input: engine.hidden(input),
    url: look.source.url, finalUrl: look.source.finalUrl, file: look.source.file, as: look.source.as,
    title: look.meta.og.title || look.meta.title, description: look.meta.og.description || look.meta.description,
    image: img ? { url: img.url, declared: img.declared, loaded: img.loaded, width: img.width, height: img.height, bytes: img.bytes, format: img.format, relative: img.relative, alt: look.meta.og.imageAlt || look.meta.twitter.imageAlt || null, transparent: img.transparent ? Math.round(img.transparent.share * 1000) / 1000 : null } : null,
    favicon: look.favicon ? { url: look.favicon.url, loaded: !!look.favicon.loaded } : null,
    fetched: look.fetched,
    tags: { found: look.meta.tagsFound, missing },
    cards: look.cards.map((c) => ({ key: c.key, platform: c.platform, theme: c.theme, layout: c.layout, titleCut: c.title.cut, descriptionCut: !!(c.description && c.description.cut), close: !!c.close, closeNote: c.closeNote || null, notes: c.notes || [], lostPercent: c.image ? c.image.lostPercent : 0 })),
    outputs: written.map((f) => ({ path: f.file, kind: 'card', platform: f.platform, theme: f.theme, format: f.format, bytes: f.bytes })),
    dryRun: !!parsed.dryRun,
    warnings: look.warnings.map((w) => ({ code: w.id, ...w })), problems, warns,
    export: exported,
  });
  if (exported && exported.skipped.length) {
    const n = exported.skipped.filter((s) => s.platform).length;
    report.error('export-failed', `No PNG could be drawn here, so ${many(n, 'card')} ${n === 1 ? 'was' : 'were'} written as SVG instead. Install the app, or use --format svg.`, { input: engine.hidden(input) });
    // The drawing step's own reason, said once, so a failure is never just "could not be drawn".
    const reason = ((exported.skipped.find((s) => s.reason && s.reason !== 'no-rasteriser') || {}).reason || '').split('\n')[0].slice(0, 300);
    if (!parsed.quiet) process.stderr.write(`export-failed: PNG could not be drawn${reason ? ` (${reason})` : ''}; SVG written instead.\n`);
  }
  if (!parsed.json) humanReport(look, exported, problems, warns, planned);
  return exitCode;
}

function humanReport(look, exported, problems, warns, planned) {
  const out = [];
  const meta = look.meta;
  out.push(shown(look.source.finalUrl || look.source.url || look.source.file));
  out.push(`  title:       ${shown(meta.og.title || meta.title || '(none)')}`);
  out.push(`  description: ${shown(meta.og.description || meta.description || '(none)')}`);
  const img = look.image;
  const named = img ? null : plan.imageRef(meta, null);
  const unread = named ? `${shown(named.url || named.declared)} (${plan.isAbsoluteHttp(named.url) ? 'online, not fetched' : 'not read'})` : '(none)';
  out.push(`  image:       ${img ? `${shown(img.url || img.declared)}${img.loaded ? ` (${img.width} by ${img.height} ${img.format}, ${img.bytes} bytes)` : ' (did not load)'}` : unread}`);
  const alt = meta.og.imageAlt || meta.twitter.imageAlt;
  if (alt) out.push(`  The picture's description: "${shown(alt)}"`);
  if (look.fetched.length) out.push(`  fetched:     ${many(look.fetched.length, 'thing')} from ${[...new Set(look.fetched.map((f) => { try { return new URL(f.url).host; } catch (e) { return f.url; } }).filter(Boolean))].map(shown).join(', ')}, ${look.options.as === 'each' ? "each place's cards as its own crawler" : look.options.as === 'plain' ? 'as Just Peek' : `as ${look.options.as}'s crawler`}`);
  else out.push('  fetched:     nothing (a local file)');
  // The places that are a close guess, not checked against the real app: said by name, one line per sentence.
  const guessed = new Map();
  for (const c of look.cards) if (c.close && c.closeNote) guessed.set(c.closeNote, [...(guessed.get(c.closeNote) || []).filter((l) => l !== c.label), c.label]);
  for (const [note, labels] of guessed) out.push(`  close:       ${labels.join(', ')}: ${note}`);
  // What the window says under each place's cards. A crop of 15 percent or more is already a warning below.
  const under = new Map();
  for (const c of look.cards) {
    const lost = c.image ? c.image.lostPercent : 0;
    const cropped = lost > 0 && lost < 15 ? [`The picture is cropped to fit; about ${lost} percent is lost.`] : [];
    for (const note of [...cropped, ...(c.notes || []).filter((n) => n !== c.closeNote)]) under.set(note, (under.get(note) || new Set()).add(c.label));
  }
  for (const [note, labels] of under) out.push(`  cards:       ${[...labels].join(', ')}: ${shown(note)}`);
  out.push('');
  if (!look.warnings.length) out.push('Nothing to fix.');
  else {
    out.push(`${many(problems, 'problem')}, ${many(warns, 'warning')}, ${many(look.warnings.length - problems - warns, 'note')}:`);
    for (const w of look.warnings) out.push(`  ${w.severity === 'problem' ? 'PROBLEM' : w.severity === 'warn' ? 'warn   ' : 'note   '} ${w.platform ? `[${w.platform}] ` : ''}${shown(w.message)}${w.fix ? ` ${shown(w.fix)}` : ''}${w.family === 'icons' ? ' Make them with Just Icons.' : ''}`);
  }
  if (exported) {
    out.push('');
    out.push(`${many(exported.files.length, 'card')} written to ${shown(exported.folder)}`);
    // A name already taken got a number: said by name, or the old pictures pass for the new ones.
    const renamed = exported.files.map((f) => path.basename(f.file)).filter((n, i) => n !== `${exported.files[i].platform}-${exported.files[i].theme}.${exported.files[i].format}`);
    if (renamed.length) out.push(`Files with their usual names were already there and were kept, so the new ones are: ${shown(renamed.join(', '))}`);
  }
  if (planned) {
    out.push('');
    out.push(`Dry run: ${many(planned.files.length, 'card')} would be written to ${shown(planned.folder)}. Nothing was written.`);
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

/* --- help, describe ---------------------------------------------------- */

function optionLines() {
  return OPTIONS.map((o) => {
    const left = o.flags.join(', ') + (o.metavar ? ` <${o.metavar}>` : '');
    return `  ${left.padEnd(26)} ${o.help}`;
  }).join('\n');
}

function helpText() {
  return `justpeek ${VERSION}: see how a link or a web page will look when it is shared.

Usage
  justpeek <address or file> [options]

Give it a web address, a local HTML file, or a .txt list of them (one per line, # comments). It reads the page's title,
description, image and icon, draws the card each place would show (iMessage,
WhatsApp, Discord, Slack, X, Facebook, LinkedIn, and Google's search result,
each light and dark) and says what is missing, cut off or the wrong size.
The cards are previews drawn by this tool, not copies of the real ones, and
none of them carries a platform's logo.

Options
${optionLines()}

The network. For a web address it fetches that one address, and then only the
image and icon the page itself names, on whatever site they are (which can be
another one). No cookies, no accounts, nothing sent about you, nothing else
contacted, no update check. A local file never touches the
network for the page. What it fetched is listed in the result.
One other download: installed from npm, the first PNG export gets Electron to
draw with, once, from Electron's release page on GitHub. --no-fetch stops it.

Exit status: 0 done, 1 the page could not be read, 2 usage, 3 partly done (the
export is SVG because no PNG could be drawn). Warnings about the page are the
answer, so they do not change the exit status. With --json every outcome, a bad
option included, is JSON lines on stdout ending in a "done" line.`;
}

function describe() {
  const pkg = require('../package.json');
  return {
    schema: 'ponderdev.cli-describe/1',
    name: 'justpeek',
    product: 'Just Peek',
    version: VERSION,
    licence: pkg.license,
    kit: require('./kit/scan.cjs').VERSION,
    command: 'justpeek',
    job: 'See how a link or a web page will look when shared on chat apps, social sites and search, and what to fix.',
    network: {
      fetches: true,
      scope: 'the address you give, and the images and icons that page itself names, on whatever site they are; nothing else',
      local: 'a local file never touches the network for the page; the one exception is the first PNG export from an npm install fetching Electron, which --no-fetch stops; --no-fetch refuses any request',
      file: 'src/net.cjs',
      electron: 'the one other download: installed from npm, the first PNG export fetches Electron once from github.com/electron/electron/releases (src/kit/own-electron.cjs), checks it against a pinned SHA-256 and keeps it in your user cache folder; never with --no-fetch',
    },
    accepts: { mediaTypes: ['text/html', 'text/uri-list', 'text/plain'], extensions: ['.html', '.htm', '.xhtml', '.txt'], urls: ['http', 'https'] },
    emits: { mediaTypes: ['image/png', 'image/svg+xml'], extensions: ['.png', '.svg'] },
    arguments: [{ name: 'input', type: 'url-or-path', required: true, repeatable: false, help: 'a web address (http or https), a local HTML file, or a .txt list file: one address or page per line, # comments (the format Just Shots reads too).' }],
    options: OPTIONS,
    output: { export: 'one picture per card in the folder, named platform-theme.png (or .svg); a name that is taken becomes "name 2"' },
    result: {
      fields: { tool: 'string', version: 'string', action: 'string', input: 'string', title: 'string or null', description: 'string or null', image: 'object or null', favicon: 'object or null', fetched: 'array of {url, role, status, bytes, redirects, error}', tags: '{found, missing}', cards: 'array', warnings: 'array of {code, id, severity, platform, message, where?, fix?}', problems: 'integer', warns: 'integer', outputs: 'array of {path, kind, platform, theme, format, bytes}', dryRun: 'boolean', export: 'object or null' },
      errors: {
        usage: 'the command line was wrong',
        missing: 'there is nothing at that path',
        'not-html': 'the input is not a web page',
        unreadable: 'the file could not be read',
        offline: 'a web address was given with --no-fetch',
        'fetch-failed': 'the page could not be fetched (not found, refused, too slow, a bad certificate)',
        blocked: 'the address is not one this tool will go to (not http or https, has a password in it, or points inward from a public page)',
        'too-big': 'reserved',
        cancelled: 'stopped by a signal',
        'export-failed': 'the export could not be made, or only as SVG (exit 3)',
        failed: 'anything else',
      },
    },
    needs: [],
    io: {
      stdin: 'never read',
      stdout: 'a short report; with --json, JSON lines and nothing else',
      stderr: 'messages for people; with --json and --progress, progress as JSON lines',
    },
    exitCodes: EXIT,
    guarantees: [
      'for a page, fetches only the address given and the images and icons that page names (on whatever site they are), over http or https, and lists each',
      'never follows a public page to a private or local address',
      'a local file never touches the network for the page; the one exception is the first PNG export from an npm install fetching Electron, which --no-fetch stops',
      'nothing is written unless -o is given, and then only into that folder; --dry-run writes nothing at all',
      'never writes over a file that exists',
      'drawn cards carry no platform logo or brand art',
      'no cookies, no telemetry, no update check',
      'never prompts',
    ],
  };
}

/* --- main -------------------------------------------------------------- */

function flagsPart(argv) {
  const at = argv.indexOf('--');
  return at < 0 ? argv : argv.slice(0, at);
}

function sentence(err) {
  return engine.plainError(err, { doing: err && /^(mkdir|write|link|rename|unlink|copyfile)/.test(err.syscall || '') ? 'write' : 'read' }).split('\n')[0];
}

async function main(argv) {
  // A switch that is on, alone or written =true, the way parseArgs reads it.
  const early = flagsPart(argv).map((a) => a.replace(/^(--[a-z-]+)=(true|yes|on|1)$/i, '$1'));
  if (early.includes('--help') || early.includes('-h')) { process.stdout.write(`${helpText()}\n`); return 0; }
  if (early.includes('--version') || early.includes('-V')) { process.stdout.write(`${VERSION}\n`); return 0; }
  if (early.includes('--describe')) { process.stdout.write(`${JSON.stringify(describe(), null, 2)}\n`); return 0; }

  report.on = early.includes('--json');

  for (const [signal, code] of [['SIGHUP', 129], ['SIGINT', 130], ['SIGTERM', 143]]) {
    process.on(signal, () => {
      running.signal = code;
      if (running.ctl) running.ctl.cancel();
      else { report.error('cancelled', 'Stopped.'); report.done(code); process.exit(code); }
    });
  }

  let exit;
  try {
    const parsed = parseArgs(argv);
    report.on = parsed.json;
    exit = await preview(parsed);
  } catch (err) {
    if (err.cancelled || running.signal) {
      exit = running.signal || 130;
      const stopped = running.writing || report.counts.results ? 'Stopped.' : 'Stopped. Nothing was kept.';
      report.error('cancelled', stopped);
      process.stderr.write(`${stopped}\n`);
    } else if (err instanceof UsageError || err.code === 'usage') {
      exit = 2;
      report.error(err.code === 'offline' ? 'offline' : 'usage', err.message);
      process.stderr.write(`${err.code === 'offline' ? 'offline' : 'usage'}: ${err.message}\n`);
    } else {
      exit = 1;
      const code = ['missing', 'not-html', 'unreadable', 'offline', 'fetch-failed', 'blocked', 'too-big', 'export-failed'].includes(err.code) ? err.code : 'failed';
      if (code === 'offline') exit = 2;
      report.error(code, sentence(err));
      process.stderr.write(`${code}: ${sentence(err)}\n`);
    }
  }
  report.done(exit);
  return exit;
}

main(process.argv.slice(2)).then((code) => {
  // Let stdout drain before exiting: a pipe can still hold the last line.
  process.exitCode = code;
}, (err) => {
  process.stderr.write(`failed: ${sentence(err)}\n`);
  process.exitCode = 1;
});

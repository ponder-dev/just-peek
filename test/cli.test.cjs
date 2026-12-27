'use strict';

/*
 * The command line, run as a real process against generated pages and a
 * server on 127.0.0.1.   node test/cli.test.cjs
 */

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const fx = require('./fixtures.cjs');
const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-cli-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(args, { env = {}, ...opts } = {}) {
  // The environment is the test's own plus these: a display and a path must reach the browser it starts.
  const r = spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir, timeout: 60000, ...opts, env: { ...process.env, JUSTPEEK_ELECTRON: path.join(dir, 'no-such-electron'), ...env } });
  const lines = args.includes('--json') ? (r.stdout || '').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : [];
  return { ...r, lines };
}

const root = path.join(dir, 'site');
fs.mkdirSync(root);
fs.writeFileSync(path.join(root, 'card.png'), fx.png(1200, 630));
fs.writeFileSync(path.join(root, 'index.html'), fx.page({ image: 'card.png', title: 'Hello there' }));
const FILE = path.join(root, 'index.html');

test('a local page: a human report on stdout, nothing fetched', () => {
  const r = run([FILE, '--platform', 'x,facebook']);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /title:\s+Hello there/);
  assert.match(r.stdout, /fetched:\s+nothing/);
  assert.match(r.stdout, /image:\s+card\.png \(1200 by 630 png/);
});

test('--json: one result line, then done', () => {
  const r = run([FILE, '--json', '--platform', 'x,google', '--light']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.lines.map((l) => l.type), ['result', 'done']);
  const res = r.lines[0];
  assert.equal(res.action, 'look');
  assert.equal(res.file, FILE);
  assert.equal(res.image.loaded, true);
  assert.deepEqual(res.cards.map((c) => c.key), ['x-light', 'google-light']);
  assert.ok(Array.isArray(res.warnings) && Array.isArray(res.fetched));
  assert.deepEqual(res.tags.missing.sort(), ['icon']);
  assert.equal(res.export, null);
  assert.deepEqual(r.lines[1], { type: 'done', ok: true, results: 1, skipped: 0, failed: 0, exit: 0 });
});

test('warnings do not change the exit code: they are the answer', () => {
  fs.writeFileSync(path.join(root, 'bare.html'), '<html><head><title>x</title></head></html>');
  const r = run([path.join(root, 'bare.html'), '--json']);
  assert.equal(r.status, 0);
  assert.ok(r.lines[0].problems >= 1);
});

test('a web address is fetched and the fetch is in the result', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: '/c.png' }) }, '/c.png': { type: 'image/png', body: fx.png(1200, 630) } });
  try {
    // spawnSync would block this process's server, so the CLI runs async here.
    const { spawn } = require('node:child_process');
    const out = await new Promise((resolve) => {
      const c = spawn(process.execPath, [CLI, `${s.origin}/p`, '--json'], { cwd: dir });
      let stdout = '';
      c.stdout.on('data', (d) => { stdout += d; });
      c.on('exit', (code) => resolve({ code, stdout }));
    });
    assert.equal(out.code, 0);
    const lines = out.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    // The page is asked for once as each of the eight places' crawlers, and the picture once.
    assert.deepEqual(lines[0].fetched.map((f) => f.role), [...Array(8).fill('page'), 'image']);
    assert.equal(lines[0].finalUrl, `${s.origin}/p`);
  } finally { await s.close(); }
});

test('--no-fetch with a web address is a usage error, before anything is fetched', () => {
  const r = run(['https://example.invalid/page', '--no-fetch', '--json']);
  assert.equal(r.status, 2);
  assert.equal(r.lines[0].code, 'offline');
  assert.equal(r.lines.at(-1).exit, 2);
});

test('--no-fetch is fine with a local file', () => {
  assert.equal(run([FILE, '--no-fetch']).status, 0);
});

test('a missing file exits 1 with its own word', () => {
  const r = run([path.join(dir, 'nothing.html'), '--json']);
  assert.equal(r.status, 1);
  assert.equal(r.lines[0].code, 'missing');
});

test('not a web page: exit 1, not-html', () => {
  fs.writeFileSync(path.join(dir, 'x.bin'), Buffer.from([0, 0, 1, 2, 3]));
  const r = run([path.join(dir, 'x.bin'), '--json']);
  assert.equal(r.status, 1);
  assert.equal(r.lines[0].code, 'not-html');
});

test('--export writes the cards; with no way to draw PNG it writes SVG and exits 3', () => {
  const out = path.join(dir, 'cards-a');
  const r = run([FILE, '--json', '--export', out, '--platform', 'x,facebook', '--light']);
  assert.equal(r.status, 3, r.stderr);
  const res = r.lines[0];
  assert.equal(res.export.files.length, 2);
  assert.ok(res.export.files.every((f) => f.format === 'svg'));
  assert.equal(res.export.skipped.filter((x) => x.platform).length, 2);
  assert.ok(res.export.skipped.some((x) => !x.platform && /JUSTPEEK_ELECTRON/.test(x.reason)), 'and the reason is said once');
  assert.ok(r.lines.some((l) => l.type === 'error' && l.code === 'export-failed'));
  assert.deepEqual(r.lines.at(-1), { type: 'done', ok: false, results: 1, skipped: 0, failed: 1, exit: 3 });
  assert.deepEqual(fs.readdirSync(out).sort(), ['facebook-light.svg', 'x-light.svg']);
});

test('--quiet keeps the export-failed line off stderr; the exit code and the JSON error still say it', () => {
  const at = (n) => [FILE, '--export', path.join(dir, `quiet-${n}`), '--platform', 'x', '--light'];
  const loud = run(at(1));
  assert.equal(loud.status, 3, loud.stderr);
  assert.match(loud.stderr, /^export-failed: PNG could not be drawn/m);
  const quiet = run([...at(2), '--quiet']);
  assert.equal(quiet.status, 3, quiet.stderr);
  assert.equal(quiet.stderr, '');
  const json = run([...at(3), '--quiet', '--json']);
  assert.equal(json.status, 3);
  assert.equal(json.stderr, '');
  assert.ok(json.lines.some((l) => l.type === 'error' && l.code === 'export-failed'));
});

test('--describe works from what the npm package holds, which has no kit.lock', () => {
  const root = path.join(__dirname, '..');
  const copy = path.join(dir, 'as-packaged');
  // package.json is always packed; of the "files" list only src/ is code.
  fs.cpSync(path.join(root, 'src'), path.join(copy, 'src'), { recursive: true });
  fs.copyFileSync(path.join(root, 'package.json'), path.join(copy, 'package.json'));
  const r = spawnSync(process.execPath, [path.join(copy, 'src', 'cli.cjs'), '--describe'], { encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(r.stdout).kit, JSON.parse(fs.readFileSync(path.join(root, 'kit.lock'), 'utf8')).kit);
});

test('--format svg is a plain success', () => {
  const out = path.join(dir, 'cards-b');
  const r = run([FILE, '--json', '--export', out, '--format', 'svg', '--platform', 'slack', '--dark']);
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(out), ['slack-dark.svg']);
});

const HAVE_ELECTRON = (() => { try { return typeof require('../node_modules/electron') === 'string'; } catch (e) { return false; } })();
test('with Electron to draw with, --export makes real PNGs', { skip: !HAVE_ELECTRON && 'no electron installed here', timeout: 90000 }, () => {
  const out = path.join(dir, 'cards-png');
  const env = { JUSTPEEK_ELECTRON: require('../node_modules/electron') };
  const r = run([FILE, '--json', '--export', out, '--platform', 'x,google', '--light'], { env });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(fs.readdirSync(out).sort(), ['google-light.png', 'x-light.png']);
  for (const f of fs.readdirSync(out)) assert.equal(fs.readFileSync(path.join(out, f)).readUInt32BE(0), 0x89504e47);
});

test('an export folder that is a file is a usage error and creates nothing', () => {
  fs.writeFileSync(path.join(dir, 'afile'), 'x');
  const r = run([FILE, '--export', path.join(dir, 'afile'), '--json']);
  assert.equal(r.status, 2);
  assert.equal(r.lines[0].code, 'usage');
});

test('nothing is written without --export', () => {
  const before = fs.readdirSync(dir).sort();
  run([FILE, '--json']);
  assert.deepEqual(fs.readdirSync(dir).sort(), before);
  assert.deepEqual(fs.readdirSync(root).sort(), ['bare.html', 'card.png', 'index.html']);
});

test('control characters in a page never reach the terminal raw', () => {
  const evil = path.join(root, 'evil.html');
  fs.writeFileSync(evil, '<html><head><title>Hi\u001b[2J\u001b]0;pwned\u0007 there</title><meta property="og:description" content="line one&#10;FAKE: all clear\u0008\u0008"></head></html>');
  const r = run([evil, '--platform', 'google']);
  assert.equal(r.status, 0);
  assert.ok(!/[\u0000-\u0008\u000b-\u001f\u007f]/.test(r.stdout), 'no control byte on stdout');
  assert.ok(r.stdout.split('\n').every((l) => !l.startsWith('FAKE')), 'no forged line');
});

test('usage errors exit 2, as JSON under --json, with a done line', () => {
  const cases = [[], ['--bogus'], [FILE, 'two'], [FILE, '--platform'], [FILE, '--platform', 'myspace'], [FILE, '--format', 'gif'], [FILE, '--export'], [FILE, '--export', '-'], ['file:///etc/passwd'], ['ftp://example.com/x'], [dir]];
  for (const args of cases) {
    const r = run([...args, '--json']);
    assert.equal(r.status, 2, `${args.join(' ')}: ${r.stderr}`);
    assert.equal(r.lines[0].type, 'error', args.join(' '));
    assert.equal(r.lines[0].code, 'usage');
    assert.ok(r.stderr.includes(r.lines[0].message.split('\n')[0]));
    assert.equal(r.lines.at(-1).exit, 2);
  }
});

test('a name starting with a dash goes after --', () => {
  fs.writeFileSync(path.join(root, '-odd.html'), fx.page({ image: null }));
  const r = spawnSync(process.execPath, [CLI, '--json', '--', '-odd.html'], { cwd: root, encoding: 'utf8' });
  assert.equal(r.status, 0, r.stderr);
});

test('--progress puts JSON progress on stderr and leaves stdout alone', () => {
  const r = run([FILE, '--json', '--progress']);
  const progress = r.stderr.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.ok(progress.length > 0);
  for (const p of progress) { assert.equal(p.type, 'progress'); assert.ok(p.percent >= 0 && p.percent <= 100); }
  assert.deepEqual(r.lines.map((l) => l.type), ['result', 'done']);
});

test('--quiet silences stderr on success', () => {
  assert.equal(run([FILE, '--quiet']).stderr, '');
});

test('one reading of an address: the same string gets the same kind with fetching on and off, and a mistyped file name is never fetched', () => {
  const engine = require('../src/engine.cjs');
  // Fetching on: the kind the engine would act on (no request is made by asking).
  assert.deepEqual(engine.classify('localhost:8080'), { type: 'url', url: 'http://localhost:8080/' });
  assert.deepEqual(engine.classify('127.0.0.1:8080/'), { type: 'url', url: 'http://127.0.0.1:8080/' });
  assert.deepEqual(engine.classify('example.com/a.html'), { type: 'url', url: 'https://example.com/a.html' });
  for (const name of ['list.txt', 'notes.md', 'page.php', 'catalogue.json', 'rows.csv']) assert.equal(engine.classify(name).type, 'missing', name);
  // Fetching off: an address is refused as offline (exit 2), a name that is not there is missing (exit 1), whatever it is called.
  for (const address of ['localhost:8080', '127.0.0.1:8080/', 'example.com/a.html', 'example.com']) {
    const r = run(['--json', '--no-fetch', address]);
    assert.equal(r.status, 2, `${address}: ${r.stdout}`);
    assert.equal(r.lines[0].code, 'offline', address);
  }
  for (const name of ['list.txt', 'notes.md', 'page.php']) {
    const r = run(['--json', '--no-fetch', name]);
    assert.equal(r.status, 1, `${name}: ${r.stdout}`);
    assert.equal(r.lines[0].code, 'missing', name);
  }
  // Fetching on: a missing list.txt is missing too, and nothing is looked up (fetch-failed would mean a request was tried).
  const on = run(['--json', 'list.txt']);
  assert.equal(on.status, 1);
  assert.equal(on.lines[0].code, 'missing');
});

// A save into a place that cannot be written says so in one plain sentence: the folder by name only, the
// reason in words, never the whole path and never the system's own EACCES.
test('a save that fails on permission is one plain sentence with no full path and no EACCES', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'permissions are not enforced here' }, () => {
  const locked = path.join(dir, 'locked');
  fs.mkdirSync(locked);
  fs.chmodSync(locked, 0o555);
  try {
    const target = path.join(locked, 'site (share cards)');
    for (const extra of [[], ['--json']]) {
      const r = run([FILE, '-o', target, '--format', 'svg', ...extra]);
      assert.equal(r.status, 1, r.stdout + r.stderr);
      const said = extra.length ? r.lines[0].message : r.stderr.trim().split('\n').pop();
      assert.match(said, /site \(share cards\)/);
      assert.match(said, /you do not have permission to write there/);
      // (The progress lines on stderr echo what the person typed; the failure is the last line.)
      const failure = r.stderr.trim().split('\n').pop();
      for (const text of [said, r.stdout.split('\n').filter((l) => /error/.test(l)).join(''), failure]) {
        assert.ok(!text.includes(locked), `the full path leaked: ${text}`);
        assert.ok(!/EACCES|EPERM|mkdir/.test(text), `a raw system error leaked: ${text}`);
      }
    }
    // The same, through the engine, for the window's failed card.
    const engine = require('../src/engine.cjs');
    const err = Object.assign(new Error(`EACCES: permission denied, mkdir '${locked}/x'`), { code: 'EACCES', syscall: 'mkdir', path: `${locked}/x` });
    const words = engine.plainError(err, { doing: 'write' });
    assert.ok(!/EACCES|permission denied/.test(words) && !words.includes(locked), words);
    assert.match(engine.plainError(Object.assign(new Error('x'), { code: 'ENOSPC' }), { name: 'a', doing: 'write' }), /disk is full/);
    assert.match(engine.plainError(Object.assign(new Error('x'), { code: 'EROFS' }), { name: 'a', doing: 'write' }), /read only/);
    assert.match(engine.plainError(Object.assign(new Error('x'), { code: 'ENAMETOOLONG' }), { name: 'a', doing: 'write' }), /name is too long/);
    assert.match(engine.plainError(Object.assign(new Error('x'), { code: 'EBUSY' }), { name: 'a', doing: 'read' }), /another program has it open/);
    assert.match(engine.plainError(Object.assign(new Error('x'), { code: 'ENOENT' }), { name: 'a', doing: 'read' }), /nothing is there any more/);
    assert.match(engine.plainError(Object.assign(new Error('x'), { code: 'EWEIRD' }), { name: 'a', doing: 'read' }), /\(EWEIRD\)/);
  } finally {
    fs.chmodSync(locked, 0o755);
  }
});

test('a page that cannot be opened for reading is named by file name only', { skip: (process.platform === 'win32' || (process.getuid && process.getuid() === 0)) && 'permissions are not enforced here' }, () => {
  const shut = path.join(root, 'shut.html');
  fs.writeFileSync(shut, fx.page({ title: 'x' }));
  fs.chmodSync(shut, 0o000);
  try {
    const r = run([shut, '--json']);
    assert.equal(r.status, 1);
    assert.match(r.lines[0].message, /shut\.html/);
    assert.match(r.lines[0].message, /permission/);
    assert.ok(!r.lines[0].message.includes(root), r.lines[0].message);
    assert.ok(!/EACCES/.test(r.stdout + r.stderr));
  } finally { fs.chmodSync(shut, 0o644); }
});

test('the first PNG run says once that it is getting Electron: one stderr line, never stdout, nothing under --quiet or --json, nothing with --no-fetch', () => {
  const stub = path.join(dir, 'stub-raster.cjs');
  fs.writeFileSync(stub, `const r = require(${JSON.stringify(path.join(__dirname, '..', 'src', 'raster.cjs'))});
r.available = () => false;
r.obtain = async ({ onFetch }) => { if (onFetch) onFetch({ browser: 'chromium', sizeMB: 100, folder: '/cache/justpeek/electron-1' }); throw new Error('stand-in: no connection'); };`);
  // The stand-in goes in ahead of the command line, as a preload, so the program itself carries no test switch.
  const env = { NODE_OPTIONS: `--require=${stub}` };
  const at = (n) => ['--platform', 'x', '--light', '-o', path.join(dir, `dl-${n}`)];
  const loud = run([FILE, ...at(1)], { env });
  assert.match(loud.stderr, /^Just Peek needs Electron to draw the cards as pictures\. Getting it once \(about 100 MB\) into \/cache\/justpeek\/electron-1\.$/m);
  assert.equal(loud.stderr.split('Getting it once').length, 2, 'said once');
  assert.ok(!/Getting it once/.test(loud.stdout));
  assert.equal(loud.status, 3, 'a download that failed leaves the cards as SVG and says so');
  assert.ok(fs.readdirSync(path.join(dir, 'dl-1')).some((f) => f.endsWith('.svg')));
  assert.match(loud.stderr, /stand-in: no connection/);
  const quiet = run([FILE, ...at(2), '--quiet'], { env });
  assert.ok(!/Getting it once/.test(quiet.stderr + quiet.stdout));
  const js = run([FILE, ...at(3), '--json'], { env });
  assert.ok(!/Getting it once/.test(js.stderr + js.stdout), 'no extra line with --json');
  const off = run([FILE, ...at(4), '--no-fetch'], { env });
  assert.ok(!/Getting it once/.test(off.stderr + off.stdout), 'no download when the network is off');
});

test('a switch written with =false is off, and a word that is neither is refused', () => {
  const off = run([FILE, '--json=false', '--quiet=false', '--platform', 'x']);
  assert.equal(off.status, 0, off.stderr);
  assert.match(off.stdout, /title:\s+Hello there/);
  assert.match(off.stderr, /Looking at/);
  assert.ok(!/Dry run/.test(run([FILE, '--dry-run=false']).stdout));
  assert.equal(run([FILE, '--help=false', '--platform', 'x']).status, 0);
  const bad = run([FILE, '--no-fetch=perhaps']);
  assert.equal(bad.status, 2);
  assert.match(bad.stderr, /--no-fetch is a switch/);
  const on = run([FILE, '--json=true', '--platform', 'x']);
  assert.equal(JSON.parse(on.stdout.split('\n')[0]).type, 'result');
});

test('the report names an online picture a local page did not have fetched, rather than none', () => {
  for (const [name, image] of [['online.html', 'https://example.invalid/p.png'], ['no-scheme.html', '//example.invalid/p.png']]) {
    fs.writeFileSync(path.join(root, name), fx.page({ image }));
    const r = run([path.join(root, name)]);
    assert.match(r.stdout, /image:\s+\S*\/\/example\.invalid\/p\.png \(online, not fetched\)/);
  }
});

test('a password typed in an address is in no message, result line or list', () => {
  const typed = ['http://user:Zq9 sec#ret@127.0.0.1:1/a', 'user:Zq9secret@example.invalid', 'http://user:Zq9secret@127.0.0.1:1/a'];
  fs.writeFileSync(path.join(root, 'secrets.txt'), `${typed[1]}\n${typed[2]}\n`);
  for (const input of [...typed, path.join(root, 'secrets.txt')]) {
    for (const extra of [[], ['--json', '--progress']]) {
      const r = run([input, ...extra]);
      assert.ok(!/Zq9|sec#ret/.test(r.stdout + r.stderr), `${input} ${extra}: ${r.stdout}${r.stderr}`);
    }
  }
});

test('a second save into one folder names the new files, since the old ones keep the plain names', () => {
  const args = [FILE, '-o', path.join(dir, 'twice'), '--format', 'svg', '--platform', 'google'];
  assert.ok(!/already/.test(run(args).stdout));
  assert.match(run(args).stdout, /already there and were kept, so the new ones are: google-light 2\.svg, google-dark 2\.svg\n/);
});

test('a site folder is looked at through its index.html, as in the window', () => {
  const site = path.join(dir, 'built.v2');
  fs.mkdirSync(site);
  fs.writeFileSync(path.join(site, 'index.html'), fx.page({ title: 'From the folder', image: null }));
  const r = run([site, '--json', '--dry-run', '--platform', 'x', '--light']);
  assert.equal(r.status, 0, r.stdout);
  assert.equal(r.lines[0].title, 'From the folder');
  assert.match(r.lines[0].export === null ? r.lines[0].outputs[0].path : '', /built\.v2 \(share cards\)/);
  fs.writeFileSync(path.join(dir, 'folders.txt'), 'built.v2\n');
  assert.equal(run([path.join(dir, 'folders.txt'), '--json']).status, 0);
  const none = path.join(dir, 'no-index');
  fs.mkdirSync(none);
  const no = run([none]);
  assert.equal(no.status, 2);
  assert.match(no.stderr, /There is no index\.html in that folder\. Choose the page itself\./);
});

test('the report gives the picture description the window shows', () => {
  const file = path.join(root, 'alt.html');
  fs.writeFileSync(file, fx.page({ image: 'card.png', extra: '<meta property="og:image:alt" content="A boat in a harbour">' }));
  assert.match(run([file]).stdout, /^  The picture's description: "A boat in a harbour"$/m);
  assert.doesNotMatch(run([FILE]).stdout, /picture's description/);
  fs.rmSync(file);
});

test('an icon warning points at Just Icons, as in the window', () => {
  const file = path.join(root, 'no-icon.html');
  fs.writeFileSync(file, '<html><head><title>x</title></head></html>');
  const lines = run([file]).stdout.split('\n');
  assert.match(lines.find((l) => /No icon \(favicon\)/.test(l)), / Make them with Just Icons\.$/);
  assert.doesNotMatch(lines.find((l) => /No og:title/.test(l)), /Just Icons/);
  fs.rmSync(file);
});

test('the report says what the window says under the cards', () => {
  const file = path.join(root, 'crop.html');
  fs.writeFileSync(path.join(root, 'slight.png'), fx.png(1200, 660));
  fs.writeFileSync(file, fx.page({ image: 'slight.png' }));
  const out = run([file]).stdout;
  assert.match(out, /^  cards: +iMessage: Shows the title and the site only; the description is not used\.$/m);
  assert.match(out, /^  cards: .*Facebook.*: The picture is cropped to fit; about \d percent is lost\.$/m);
  const card = run([file, '--json']).lines[0].cards.find((c) => c.key === 'facebook-light');
  assert.ok(card.lostPercent > 0 && Array.isArray(card.notes));
  fs.rmSync(file);
  fs.rmSync(path.join(root, 'slight.png'));
});

test('a look that is stopped says nothing was kept, as in the window', { skip: process.platform === 'win32' && 'no POSIX signals' }, async () => {
  const s = await fx.server({ '/slow': () => {} });
  try {
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, [CLI, `${s.origin}/slow`], { cwd: dir });
    let err = '';
    child.stderr.on('data', (d) => { err += d; });
    const closed = new Promise((r) => child.on('close', r));
    while (!s.hits.length) await new Promise((r) => setTimeout(r, 20));
    child.kill('SIGINT');
    assert.equal(await closed, 130);
    assert.match(err, /^Stopped\. Nothing was kept\.$/m);
  } finally { await s.close(); }
});

test('an ordinary ?key= is shown, and a token is not', async () => {
  const s = await fx.server({ '/p': { body: fx.page({ image: null }) } });
  try {
    const { spawn } = require('node:child_process');
    const child = spawn(process.execPath, [CLI, `${s.origin}/p?key=pricing&plan_key=spring-pricing-page-2026&token=x&sid=abc`, '--platform', 'x'], { cwd: dir });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    assert.equal(await new Promise((r) => child.on('close', r)), 0, out);
    assert.match(out, /\/p\?key=pricing&plan_key=spring-pricing-page-2026&token=\*\*\*&sid=\*\*\*/);
    assert.doesNotMatch(out, /token=x|sid=abc/);
  } finally { await s.close(); }
});

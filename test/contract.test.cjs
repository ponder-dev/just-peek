'use strict';

/*
 * The command-line contract every Just tool promises, so a script, an
 * assistant or the tool belt can drive it without guessing.
 *
 *   node test/contract.test.cjs
 */

const assert = require('node:assert/strict');
const { test, after } = require('node:test');
const { spawn, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const fx = require('./fixtures.cjs');
const CLI = path.join(__dirname, '..', 'src', 'cli.cjs');
const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-contract-')));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

function run(args, opts = {}) {
  return spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', cwd: dir, timeout: 60000, ...opts });
}

test('--help, --version and --describe answer first and do no work, and no request', async () => {
  const s = await fx.server({});
  try {
    const placements = [
      (flag) => ['--no-such-option', 'missing.html', flag],
      (flag) => [`${s.origin}/page`, '--bogus', flag],
      (flag) => [`${s.origin}/page`, flag, '--export', '-'],
    ];
    for (const flag of ['--help', '-h', '--version', '-V', '--describe']) {
      for (const args of placements.map((p) => p(flag))) {
        const before = fs.readdirSync(dir).sort();
        const r = spawnSync(process.execPath, [CLI, ...args], { cwd: dir, encoding: 'utf8', timeout: 5000, stdio: ['pipe', 'pipe', 'pipe'] });
        assert.equal(r.status, 0, `${args.join(' ')}: ${r.stderr}`);
        assert.equal(r.stderr, '');
        assert.deepEqual(fs.readdirSync(dir).sort(), before);
      }
    }
    assert.equal(s.hits.length, 0, 'not one request');
  } finally { await s.close(); }
});

test('--describe is the shared schema, matches --help, and declares the network exception', () => {
  const d = JSON.parse(run(['--describe']).stdout);
  assert.equal(d.schema, 'ponderdev.cli-describe/1');
  assert.equal(d.name, 'justpeek');
  assert.equal(d.command, 'justpeek');
  assert.equal(d.product, 'Just Peek');
  assert.equal(d.version, require('../package.json').version);
  assert.equal(typeof d.network, 'object', 'the one tool of the family that is not network: false');
  assert.equal(d.network.fetches, true);
  assert.equal(d.network.file, 'src/net.cjs');
  assert.match(d.network.scope, /address you give/);
  assert.equal(d.kit, JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'kit.lock'), 'utf8')).kit);
  assert.deepEqual(d.needs, []);
  assert.ok(d.accepts && d.emits && d.result && d.result.fields && d.guarantees.length);
  const help = run(['--help']).stdout;
  for (const o of d.options) for (const f of o.flags) assert.ok(help.includes(f), `--help lists ${f}`);
  assert.deepEqual(d.exitCodes.map((e) => e.code), [0, 1, 2, 3, 129, 130, 143]);
  assert.ok(!d.options.some((o) => o.flags.includes('-q')));
  assert.ok(d.guarantees.some((g) => /no platform logo/.test(g)));
});

test('the network is in two files: net.cjs for pages, kit/own-electron.cjs for getting Electron once', () => {
  const NET = /\bfetch\s*\(|XMLHttpRequest|\bWebSocket\b|EventSource|sendBeacon|require\(\s*['"](?:node:)?(?:http|https|net|tls|dgram)['"]\s*\)|from\s+['"](?:node:)?(?:http|https|net|tls|dgram)['"]/;
  const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? (e.name === 'kit' && d.endsWith('renderer') ? [] : walk(path.join(d, e.name))) : [path.join(d, e.name)]));
  const src = path.join(__dirname, '..', 'src');
  const hits = walk(src).filter((f) => /\.(js|cjs|mjs|html)$/.test(f) && NET.test(fs.readFileSync(f, 'utf8'))).map((f) => path.relative(src, f));
  assert.deepEqual(hits, [path.join('kit', 'own-electron.cjs'), 'net.cjs']);
  // The Electron download never carries a page address or anything about the person, and nothing in it loads a page.
  const own = fs.readFileSync(path.join(src, 'kit', 'own-electron.cjs'), 'utf8');
  assert.ok(!/require\(['"]\.\.?\/(?:net|engine|plan)/.test(own));
  assert.equal(JSON.parse(fs.readFileSync(path.join(src, 'electron-pins.json'), 'utf8')).version, require('../package.json').devDependencies.electron);
});

test('a result line carries what was looked at, what was fetched, and the cards', () => {
  const file = path.join(dir, 'a.html');
  fs.writeFileSync(file, fx.page({ image: null }));
  const r = run([file, '--json']);
  const [result, done] = r.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
  assert.equal(result.type, 'result');
  assert.equal(result.ok, true);
  assert.equal(result.input, file);
  assert.deepEqual(result.fetched, []);
  assert.equal(result.cards.length, 16);
  assert.deepEqual(done, { type: 'done', ok: true, results: 1, skipped: 0, failed: 0, exit: 0 });
  assert.equal(r.stderr, '');
});

test('fetching reports each address, and a page that cannot be read is exit 1', async () => {
  const s = await fx.server({ '/gone': { status: 404, body: 'no' } });
  try {
    const out = await new Promise((resolve) => {
      const c = spawn(process.execPath, [CLI, `${s.origin}/gone`, '--json'], { cwd: dir });
      let stdout = ''; let stderr = '';
      c.stdout.on('data', (d) => { stdout += d; }); c.stderr.on('data', (d) => { stderr += d; });
      c.on('exit', (code) => resolve({ code, stdout, stderr }));
    });
    assert.equal(out.code, 1);
    const lines = out.stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
    assert.equal(lines[0].code, 'fetch-failed');
    assert.match(lines[0].message, /404/);
    assert.match(out.stderr, /^fetch-failed: /m);
    assert.deepEqual(lines.at(-1), { type: 'done', ok: false, results: 0, skipped: 0, failed: 1, exit: 1 });
  } finally { await s.close(); }
});

/*
 * Stopped halfway, a run exits with the signal's code and leaves no part file.
 * A server that never answers keeps the look going until the signal lands.
 */
for (const [signal, code] of [['SIGTERM', 143], ['SIGINT', 130], ['SIGHUP', 129]]) {
  test(`${signal} stops a look, leaves nothing behind, and exits ${code}`, { skip: process.platform === 'win32', timeout: 30000 }, async () => {
    const s = await fx.server({ '/slow': { body: fx.page({}), delayMs: 20000 } });
    try {
      const before = fs.readdirSync(dir).sort();
      const child = spawn(process.execPath, [CLI, `${s.origin}/slow`, '--json', '--export', path.join(dir, `never-${code}`)], { cwd: dir });
      let stdout = '';
      child.stdout.on('data', (d) => { stdout += d; });
      await new Promise((resolve) => { const t = setInterval(() => { if (s.hits.length) { clearInterval(t); resolve(); } }, 20); });
      child.kill(signal);
      const status = await new Promise((resolve) => child.on('exit', (c) => resolve(c)));
      assert.equal(status, code);
      const lines = stdout.split('\n').filter(Boolean).map((l) => JSON.parse(l));
      assert.equal(lines[0].code, 'cancelled');
      assert.equal(lines.at(-1).exit, code);
      assert.deepEqual(fs.readdirSync(dir).sort(), before, 'no folder, no part file');
    } finally { await s.close(); }
  });
}

test('the same page gives the same cards twice', () => {
  const file = path.join(dir, 'same.html');
  fs.writeFileSync(file, fx.page({ image: null, title: 'Same' }));
  const a = JSON.parse(run([file, '--json']).stdout.split('\n')[0]);
  const b = JSON.parse(run([file, '--json']).stdout.split('\n')[0]);
  assert.deepEqual(a, b);
});

test('wherever the network is described, it says pictures and icons come from whatever site they are on', () => {
  const root = path.join(__dirname, '..');
  const said = { '--help': run(['--help']).stdout, '--describe': JSON.parse(run(['--describe']).stdout).network.scope };
  for (const f of ['README.md', 'agents/skills/justpeek/SKILL.md', 'CONTRACT.md', 'SWITCHES.md', 'THIRD-PARTY-NOTICES.md']) said[f] = fs.readFileSync(path.join(root, f), 'utf8');
  for (const [where, text] of Object.entries(said)) {
    assert.ok(!/no\s+other\s+site|no\s+third\s+party,|no\s+analytics,\s+no\s+third\s+party/i.test(text), `${where} says no other site is contacted`);
    assert.match(text, /whatever\s+site/i, where);
  }
});

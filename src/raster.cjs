'use strict';

/*
 * Draws SVG cards as PNG for the command line, which has no browser of its
 * own. It borrows Electron (the app's own copy, or the one JUSTPEEK_ELECTRON
 * names), runs raster-main.cjs in it once for the whole batch, and reads the
 * PNGs back. The window never goes through here: it hands the engine its own
 * rasterise function. No Electron found means available() is false and the
 * engine writes SVG instead.
 */

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, spawnSync } = require('node:child_process');

function findElectron() {
  const named = process.env.JUSTPEEK_ELECTRON;
  if (named) return fs.existsSync(named) ? named : null;
  try {
    const bin = require(path.join(__dirname, '..', 'node_modules', 'electron'));
    if (typeof bin === 'string' && fs.existsSync(bin)) return bin;
  } catch (e) { /* not installed here */ }
  return null;
}

/** What the browser said when it stopped: its own error lines, without the system-bus and sandbox chatter it prints on every start. */
function reasonFrom(text) {
  const lines = String(text).split('\n').map((l) => l.trim()).filter(Boolean)
    .filter((l) => !/dbus|bus\.cc|task_policy_set|^\[\d+:\d+\/[\d.]+:(?:WARNING|INFO)/i.test(l))
    .map((l) => l.replace(/^\[\d+:\d+\/[\d.]+:[A-Z]+:[^\]]*\]\s*/, ''));
  return lines.slice(-3).join('; ').slice(0, 400);
}

/**
 * Whether the browser must start without its sandbox. Only on Linux, and only where the sandbox cannot work:
 * no unprivileged user namespaces and no setuid-root helper beside the binary (a container, CI). Desktop Linux
 * keeps the sandbox. The probes can be replaced for a test.
 */
function needsNoSandbox(electron, probe = {}) {
  const platform = probe.platform || process.platform;
  if (platform !== 'linux') return false;
  const userns = probe.userns || (() => spawnSync('unshare', ['-Ur', 'true'], { stdio: 'ignore' }).status === 0);
  const helper = probe.helper || (() => {
    try {
      const st = fs.statSync(path.join(path.dirname(electron), 'chrome-sandbox'));
      return st.uid === 0 && (st.mode & 0o7777) === 0o4755;
    } catch (e) { return false; }
  });
  return !(userns() || helper());
}

function available() { return !!findElectron(); }

// Cards are drawn at twice their size, so the pictures stay sharp where they are shared.
const SCALE = 2;

/** The same drawing with its outer size multiplied: the viewBox stays, so everything in it scales. */
function scaled(svg, scale) {
  return svg.replace(/^(<svg\b[^>]*?\swidth=")(\d+)("[^>]*?\sheight=")(\d+)(")/, (m, a, w, b, h, c) => `${a}${w * scale}${b}${h * scale}${c}`);
}

/**
 * items: [{ svg, width, height }] -> [Buffer png | null], same order, drawn at 2x. A card that could not be
 * drawn is null (the others are still there); it throws only when none was drawn, or when stopped.
 */
async function rasteriseBatch(items, { ctl = null, timeoutMs = 90000, scale = SCALE } = {}) {
  const electron = findElectron();
  if (!electron) throw new Error('no Electron to draw with');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'justpeek-raster-'));
  try {
    const jobs = items.map((it, i) => {
      const svg = path.join(work, `${i}.svg`);
      fs.writeFileSync(svg, scaled(it.svg, scale));
      const plain = path.join(work, `${i}-1x.svg`);
      fs.writeFileSync(plain, it.svg);
      return { svg, plain, scale, png: path.join(work, `${i}.png`), width: it.width * scale, height: it.height * scale };
    });
    const jobFile = path.join(work, 'jobs.json');
    fs.writeFileSync(jobFile, JSON.stringify(jobs));
    const env = { ...process.env };
    delete env.ELECTRON_RUN_AS_NODE;
    let failure = null;
    await new Promise((resolve, reject) => {
      // Where the sandbox cannot work (CI, a container) Electron dies at start without this switch.
      const args = [path.join(__dirname, 'raster-main.cjs'), jobFile];
      if (needsNoSandbox(electron)) args.unshift('--no-sandbox');
      const child = spawn(electron, args, { env, stdio: ['ignore', 'ignore', 'pipe'] });
      let err = '';
      child.stderr.on('data', (d) => { err += d; });
      const stop = () => { child.kill('SIGTERM'); reject(Object.assign(new Error('Stopped.'), { code: 'cancelled', cancelled: true })); };
      if (ctl) ctl.on(stop);
      // The limit is for the whole batch and grows with it, so a long list of cards is not cut short.
      const timer = setTimeout(() => { child.kill('SIGKILL'); failure = new Error('the rasteriser took too long'); resolve(); }, Math.max(timeoutMs, 6000 * items.length));
      child.on('exit', (code) => { clearTimeout(timer); if (ctl) ctl.off(stop); if (code !== 0 && !failure) failure = new Error(`the rasteriser stopped (${code}) ${reasonFrom(err)}`.trim()); resolve(); });
      child.on('error', (e) => { clearTimeout(timer); if (ctl) ctl.off(stop); reject(e); });
    });
    const out = jobs.map((j) => (fs.existsSync(j.png) ? fs.readFileSync(j.png) : null));
    if (failure && out.every((b) => !b)) throw failure;
    out.failure = failure;
    return out;
  } finally {
    fs.rmSync(work, { recursive: true, force: true });
  }
}

module.exports = { available, needsNoSandbox, rasteriseBatch, findElectron, SCALE };

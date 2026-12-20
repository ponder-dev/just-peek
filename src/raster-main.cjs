'use strict';

// Run by Electron, never by node: draws each SVG in a hidden window and saves
// the picture as PNG. Reads a jobs file: [{ svg, png, width, height }].
const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const { pathToFileURL } = require('node:url');

app.disableHardwareAcceleration();
app.dock && app.dock.hide && app.dock.hide();

app.on('window-all-closed', () => {});

// Drawn off screen: the page is painted to memory, so it does not matter whether the system would
// count a window as visible. A window that was never shown gets no frames on Windows or in a Linux
// container (capturePage then never answers), and a transparent one placed on screen is judged hidden
// as well; an off-screen page is painted whatever the system thinks of it.
const WORKERS = 4;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const within = (p, ms, what) => Promise.race([p, sleep(ms).then(() => { throw new Error(`${what} gave no picture in ${Math.round(ms / 1000)} seconds`); })]);

// The card is drawn at its own size in a window that fits any screen, and the browser is asked for twice
// the pixels (a device scale factor of 2), so the picture does not depend on how big the display is: a
// window as wide as the 2x picture is cut down to the screen on a small one (1060 became 1024). If the
// browser will not answer that way, or answers at another size, the card is drawn the older way below,
// in a window of the full size, and the other way is not tried again.
let scaledWay = true;
async function drawScaled(job) {
  const scale = job.scale || 1;
  const w = Math.round(job.width / scale);
  const h = Math.round(job.height / scale);
  const win = new BrowserWindow({ width: w, height: h, show: false, frame: false, useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false, javascript: false, sandbox: true } });
  try {
    const wc = win.webContents;
    wc.setFrameRate(30);
    let paints = 0;
    wc.on('paint', () => { paints++; });
    await within(win.loadURL(pathToFileURL(job.plain).href), 20000, 'loading the picture');
    for (let i = 0; i < 100 && !paints; i++) await sleep(50);
    wc.debugger.attach('1.3');
    await within(wc.debugger.sendCommand('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: false }), 5000, 'sizing');
    await sleep(150);
    const shot = await within(wc.debugger.sendCommand('Page.captureScreenshot', { format: 'png', fromSurface: true, clip: { x: 0, y: 0, width: w, height: h, scale: 1 } }), 8000, 'the screenshot');
    const png = Buffer.from(shot.data, 'base64');
    if (png.length < 24 || png.readUInt32BE(16) !== job.width || png.readUInt32BE(20) !== job.height) throw new Error('the picture came out at another size');
    fs.writeFileSync(job.png, png);
  } finally {
    try { win.webContents.debugger.detach(); } catch (e) { /* not attached */ }
    win.destroy();
  }
}

async function draw(job) {
  if (scaledWay && job.plain && job.scale > 1) {
    try { await drawScaled(job); return; } catch (e) { scaledWay = false; if (process.env.JUSTPEEK_TRACE) process.stderr.write(`scaled way given up: ${e.message}\n`); }
  }
  await drawFull(job);
}

async function drawFull(job) {
  const win = new BrowserWindow({ width: job.width, height: job.height, show: false, frame: false, useContentSize: true, webPreferences: { offscreen: true, backgroundThrottling: false, javascript: false, sandbox: true } });
  try {
    const wc = win.webContents;
    wc.setFrameRate(30);
    let painted = null;
    let paints = 0;
    wc.on('paint', (_e, _dirty, image) => { painted = image; paints++; });
    // From a file, not a data: address: those have a size limit a heavy picture passes.
    await within(win.loadURL(pathToFileURL(job.svg).href), 20000, 'loading the picture');
    for (let i = 0; i < 100 && !paints; i++) await sleep(50);
    await sleep(120);
    let image = null;
    let why = '';
    try { image = await within(wc.capturePage({ x: 0, y: 0, width: job.width, height: job.height }), 15000, 'capturePage'); } catch (e) { why = e.message; }
    if (!image || image.isEmpty()) {
      const size = painted && painted.getSize();
      if (!size || size.width < job.width || size.height < job.height) throw new Error(`the window drew no frame (${why || 'empty picture'}; ${paints} paints)`);
      image = painted;
    }
    const png = image.toPNG();
    // A window cut down to a small screen gives a smaller picture: that is a failed card, not a finished one.
    if (png.length < 24 || png.readUInt32BE(16) !== job.width || png.readUInt32BE(20) !== job.height) throw new Error('the picture came out at another size');
    fs.writeFileSync(job.png, png);
  } finally {
    win.destroy();
  }
}

// A card that does not draw is tried once more; one that still does not leaves its picture unwritten and
// the rest are drawn all the same, so the caller falls back for that card alone, not for the whole page.
async function main() {
  const jobs = JSON.parse(fs.readFileSync(process.argv[process.argv.length - 1], 'utf8'));
  const failures = [];
  let next = 0;
  const worker = async () => {
    while (next < jobs.length) {
      const job = jobs[next++];
      for (let attempt = 1; attempt <= 2; attempt++) {
        try { await draw(job); break; } catch (e) { if (attempt === 2) failures.push(e.message); else await sleep(300); }
      }
    }
  };
  // A few at once: each card is mostly waiting for its own first frame.
  await Promise.all(Array.from({ length: Math.min(WORKERS, jobs.length) }, worker));
  if (failures.length) throw new Error(`${failures.length} of ${jobs.length} cards did not draw (${failures[0]})`);
}

app.whenReady().then(main).then(() => app.quit(), (e) => { process.stderr.write(`${e && e.message}\n`); app.exit(1); });

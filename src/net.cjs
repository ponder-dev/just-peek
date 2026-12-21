'use strict';

/*
 * The only file in this tool that touches the network (CONTRACT.md section 1).
 *
 * It does one thing: a plain GET of an address the engine hands it, which is
 * either the address the person gave or a picture or icon that page named.
 * No cookies, no referrer, no credentials, no third party, nothing remembered.
 * The limits below are what keep a hostile page from using this tool to reach
 * somewhere it should not, or to fill the disk or the memory.
 */

const dns = require('node:dns');
const net = require('node:net');
const zlib = require('node:zlib');
const http = require('node:http');
const https = require('node:https');

const plan = require('./plan.js');

async function isPrivateTarget(url) {
  const u = new URL(url);
  const host = u.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (net.isIP(host)) return plan.isPrivateAddress(host);
  try {
    const found = await dns.promises.lookup(host, { all: true });
    return found.length > 0 && found.every((a) => plan.isPrivateAddress(a.address));
  } catch (e) {
    return false; // it will fail properly when it is fetched
  }
}

const MAX_REDIRECTS = 5;
const REQUEST_MS = 10000;
const LIMITS = { page: 2 * 1024 * 1024, image: 12 * 1024 * 1024, icon: 1024 * 1024 };

// What this file says to a person goes through plan's words (plan.useWords):
// English for the command line, the window's language once main hands its
// words over.
const say = () => plan.words();

function fail(code, message, extra = {}) {
  return Object.assign(new Error(message), { code }, extra);
}

const bareHost = (h) => String(h).replace(/^\[|\]$/g, '').toLowerCase();

/**
 * The address policy of one look. A private address may be connected to only
 * when the person typed that very host, and only if the typed host's own
 * connection showed it private from the start. Every other host, redirect or
 * picture, must be public. It is decided at each connection, on the address
 * actually connected to; nothing is trusted from an earlier, separate lookup.
 */
const portOf = (u) => u.port || (u.protocol === 'https:' ? '443' : '80');

function policyFor(url) {
  let host = '';
  try { const u = new URL(url); host = `${bareHost(u.hostname)}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`; } catch (e) { /* the fetch reports it */ }
  return { host, mode: null };
}

/**
 * Whether the addresses a name answered with may be connected to. `privateOk`
 * is true when everything is allowed (a folder-mapped server, a test), false
 * when nothing private is, or a policy from `policyFor`.
 */
function checkAddresses(addresses, hostname, privateOk, classify, where) {
  const flags = addresses.map((a) => !!(classify || plan.isPrivateAddress)(a, where));
  const anyPrivate = flags.some(Boolean);
  const policy = privateOk && typeof privateOk === 'object' ? privateOk : null;
  if (!anyPrivate) { if (policy && !policy.mode) policy.mode = 'public'; return; }
  if (privateOk === true) return;
  if (policy && `${bareHost(hostname)}:${(where && where.port) || ''}` === policy.host && flags.every(Boolean) && policy.mode !== 'public') { policy.mode = 'private'; return; }
  throw fail('blocked', say().t('That points at a private or local address, and the page was not. It was not fetched.'));
}

function parse(url) {
  let u;
  try { u = new URL(url); } catch (e) { throw fail('usage', say().t('{address} is not an address I can read.', { address: url })); }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') {
    throw fail('blocked', say().t('Only http and https addresses are fetched, not {scheme}.', { scheme: u.protocol.replace(':', '') }));
  }
  if (u.username || u.password) {
    throw fail('blocked', say().t('An address with a name and password in it is not fetched.'));
  }
  return u;
}

/**
 * GET one address. Returns { status, url, finalUrl, redirects, contentType,
 * bytes, body, truncated }. `body` is the decoded bytes up to the cap
 * (`stopAt`, when given, ends the read early once it appears). `agent` is the
 * User-Agent to ask with: a share place's crawler, or by default Just Peek's own.
 * Throws with a code: usage, blocked, fetch-failed, cancelled.
 */
async function get(url, opts = {}) {
  const { role = 'page', ctl = null, privateOk = false, classify = null, version = '0', stopAt = null, agent = null } = opts;
  const max = opts.maxBytes || LIMITS[role] || LIMITS.page;
  const timeoutMs = opts.timeoutMs || REQUEST_MS;
  const accept = role === 'page' ? 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5' : 'image/*,*/*;q=0.5';
  const redirects = [];
  let current = url;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    const u = parse(current);
    const literal = net.isIP(u.hostname.replace(/^\[|\]$/g, ''));
    if (literal) checkAddresses([bareHost(u.hostname)], u.hostname, privateOk, classify, { host: u.hostname, port: portOf(u) });
    const res = await once(u, { accept, ctl, privateOk, classify, version, agent, max, stopAt, timeoutMs });
    if ([301, 302, 303, 307, 308].includes(res.status) && res.location) {
      if (hop === MAX_REDIRECTS) throw fail('fetch-failed', say().t('Too many redirects.'));
      let next;
      try { next = new URL(res.location, u).href; } catch (e) { throw fail('fetch-failed', say().t('A redirect pointed nowhere.')); }
      redirects.push(next);
      current = next;
      continue;
    }
    return { ...res, url, finalUrl: u.href, redirects };
  }
  throw fail('fetch-failed', say().t('Too many redirects.'));
}

function once(u, o) {
  return new Promise((resolve, reject) => {
    if (o.ctl && o.ctl.cancelled) { reject(fail('cancelled', say().t('Stopped.'), { cancelled: true })); return; }
    const lib = u.protocol === 'https:' ? https : http;
    let settled = false;
    let req = null;
    const done = (fn, value) => { if (settled) return; settled = true; clearTimeout(timer); if (o.ctl) o.ctl.off(onCancel); fn(value); };
    const onCancel = () => { if (req) req.destroy(); done(reject, fail('cancelled', say().t('Stopped.'), { cancelled: true })); };
    const timer = setTimeout(() => { if (req) req.destroy(); done(reject, fail('fetch-failed', say().t('It took too long to answer.'))); }, o.timeoutMs);
    if (o.ctl) o.ctl.on(onCancel);

    // The check that counts is on the address actually connected to, so a name
    // that resolves somewhere private is caught here, not just a literal one.
    const lookup = (hostname, options, cb) => {
      dns.lookup(hostname, { ...options, all: true }, (err, addresses) => {
        if (err) { cb(err); return; }
        try {
          checkAddresses(addresses.map((a) => a.address), hostname, o.privateOk, o.classify, { host: hostname, port: portOf(u) });
        } catch (e) { cb(e); return; }
        if (options && options.all) cb(null, addresses);
        else cb(null, addresses[0].address, addresses[0].family);
      });
    };

    try {
      req = lib.request({
        protocol: u.protocol, hostname: u.hostname.replace(/^\[|\]$/g, ''), port: u.port || undefined, path: `${u.pathname}${u.search}`, method: 'GET',
        headers: { 'User-Agent': o.agent || `JustPeek/${o.version}`, Accept: o.accept, 'Accept-Encoding': 'gzip, deflate, br', 'Accept-Language': 'en' },
        lookup, agent: false,
      }, (res) => {
        const status = res.statusCode || 0;
        const location = res.headers.location || null;
        if ([301, 302, 303, 307, 308].includes(status)) { res.resume(); done(resolve, { status, location, body: Buffer.alloc(0), bytes: 0, truncated: false, contentType: null }); return; }
        const enc = String(res.headers['content-encoding'] || '').toLowerCase();
        let stream = res;
        if (enc === 'gzip' || enc === 'x-gzip') stream = res.pipe(zlib.createGunzip());
        else if (enc === 'deflate') stream = res.pipe(zlib.createInflate());
        else if (enc === 'br') stream = res.pipe(zlib.createBrotliDecompress());
        const length = Number(res.headers['content-length']);
        const chunks = [];
        let got = 0;
        let truncated = false;
        let tail = '';
        const finish = () => {
          done(resolve, {
            status, location: null, contentType: String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase() || null,
            charset: ((/charset="?([\w-]+)/i.exec(String(res.headers['content-type'] || ''))) || [])[1] || null,
            body: truncated ? Buffer.concat(chunks).subarray(0, o.max) : Buffer.concat(chunks), bytes: Number.isFinite(length) && !enc ? length : got, truncated,
          });
        };
        stream.on('data', (chunk) => {
          if (settled) return;
          got += chunk.length;
          if (got > o.max) { truncated = true; chunks.push(chunk.subarray(0, Math.max(0, chunk.length - (got - o.max)))); res.destroy(); stream.destroy(); finish(); return; }
          chunks.push(chunk);
          if (o.stopAt) {
            tail = (tail + chunk.toString('latin1')).slice(-64);
            if (tail.toLowerCase().includes(o.stopAt)) { truncated = false; res.destroy(); stream.destroy(); finish(); }
          }
        });
        stream.on('end', finish);
        stream.on('error', (e) => { if (!settled) done(reject, fail('fetch-failed', say().t('The answer could not be read ({reason}).', { reason: e.code || e.message }))); });
        res.on('error', (e) => { if (!settled) done(reject, fail('fetch-failed', say().t('The connection broke ({reason}).', { reason: e.code || e.message }))); });
      });
      req.on('error', (e) => {
        if (e && e.code === 'blocked') done(reject, e);
        else done(reject, fail('fetch-failed', plainError(e)));
      });
      req.end();
    } catch (e) {
      done(reject, e.code ? e : fail('fetch-failed', plainError(e)));
    }
  });
}

function plainError(e) {
  const code = e && e.code;
  if (code === 'ENOTFOUND' || code === 'EAI_AGAIN') return say().t('That address could not be found. Check the spelling and your connection.');
  if (code === 'ECONNREFUSED') return say().t('Nothing answered at that address. Check that the address is right and that the site is running.');
  if (code === 'ECONNRESET') return say().t('The connection was closed before it answered.');
  if (code === 'CERT_HAS_EXPIRED' || /certificate|SSL|TLS/i.test(String(e && e.message))) return say().t('The secure connection could not be trusted (certificate problem).');
  return say().t('It could not be fetched ({reason}).', { reason: code || (e && e.message) || 'unknown' });
}

module.exports = { get, isPrivateTarget, policyFor, LIMITS, MAX_REDIRECTS, REQUEST_MS };

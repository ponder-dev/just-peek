'use strict';

/*
 * Draws one card as an SVG string, from the data plan.buildCards() made.
 *
 * Pure: no require, no DOM, no disk. The window can use the same function, so
 * what is exported is what was shown. Every card is a plain label and plain
 * shapes in this tool's own colours. It never draws a platform's logo, mark
 * or brand colour as an identity, so a card cannot be mistaken for the real
 * thing (a small caption above each says what it is and that it is a preview).
 */

const THEMES = {
  light: { page: '#f2f2f4', card: '#ffffff', edge: '#d0d0d6', ink: '#14141a', soft: '#5a5a66', link: '#1a4fd0', fill: '#e3e3e8' },
  dark: { page: '#17171c', card: '#26262d', edge: '#3a3a44', ink: '#f2f2f6', soft: '#a4a4b0', link: '#8fb0ff', fill: '#35353f' },
};

// Arial, or a font with Arial's widths where there is none (Liberation Sans), because plan.js
// works out where text is cut from Arial's own width table: a different font would put the
// cut in a different place from where it is drawn.
const FONT = "Arial, 'Liberation Sans', Helvetica, 'Helvetica Neue', sans-serif";
const CAPTION = 26;
// The SVG namespace is a name, not an address anyone visits; it is written in parts so it is not mistaken for one.
const SVG_NS = ['http:', '', 'www.w3.org', '2000', 'svg'].join('/');

function esc(s) {
  return String(s == null ? '' : s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function text(x, y, str, { size = 14, weight = 400, fill, anchor = 'start' } = {}) {
  return `<text x="${x}" y="${y}" font-family="${esc(FONT)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(str)}</text>`;
}

function lines(x, y, arr, opts) {
  const step = Math.round(opts.size * (opts.lead || 1.3));
  return arr.map((l, i) => text(x, y + i * step, l, opts)).join('');
}

/**
 * Text kept inside its column. The width model that cuts a title is an estimate, and a
 * real font can run a little wider; the clip means a line can never spill over the
 * picture beside it or past the card's edge, whatever font draws it.
 */
function column(id, x, w, h, content) {
  return `<clipPath id="${id}"><rect x="${x}" y="0" width="${Math.max(0, w)}" height="${h}"/></clipPath><g clip-path="url(#${id})">${content}</g>`;
}

// Slack and Discord draw a bar down the left of the card; their text starts to its right.
const BAR_TEXT = 16;

/** The line above the title: the site's name (Slack, Discord), or its address in capitals. */
function siteLine(card) {
  return card.platform === 'discord' || card.platform === 'slack' ? String(card.siteName || '') : String(card.domain || '').toUpperCase();
}

/** The bar down the left of a Slack or Discord card. Discord uses the page's own theme-color when it names one. */
function bar(card, t, h) {
  const colour = card.platform === 'discord' && card.accent ? card.accent : t.soft;
  return `<rect x="6" y="8" width="4" height="${Math.max(0, h - 16)}" rx="2" fill="${esc(colour)}"/>`;
}

/** An image clipped to a box, filling it (crop to cover). */
function picture(card, uri, x, y, w, h, t, id) {
  if (!uri) {
    return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${t.fill}"/>`;
  }
  return `<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}"/></clipPath>`
    + `<image href="${uri}" x="${x}" y="${y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${id})"/>`;
}

/**
 * `card` from buildCards; `images` is { image, favicon }: data URIs (or null).
 * `images.caption` is the strip's sentence in the window's language, when the
 * caller has one; without it the English is used.
 * Returns { svg, width, height }. The picture is the card plus a caption strip
 * so a file on its own says what it is.
 */
function cardSvg(card, images = {}) {
  const t = THEMES[card.theme] || THEMES.light;
  const w = card.width;
  const h = card.height;
  const pad = 12;
  const title = card.title;
  const desc = card.description;
  const tsize = card.platform === 'slack' ? 15 : card.platform === 'google' ? 20 : (card.platform === 'x' || card.platform === 'imessage' || card.platform === 'whatsapp') ? 15 : card.platform === 'linkedin' ? 14 : 16;
  const dsize = card.platform === 'slack' ? 15 : card.platform === 'google' || card.platform === 'facebook' || card.platform === 'x' || card.platform === 'discord' ? 14 : 13;
  const id = `clip-${card.key}`;
  const tid = `text-${card.key}`;
  // X may carry its own picture (twitter:image), when it was fetched.
  const main = (card.platform === 'x' && images.x) || images.image;
  let body = '';

  body += `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="${card.platform === 'google' ? 0 : 10}" fill="${card.platform === 'google' ? 'none' : t.card}" stroke="${card.platform === 'google' ? 'none' : t.edge}"/>`;

  if (card.layout === 'result') {
    // Search result: address line, linked title, snippet.
    const fav = images.favicon ? `<image href="${images.favicon}" x="${pad}" y="${pad + 2}" width="18" height="18"/>` : `<circle cx="${pad + 9}" cy="${pad + 11}" r="9" fill="${t.fill}"/>`;
    body += fav;
    let r = text(pad + 28, pad + 10, card.siteName || card.domain || '', { size: 14, fill: t.ink });
    r += text(pad + 28, pad + 25, card.domain || '', { size: 12, fill: t.soft });
    const ty = pad + 28 + 20;
    r += lines(pad, ty, title.lines, { size: tsize, fill: t.link });
    if (desc) r += lines(pad, ty + 24, desc.lines, { size: dsize, fill: t.soft, lead: 1.4 });
    body += column(tid, pad, w - pad * 2, h, r);
  } else if (card.layout === 'large' && (card.platform === 'slack' || card.platform === 'discord')) {
    // Slack and Discord put the site, the title and the description first, with a bar down the
    // left, and the picture below the text.
    const ib = card.image.box;
    const tx = BAR_TEXT;
    body += bar(card, t, h);
    let y = pad + 14;
    let r = text(tx, y, String(card.siteName || ''), { size: 12, fill: t.soft });
    y += 8 + tsize;
    r += lines(tx, y, title.lines, { size: tsize, weight: 700, fill: card.platform === 'discord' ? t.link : t.ink });
    y += title.lines.length * Math.round(tsize * 1.3) - 2;
    if (desc && desc.lines.length) r += lines(tx, y + 4, desc.lines, { size: dsize, fill: t.soft, lead: 1.35 });
    body += column(tid, tx, w - pad - tx, h, r);
    body += picture(card, main, tx, h - pad - ib.h, ib.w, ib.h, t, id);
  } else if (card.layout === 'large') {
    const ib = card.image.box;
    const x0 = Math.round((w - ib.w) / 2);
    body += picture(card, main, x0, 0, ib.w, ib.h, t, id);
    if (card.platform === 'x') {
      body += `<rect x="${pad}" y="${ib.h - 34}" width="${Math.min(w - pad * 2, 12 + Math.round((title.lines[0] || '').length * tsize * 0.55))}" height="24" rx="5" fill="rgba(0,0,0,0.62)"/>`;
      body += text(pad + 8, ib.h - 17, title.lines[0] || '', { size: 13, fill: '#ffffff' });
    } else {
      let y = ib.h + pad + 12;
      let r = text(pad, y, String(card.domain || '').toUpperCase(), { size: 12, fill: t.soft });
      y += 8 + tsize;
      r += lines(pad, y, title.lines, { size: tsize, weight: 700, fill: t.ink });
      y += title.lines.length * Math.round(tsize * 1.3) - 2;
      if (desc && desc.lines.length) r += lines(pad, y + 4, desc.lines, { size: dsize, fill: t.soft, lead: 1.35 });
      body += column(tid, pad, w - pad * 2, h, r);
    }
  } else if (card.layout === 'small') {
    const ib = card.image.box;
    const onRight = card.platform === 'discord' || card.platform === 'slack';
    const tx = onRight ? BAR_TEXT : ib.w + pad * 2;
    const ix = onRight ? w - ib.w - pad : 0;
    const iy = onRight ? pad : 0;
    if (onRight) body += bar(card, t, h);
    body += picture(card, main, ix, iy, ib.w, ib.h, t, id);
    let y = pad + 14;
    let r = text(tx, y, siteLine(card), { size: 12, fill: t.soft });
    y += 8 + tsize;
    r += lines(tx, y, title.lines, { size: tsize, weight: 700, fill: card.platform === 'discord' ? t.link : t.ink });
    y += title.lines.length * Math.round(tsize * 1.3) - 2;
    if (desc && desc.lines.length) r += lines(tx, y + 4, desc.lines, { size: dsize, fill: t.soft, lead: 1.35 });
    body += column(tid, tx, (onRight ? ix - pad - tx : w - pad - tx), h, r);
  } else {
    const barred = card.platform === 'discord' || card.platform === 'slack';
    const tx = barred ? BAR_TEXT : pad;
    if (barred) body += bar(card, t, h);
    let y = pad + 14;
    let r = text(tx, y, siteLine(card), { size: 12, fill: t.soft });
    y += 8 + tsize;
    r += lines(tx, y, title.lines, { size: tsize, weight: 700, fill: card.platform === 'discord' ? t.link : t.ink });
    y += title.lines.length * Math.round(tsize * 1.3) - 2;
    if (desc && desc.lines.length) r += lines(tx, y + 4, desc.lines, { size: dsize, fill: t.soft, lead: 1.35 });
    body += column(tid, tx, w - pad - tx, h, r);
  }

  const full = h + CAPTION + 12;
  const total = w + 24;
  const svg = `<svg xmlns="${SVG_NS}" width="${total}" height="${full}" viewBox="0 0 ${total} ${full}">`
    + `<rect width="${total}" height="${full}" fill="${t.page}"/>`
    + text(12, 18, images.caption || `${card.label}, ${card.theme}: a preview, drawn by Just Peek`, { size: 11, fill: t.soft })
    + `<g transform="translate(12 ${CAPTION})">${body}</g></svg>`;
  return { svg, width: total, height: full };
}

const justpeekCards = { THEMES, cardSvg, esc };

if (typeof module !== 'undefined' && module.exports) {
  module.exports = justpeekCards;
} else if (typeof window !== 'undefined') {
  window.justpeekCards = justpeekCards;
}

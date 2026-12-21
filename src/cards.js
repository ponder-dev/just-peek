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
  light: { page: '#f2f2f4', card: '#ffffff', edge: '#d0d0d6', ink: '#14141a', soft: '#5a5a66', link: '#1a4fd0', fill: '#e3e3e8', band: '#e9e9eb' },
  dark: { page: '#17171c', card: '#26262d', edge: '#3a3a44', ink: '#f2f2f6', soft: '#a4a4b0', link: '#8fb0ff', fill: '#35353f', band: '#2e2e36' },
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

// `width`, when given, is the width plan.js worked the line's cut out for: the line is drawn at exactly that, so a font that is
// wider or narrower than Arial cannot move the cut away from where the notes say it is.
function text(x, y, str, { size = 14, weight = 400, fill, anchor = 'start', width = 0 } = {}) {
  const fit = width > 0 ? ` textLength="${width}" lengthAdjust="spacingAndGlyphs"` : '';
  return `<text x="${x}" y="${y}" font-family="${esc(FONT)}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${fit}>${esc(str)}</text>`;
}

function lines(x, y, arr, opts, widths = []) {
  const step = Math.round(opts.size * (opts.lead || 1.3));
  return arr.map((l, i) => text(x, y + i * step, l, { ...opts, width: widths[i] || 0 })).join('');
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

/**
 * The bar down the left edge of a Discord card, the page's own theme-color when it names one. White (the colour most pages
 * name and a card gives no meaning to) leaves the plain grey bar, as the real app draws it. Slack has no bar.
 */
function bar(card, t, h) {
  const named = card.accent && !/^#?(f{3}|f{6})$/i.test(String(card.accent).trim()) ? card.accent : null;
  const colour = named || t.edge;
  return `<clipPath id="bar-${card.key}"><rect x="0" y="0" width="${card.width}" height="${h}" rx="4"/></clipPath><rect x="0" y="0" width="4" height="${h}" fill="${esc(colour)}" clip-path="url(#bar-${card.key})"/>`;
}

const RADIUS = { google: 0, discord: 4, imessage: 18, slack: 8 };

/** The grey box Slack keeps where a picture was promised and not given, with a small picture mark in it. */
function placeholder(x, y, w, h, t) {
  const cx = x + w / 2; const cy = y + h / 2;
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" fill="${t.fill}"/>`
    + `<rect x="${cx - 11}" y="${cy - 8}" width="22" height="16" rx="2" fill="none" stroke="${t.soft}" stroke-width="1.6"/>`
    + `<circle cx="${cx + 4}" cy="${cy - 3}" r="2" fill="${t.soft}"/><path d="M${cx - 9} ${cy + 6} l6 -6 l4 4 l3 -3 l7 5 z" fill="${t.soft}"/>`;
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

  body += `<rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="${RADIUS[card.platform] === undefined ? 10 : RADIUS[card.platform]}" fill="${card.platform === 'google' ? 'none' : t.card}" stroke="${card.platform === 'google' ? 'none' : t.edge}"/>`;

  if (card.layout === 'result') {
    // Search result: address line, linked title, snippet.
    const fav = images.favicon ? `<image href="${images.favicon}" x="${pad}" y="${pad + 2}" width="18" height="18"/>` : `<circle cx="${pad + 9}" cy="${pad + 11}" r="9" fill="${t.fill}"/>`;
    body += fav;
    let r = text(pad + 28, pad + 10, card.siteName || card.domain || '', { size: 14, fill: t.ink });
    r += text(pad + 28, pad + 25, card.domain || '', { size: 12, fill: t.soft });
    const ty = pad + 28 + 20;
    r += lines(pad, ty, title.lines, { size: tsize, fill: t.link }, title.widths || []);
    if (desc) r += lines(pad, ty + 24, desc.lines, { size: dsize, fill: t.soft, lead: 1.4 }, desc.widths || []);
    body += column(tid, pad, w - pad * 2, h, r);
  } else if (card.layout === 'large' && (card.platform === 'slack' || card.platform === 'discord')) {
    // Slack and Discord put the site, the title and the description first, with a bar down the
    // left, and the picture below the text.
    const ib = card.image.box;
    const tx = card.platform === 'discord' ? BAR_TEXT : pad;
    if (card.platform === 'discord') body += bar(card, t, h);
    let y = pad + 14;
    // The real Discord draws the site name and the description in the plain text colour, not a grey.
    const plain = card.platform === 'discord' ? t.ink : t.soft;
    let r = text(tx, y, String(card.siteName || ''), { size: 12, fill: plain });
    y += 8 + tsize;
    r += lines(tx, y, title.lines, { size: tsize, weight: 700, fill: card.platform === 'discord' ? t.link : t.ink }, title.widths || []);
    y += title.lines.length * Math.round(tsize * 1.3) - 2;
    if (desc && desc.lines.length) r += lines(tx, y + 4, desc.lines, { size: dsize, fill: plain, lead: 1.35 }, desc.widths || []);
    body += column(tid, tx, w - pad - tx, h, r);
    body += picture(card, main, tx, h - pad - ib.h, ib.w, ib.h, t, id);
  } else if (card.layout === 'large') {
    const ib = card.image.box;
    const x0 = Math.round((w - ib.w) / 2);
    body += picture(card, main, x0, 0, ib.w, ib.h, t, id);
    if (card.platform === 'x') {
      body += `<rect x="${pad}" y="${ib.h - 34}" width="${Math.min(w - pad * 2, 12 + Math.round((title.lines[0] || '').length * tsize * 0.55))}" height="24" rx="5" fill="rgba(0,0,0,0.62)"/>`;
      body += text(pad + 8, ib.h - 17, title.lines[0] || '', { size: 13, fill: '#ffffff', width: Math.round(((title.widths || [])[0] || 0) * 13 / tsize * 10) / 10 });
    } else if (card.platform === 'imessage') {
      // The picture across the top, then a grey band: the title, and the site's address under it in grey (seen on the real app).
      body += `<clipPath id="band-${card.key}"><rect x="0.5" y="0.5" width="${w - 1}" height="${h - 1}" rx="${RADIUS.imessage}"/></clipPath>`
        + `<rect x="0" y="${ib.h}" width="${w}" height="${h - ib.h}" fill="${t.band}" clip-path="url(#band-${card.key})"/>`;
      let y = ib.h + pad + 14;
      let r = lines(pad + 4, y, title.lines, { size: tsize, weight: 700, fill: t.ink }, title.widths || []);
      y += title.lines.length * Math.round(tsize * 1.3) + 2;
      r += text(pad + 4, y, String(card.domain || '').replace(/^www\./, ''), { size: 13, fill: t.soft });
      body += column(tid, pad, w - pad * 2, h, r);
    } else {
      let y = ib.h + pad + 12;
      let r = text(pad, y, String(card.domain || '').toUpperCase(), { size: 12, fill: t.soft });
      y += 8 + tsize;
      r += lines(pad, y, title.lines, { size: tsize, weight: 700, fill: t.ink }, title.widths || []);
      y += title.lines.length * Math.round(tsize * 1.3) - 2;
      if (desc && desc.lines.length) r += lines(pad, y + 4, desc.lines, { size: dsize, fill: t.soft, lead: 1.35 }, desc.widths || []);
      body += column(tid, pad, w - pad * 2, h, r);
    }
  } else if (card.platform === 'slack') {
    // Slack: the title on one line, the description on two, the site with its icon under them, and the picture (or the
    // grey box for a picture that was promised) as a square the card's height at the right (seen on the real app).
    const side = card.image ? h : 0;
    let r = lines(pad, pad + 14, title.lines, { size: tsize, weight: 700, fill: t.ink }, title.widths || []);
    const step = Math.round(tsize * 1.3);
    if (desc && desc.lines.length) r += lines(pad, pad + 14 + title.lines.length * step + 2, desc.lines, { size: dsize, fill: t.soft, lead: 1.35 }, desc.widths || []);
    const foot = h - pad - 3;
    const fav = images.favicon ? `<image href="${images.favicon}" x="${pad}" y="${foot - 11}" width="14" height="14"/>` : `<rect x="${pad}" y="${foot - 11}" width="14" height="14" rx="3" fill="${t.fill}"/>`;
    r += fav + text(pad + 20, foot, String(card.siteName || card.domain || ''), { size: 12, fill: t.soft });
    body += column(tid, pad, w - pad * 2 - (side ? side - pad : 0), h, r);
    if (card.image) {
      const cid = `thumb-${card.key}`;
      body += `<clipPath id="${cid}"><rect x="${w - side - 8}" y="0.5" width="${side + 7.5}" height="${h - 1}" rx="8"/></clipPath>`;
      body += card.image.placeholder || !main
        ? `<g clip-path="url(#${cid})">${placeholder(w - side, 0, side, h, t)}</g>`
        : `<image href="${main}" x="${w - side}" y="0" width="${side}" height="${h}" preserveAspectRatio="xMidYMid slice" clip-path="url(#${cid})"/>`;
    }
  } else if (card.layout === 'small') {
    const ib = card.image.box;
    const onRight = card.platform === 'discord' || card.platform === 'slack';
    const tx = onRight ? BAR_TEXT : ib.w + pad * 2;
    const ix = onRight ? w - ib.w - pad : 0;
    const iy = onRight ? pad : 0;
    if (onRight) body += bar(card, t, h);
    body += picture(card, main, ix, iy, ib.w, ib.h, t, id);
    const plainSmall = card.platform === 'discord' ? t.ink : t.soft;
    let y = pad + 14;
    let r = text(tx, y, siteLine(card), { size: 12, fill: plainSmall });
    y += 8 + tsize;
    r += lines(tx, y, title.lines, { size: tsize, weight: 700, fill: card.platform === 'discord' ? t.link : t.ink }, title.widths || []);
    y += title.lines.length * Math.round(tsize * 1.3) - 2;
    if (desc && desc.lines.length) r += lines(tx, y + 4, desc.lines, { size: dsize, fill: plainSmall, lead: 1.35 }, desc.widths || []);
    body += column(tid, tx, (onRight ? ix - pad - tx : w - pad - tx), h, r);
  } else {
    const barred = card.platform === 'discord';
    const tx = barred ? BAR_TEXT : pad;
    if (barred) body += bar(card, t, h);
    const plainText = card.platform === 'discord' ? t.ink : t.soft;
    const icon = card.platform === 'imessage' && images.favicon;
    let y = pad + 14;
    let r = '';
    if (card.platform === 'imessage') {
      // No picture: the title, the site's address under it, and the site's icon at the right (seen on the real app).
      r += lines(pad + 4, y, title.lines, { size: tsize, weight: 700, fill: t.ink }, title.widths || []);
      y += title.lines.length * Math.round(tsize * 1.3) + 2;
      r += text(pad + 4, y, String(card.domain || '').replace(/^www\./, ''), { size: 13, fill: t.soft });
      body += column(tid, pad, w - pad * 2 - (icon ? 48 : 0), h, r);
      if (icon) body += `<image href="${images.favicon}" x="${w - pad - 40}" y="${Math.round((h - 40) / 2)}" width="40" height="40" preserveAspectRatio="xMidYMid meet"/>`;
    } else {
      r += text(tx, y, siteLine(card), { size: 12, fill: plainText });
      y += 8 + tsize;
      r += lines(tx, y, title.lines, { size: tsize, weight: 700, fill: card.platform === 'discord' ? t.link : t.ink }, title.widths || []);
      y += title.lines.length * Math.round(tsize * 1.3) - 2;
      if (desc && desc.lines.length) r += lines(tx, y + 4, desc.lines, { size: dsize, fill: plainText, lead: 1.35 }, desc.widths || []);
      body += column(tid, tx, w - pad - tx, h, r);
    }
  }

  const full = h + CAPTION + 12;
  // The caption is drawn in whatever font there is, so the picture is made wide enough for it in a wide one.
  const caption = images.caption || `${card.label}, ${card.theme}: a preview, drawn by Just Peek`;
  const total = Math.max(w + 24, Math.ceil([...caption].length * 11 * 0.6) + 24);
  const svg = `<svg xmlns="${SVG_NS}" width="${total}" height="${full}" viewBox="0 0 ${total} ${full}">`
    + `<rect width="${total}" height="${full}" fill="${t.page}"/>`
    + text(12, 18, caption, { size: 11, fill: t.soft })
    + `<g transform="translate(12 ${CAPTION})">${body}</g></svg>`;
  return { svg, width: total, height: full };
}

const justpeekCards = { THEMES, cardSvg, esc };

if (typeof module !== 'undefined' && module.exports) {
  module.exports = justpeekCards;
} else if (typeof window !== 'undefined') {
  window.justpeekCards = justpeekCards;
}

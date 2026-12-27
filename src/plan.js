'use strict';

/*
 * Every decision Just Peek makes, and nothing else.
 *
 * What a page says about itself (its title, description, image and the rest),
 * what each place that shows a link makes of it (which tag it reads, how many
 * lines it keeps, how it crops the picture) and what to tell the person about
 * it. Pure functions over plain objects and strings: no filesystem, no network,
 * no Electron, no DOM, and no require, so it loads in node and as a plain
 * <script> in the window.
 *
 * Every number about a platform here is what that platform documents or what
 * is widely observed, and none of it is a measurement taken from the platform.
 * PLAN.md lists which are which. Where a card is an estimate it says so in its
 * notes rather than looking more sure than it is.
 */

/*
 * The sentences this file says to a person (warnings, the notes on a card)
 * go through planWords.t, so the window can have them in its language. Until
 * someone hands over other words they are the English, filled in exactly as a
 * template string would be, which is what the command line prints: it stays
 * English on purpose (its output is read by scripts and assistants), so it
 * never calls useWords and its output does not change by a byte. main calls
 * useWords with the window's words, so what the window shows is translated.
 */
const englishFill = (text, vars) => String(text).replace(/\{(\w+)\}/g, (m, k) => (vars && Object.prototype.hasOwnProperty.call(vars, k) ? String(vars[k]) : m));
const english = {
  t: (source, vars) => englishFill(source, vars),
  tn: (n, one, other, vars = {}) => englishFill(n === 1 ? one : other, Object.assign({ n: String(n) }, vars)),
};
let planWords = english;

/** Hand over the words to say things in: { t, tn }, as the kit gives them. */
function useWords(w) {
  planWords = w && typeof w.t === 'function' && typeof w.tn === 'function' ? { t: w.t, tn: w.tn } : english;
  return planWords;
}

/** The words in use now, for the engine, which says things through the same hook. */
function words() {
  return planWords;
}

/* --------------------------------------------------------------- the width model */

/*
 * Cutting text "after two lines" needs to know how wide the text is, and there
 * is no browser here to ask. The cards are drawn in Arial (cards.js says so, and
 * a metric twin stands in where there is no Arial), so this is Arial's own width
 * table, in thousandths of the font size, regular and bold, for the printable
 * ASCII range. Anything else is an estimate (a wide letter with a mark, CJK and
 * emoji at a full em). Real text is a little narrower than the sum of these,
 * because a browser kerns, and never wider, so a line that fits here fits there.
 */
const ARIAL = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015, 667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333, 556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const ARIAL_BOLD = [278, 333, 474, 556, 556, 889, 722, 238, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 333, 333, 584, 584, 584, 611, 975, 722, 722, 722, 722, 667, 611, 778, 722, 278, 556, 722, 611, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 333, 278, 333, 584, 556, 333, 556, 611, 556, 611, 556, 333, 611, 611, 278, 278, 556, 278, 889, 611, 611, 611, 611, 389, 556, 333, 611, 556, 778, 556, 556, 500, 389, 280, 389, 584];

function charWidth(ch, bold) {
  const c = ch.codePointAt(0);
  if (c >= 32 && c <= 126) return (bold ? ARIAL_BOLD : ARIAL)[c - 32] / 1000;
  if (c === 0x2026) return 1.0; // the ellipsis: three dots, as wide as a full em in Arial
  if (c === 0xa0) return 0.278;
  if (c >= 0x2e80 || (c >= 0x1f000 && c <= 0x1faff)) return 1.0; // CJK, emoji
  if (c >= 0xc0 && c <= 0x17f) return bold ? 0.62 : 0.57; // Latin letters with marks
  if (c >= 0x2010 && c <= 0x2015) return bold ? 0.6 : 0.5; // dashes
  if (c >= 0x2018 && c <= 0x201f) return 0.33; // curly quotes
  if (c > 0x7f && c < 0x2e80) return bold ? 0.7 : 0.62;
  return 0.56;
}

function textWidth(text, fontPx, bold) {
  let w = 0;
  for (const ch of String(text)) w += charWidth(ch, bold);
  return w * fontPx;
}

/**
 * Lay text out in lines of at most widthPx, keeping at most maxLines, the way a
 * platform clamps it. `cut` says text was lost, `cutAt` is where in the
 * original the visible text ends, `shown` is the visible text without the
 * ellipsis. Words break at spaces; one longer than a whole line breaks by
 * letter, as browsers do with overflow-wrap.
 */
function fitText(text, { widthPx, fontPx = 14, maxLines = 2, bold = false } = {}) {
  const source = String(text == null ? '' : text).replace(/\s+/g, ' ').trim();
  if (!source) return { lines: [], cut: false, shown: '', cutAt: null };
  const w = (s) => textWidth(s, fontPx, bold);
  const words = [];
  // Keep each word's offset in the whitespace-collapsed text.
  const re = /\S+/g;
  let m;
  while ((m = re.exec(source))) words.push({ text: m[0], at: m.index });

  const lines = [];
  let line = '';
  let lineEnd = 0; // end offset of the text on this line
  let consumed = 0; // end offset of everything placed
  const queue = words.slice();
  while (queue.length) {
    const word = queue.shift();
    const trial = line ? `${line} ${word.text}` : word.text;
    if (w(trial) <= widthPx) {
      line = trial; lineEnd = word.at + word.text.length; consumed = lineEnd; continue;
    }
    if (line) {
      lines.push({ text: line, end: lineEnd });
      line = '';
      queue.unshift(word);
      if (lines.length >= maxLines) break;
      continue;
    }
    // A word wider than the line: take as many letters as fit.
    let take = '';
    for (const ch of word.text) { if (w(take + ch) > widthPx && take) break; take += ch; }
    line = take; lineEnd = word.at + take.length; consumed = lineEnd;
    lines.push({ text: line, end: lineEnd }); line = '';
    const rest = word.text.slice(take.length);
    if (rest) queue.unshift({ text: rest, at: word.at + take.length });
    if (lines.length >= maxLines) break;
  }
  if (line && lines.length < maxLines) lines.push({ text: line, end: lineEnd });

  const cut = consumed < source.length || lines.length > maxLines;
  const kept = lines.slice(0, maxLines);
  if (cut) {
    // Make room for the ellipsis on the last kept line.
    let last = kept[kept.length - 1];
    let t = last.text;
    while (t && w(`${t}…`) > widthPx) t = t.slice(0, -1);
    t = t.replace(/[\s.,;:!?-]+$/, '');
    last = { text: t, end: last.end - (last.text.length - t.length) };
    kept[kept.length - 1] = last;
    const cutAt = last.end;
    return {
      lines: kept.map((l, i) => (i === kept.length - 1 ? `${l.text}…` : l.text)),
      cut: true,
      shown: source.slice(0, cutAt).trim(),
      cutAt,
    };
  }
  return { lines: kept.map((l) => l.text), cut: false, shown: source, cutAt: null };
}

/* ---------------------------------------------------------------- reading a page */

// Every named character reference of the HTML standard (2125 names), name to text. Generated from the
// standard's table; do not edit by hand. Names are case sensitive, as in a browser.
const ENTITIES = {
  AElig: "\u00c6", AMP: "&", Aacute: "\u00c1", Abreve: "\u0102", Acirc: "\u00c2", Acy: "\u0410", Afr: "\u{1d504}",
  Agrave: "\u00c0", Alpha: "\u0391", Amacr: "\u0100", And: "\u2a53", Aogon: "\u0104", Aopf: "\u{1d538}",
  ApplyFunction: "\u2061", Aring: "\u00c5", Ascr: "\u{1d49c}", Assign: "\u2254", Atilde: "\u00c3", Auml: "\u00c4",
  Backslash: "\u2216", Barv: "\u2ae7", Barwed: "\u2306", Bcy: "\u0411", Because: "\u2235", Bernoullis: "\u212c",
  Beta: "\u0392", Bfr: "\u{1d505}", Bopf: "\u{1d539}", Breve: "\u02d8", Bscr: "\u212c", Bumpeq: "\u224e",
  CHcy: "\u0427", COPY: "\u00a9", Cacute: "\u0106", Cap: "\u22d2", CapitalDifferentialD: "\u2145", Cayleys: "\u212d",
  Ccaron: "\u010c", Ccedil: "\u00c7", Ccirc: "\u0108", Cconint: "\u2230", Cdot: "\u010a", Cedilla: "\u00b8",
  CenterDot: "\u00b7", Cfr: "\u212d", Chi: "\u03a7", CircleDot: "\u2299", CircleMinus: "\u2296",
  CirclePlus: "\u2295", CircleTimes: "\u2297", ClockwiseContourIntegral: "\u2232", CloseCurlyDoubleQuote: "\u201d",
  CloseCurlyQuote: "\u2019", Colon: "\u2237", Colone: "\u2a74", Congruent: "\u2261", Conint: "\u222f",
  ContourIntegral: "\u222e", Copf: "\u2102", Coproduct: "\u2210", CounterClockwiseContourIntegral: "\u2233",
  Cross: "\u2a2f", Cscr: "\u{1d49e}", Cup: "\u22d3", CupCap: "\u224d", DD: "\u2145", DDotrahd: "\u2911",
  DJcy: "\u0402", DScy: "\u0405", DZcy: "\u040f", Dagger: "\u2021", Darr: "\u21a1", Dashv: "\u2ae4",
  Dcaron: "\u010e", Dcy: "\u0414", Del: "\u2207", Delta: "\u0394", Dfr: "\u{1d507}", DiacriticalAcute: "\u00b4",
  DiacriticalDot: "\u02d9", DiacriticalDoubleAcute: "\u02dd", DiacriticalGrave: "`", DiacriticalTilde: "\u02dc",
  Diamond: "\u22c4", DifferentialD: "\u2146", Dopf: "\u{1d53b}", Dot: "\u00a8", DotDot: "\u20dc", DotEqual: "\u2250",
  DoubleContourIntegral: "\u222f", DoubleDot: "\u00a8", DoubleDownArrow: "\u21d3", DoubleLeftArrow: "\u21d0",
  DoubleLeftRightArrow: "\u21d4", DoubleLeftTee: "\u2ae4", DoubleLongLeftArrow: "\u27f8",
  DoubleLongLeftRightArrow: "\u27fa", DoubleLongRightArrow: "\u27f9", DoubleRightArrow: "\u21d2",
  DoubleRightTee: "\u22a8", DoubleUpArrow: "\u21d1", DoubleUpDownArrow: "\u21d5", DoubleVerticalBar: "\u2225",
  DownArrow: "\u2193", DownArrowBar: "\u2913", DownArrowUpArrow: "\u21f5", DownBreve: "\u0311",
  DownLeftRightVector: "\u2950", DownLeftTeeVector: "\u295e", DownLeftVector: "\u21bd", DownLeftVectorBar: "\u2956",
  DownRightTeeVector: "\u295f", DownRightVector: "\u21c1", DownRightVectorBar: "\u2957", DownTee: "\u22a4",
  DownTeeArrow: "\u21a7", Downarrow: "\u21d3", Dscr: "\u{1d49f}", Dstrok: "\u0110", ENG: "\u014a", ETH: "\u00d0",
  Eacute: "\u00c9", Ecaron: "\u011a", Ecirc: "\u00ca", Ecy: "\u042d", Edot: "\u0116", Efr: "\u{1d508}",
  Egrave: "\u00c8", Element: "\u2208", Emacr: "\u0112", EmptySmallSquare: "\u25fb", EmptyVerySmallSquare: "\u25ab",
  Eogon: "\u0118", Eopf: "\u{1d53c}", Epsilon: "\u0395", Equal: "\u2a75", EqualTilde: "\u2242",
  Equilibrium: "\u21cc", Escr: "\u2130", Esim: "\u2a73", Eta: "\u0397", Euml: "\u00cb", Exists: "\u2203",
  ExponentialE: "\u2147", Fcy: "\u0424", Ffr: "\u{1d509}", FilledSmallSquare: "\u25fc",
  FilledVerySmallSquare: "\u25aa", Fopf: "\u{1d53d}", ForAll: "\u2200", Fouriertrf: "\u2131", Fscr: "\u2131",
  GJcy: "\u0403", GT: ">", Gamma: "\u0393", Gammad: "\u03dc", Gbreve: "\u011e", Gcedil: "\u0122", Gcirc: "\u011c",
  Gcy: "\u0413", Gdot: "\u0120", Gfr: "\u{1d50a}", Gg: "\u22d9", Gopf: "\u{1d53e}", GreaterEqual: "\u2265",
  GreaterEqualLess: "\u22db", GreaterFullEqual: "\u2267", GreaterGreater: "\u2aa2", GreaterLess: "\u2277",
  GreaterSlantEqual: "\u2a7e", GreaterTilde: "\u2273", Gscr: "\u{1d4a2}", Gt: "\u226b", HARDcy: "\u042a",
  Hacek: "\u02c7", Hat: "^", Hcirc: "\u0124", Hfr: "\u210c", HilbertSpace: "\u210b", Hopf: "\u210d",
  HorizontalLine: "\u2500", Hscr: "\u210b", Hstrok: "\u0126", HumpDownHump: "\u224e", HumpEqual: "\u224f",
  IEcy: "\u0415", IJlig: "\u0132", IOcy: "\u0401", Iacute: "\u00cd", Icirc: "\u00ce", Icy: "\u0418", Idot: "\u0130",
  Ifr: "\u2111", Igrave: "\u00cc", Im: "\u2111", Imacr: "\u012a", ImaginaryI: "\u2148", Implies: "\u21d2",
  Int: "\u222c", Integral: "\u222b", Intersection: "\u22c2", InvisibleComma: "\u2063", InvisibleTimes: "\u2062",
  Iogon: "\u012e", Iopf: "\u{1d540}", Iota: "\u0399", Iscr: "\u2110", Itilde: "\u0128", Iukcy: "\u0406",
  Iuml: "\u00cf", Jcirc: "\u0134", Jcy: "\u0419", Jfr: "\u{1d50d}", Jopf: "\u{1d541}", Jscr: "\u{1d4a5}",
  Jsercy: "\u0408", Jukcy: "\u0404", KHcy: "\u0425", KJcy: "\u040c", Kappa: "\u039a", Kcedil: "\u0136",
  Kcy: "\u041a", Kfr: "\u{1d50e}", Kopf: "\u{1d542}", Kscr: "\u{1d4a6}", LJcy: "\u0409", LT: "<", Lacute: "\u0139",
  Lambda: "\u039b", Lang: "\u27ea", Laplacetrf: "\u2112", Larr: "\u219e", Lcaron: "\u013d", Lcedil: "\u013b",
  Lcy: "\u041b", LeftAngleBracket: "\u27e8", LeftArrow: "\u2190", LeftArrowBar: "\u21e4",
  LeftArrowRightArrow: "\u21c6", LeftCeiling: "\u2308", LeftDoubleBracket: "\u27e6", LeftDownTeeVector: "\u2961",
  LeftDownVector: "\u21c3", LeftDownVectorBar: "\u2959", LeftFloor: "\u230a", LeftRightArrow: "\u2194",
  LeftRightVector: "\u294e", LeftTee: "\u22a3", LeftTeeArrow: "\u21a4", LeftTeeVector: "\u295a",
  LeftTriangle: "\u22b2", LeftTriangleBar: "\u29cf", LeftTriangleEqual: "\u22b4", LeftUpDownVector: "\u2951",
  LeftUpTeeVector: "\u2960", LeftUpVector: "\u21bf", LeftUpVectorBar: "\u2958", LeftVector: "\u21bc",
  LeftVectorBar: "\u2952", Leftarrow: "\u21d0", Leftrightarrow: "\u21d4", LessEqualGreater: "\u22da",
  LessFullEqual: "\u2266", LessGreater: "\u2276", LessLess: "\u2aa1", LessSlantEqual: "\u2a7d", LessTilde: "\u2272",
  Lfr: "\u{1d50f}", Ll: "\u22d8", Lleftarrow: "\u21da", Lmidot: "\u013f", LongLeftArrow: "\u27f5",
  LongLeftRightArrow: "\u27f7", LongRightArrow: "\u27f6", Longleftarrow: "\u27f8", Longleftrightarrow: "\u27fa",
  Longrightarrow: "\u27f9", Lopf: "\u{1d543}", LowerLeftArrow: "\u2199", LowerRightArrow: "\u2198", Lscr: "\u2112",
  Lsh: "\u21b0", Lstrok: "\u0141", Lt: "\u226a", Map: "\u2905", Mcy: "\u041c", MediumSpace: "\u205f",
  Mellintrf: "\u2133", Mfr: "\u{1d510}", MinusPlus: "\u2213", Mopf: "\u{1d544}", Mscr: "\u2133", Mu: "\u039c",
  NJcy: "\u040a", Nacute: "\u0143", Ncaron: "\u0147", Ncedil: "\u0145", Ncy: "\u041d", NegativeMediumSpace: "\u200b",
  NegativeThickSpace: "\u200b", NegativeThinSpace: "\u200b", NegativeVeryThinSpace: "\u200b",
  NestedGreaterGreater: "\u226b", NestedLessLess: "\u226a", NewLine: "\u000a", Nfr: "\u{1d511}", NoBreak: "\u2060",
  NonBreakingSpace: "\u00a0", Nopf: "\u2115", Not: "\u2aec", NotCongruent: "\u2262", NotCupCap: "\u226d",
  NotDoubleVerticalBar: "\u2226", NotElement: "\u2209", NotEqual: "\u2260", NotEqualTilde: "\u2242\u0338",
  NotExists: "\u2204", NotGreater: "\u226f", NotGreaterEqual: "\u2271", NotGreaterFullEqual: "\u2267\u0338",
  NotGreaterGreater: "\u226b\u0338", NotGreaterLess: "\u2279", NotGreaterSlantEqual: "\u2a7e\u0338",
  NotGreaterTilde: "\u2275", NotHumpDownHump: "\u224e\u0338", NotHumpEqual: "\u224f\u0338",
  NotLeftTriangle: "\u22ea", NotLeftTriangleBar: "\u29cf\u0338", NotLeftTriangleEqual: "\u22ec", NotLess: "\u226e",
  NotLessEqual: "\u2270", NotLessGreater: "\u2278", NotLessLess: "\u226a\u0338", NotLessSlantEqual: "\u2a7d\u0338",
  NotLessTilde: "\u2274", NotNestedGreaterGreater: "\u2aa2\u0338", NotNestedLessLess: "\u2aa1\u0338",
  NotPrecedes: "\u2280", NotPrecedesEqual: "\u2aaf\u0338", NotPrecedesSlantEqual: "\u22e0",
  NotReverseElement: "\u220c", NotRightTriangle: "\u22eb", NotRightTriangleBar: "\u29d0\u0338",
  NotRightTriangleEqual: "\u22ed", NotSquareSubset: "\u228f\u0338", NotSquareSubsetEqual: "\u22e2",
  NotSquareSuperset: "\u2290\u0338", NotSquareSupersetEqual: "\u22e3", NotSubset: "\u2282\u20d2",
  NotSubsetEqual: "\u2288", NotSucceeds: "\u2281", NotSucceedsEqual: "\u2ab0\u0338", NotSucceedsSlantEqual: "\u22e1",
  NotSucceedsTilde: "\u227f\u0338", NotSuperset: "\u2283\u20d2", NotSupersetEqual: "\u2289", NotTilde: "\u2241",
  NotTildeEqual: "\u2244", NotTildeFullEqual: "\u2247", NotTildeTilde: "\u2249", NotVerticalBar: "\u2224",
  Nscr: "\u{1d4a9}", Ntilde: "\u00d1", Nu: "\u039d", OElig: "\u0152", Oacute: "\u00d3", Ocirc: "\u00d4",
  Ocy: "\u041e", Odblac: "\u0150", Ofr: "\u{1d512}", Ograve: "\u00d2", Omacr: "\u014c", Omega: "\u03a9",
  Omicron: "\u039f", Oopf: "\u{1d546}", OpenCurlyDoubleQuote: "\u201c", OpenCurlyQuote: "\u2018", Or: "\u2a54",
  Oscr: "\u{1d4aa}", Oslash: "\u00d8", Otilde: "\u00d5", Otimes: "\u2a37", Ouml: "\u00d6", OverBar: "\u203e",
  OverBrace: "\u23de", OverBracket: "\u23b4", OverParenthesis: "\u23dc", PartialD: "\u2202", Pcy: "\u041f",
  Pfr: "\u{1d513}", Phi: "\u03a6", Pi: "\u03a0", PlusMinus: "\u00b1", Poincareplane: "\u210c", Popf: "\u2119",
  Pr: "\u2abb", Precedes: "\u227a", PrecedesEqual: "\u2aaf", PrecedesSlantEqual: "\u227c", PrecedesTilde: "\u227e",
  Prime: "\u2033", Product: "\u220f", Proportion: "\u2237", Proportional: "\u221d", Pscr: "\u{1d4ab}", Psi: "\u03a8",
  QUOT: "\u0022", Qfr: "\u{1d514}", Qopf: "\u211a", Qscr: "\u{1d4ac}", RBarr: "\u2910", REG: "\u00ae",
  Racute: "\u0154", Rang: "\u27eb", Rarr: "\u21a0", Rarrtl: "\u2916", Rcaron: "\u0158", Rcedil: "\u0156",
  Rcy: "\u0420", Re: "\u211c", ReverseElement: "\u220b", ReverseEquilibrium: "\u21cb",
  ReverseUpEquilibrium: "\u296f", Rfr: "\u211c", Rho: "\u03a1", RightAngleBracket: "\u27e9", RightArrow: "\u2192",
  RightArrowBar: "\u21e5", RightArrowLeftArrow: "\u21c4", RightCeiling: "\u2309", RightDoubleBracket: "\u27e7",
  RightDownTeeVector: "\u295d", RightDownVector: "\u21c2", RightDownVectorBar: "\u2955", RightFloor: "\u230b",
  RightTee: "\u22a2", RightTeeArrow: "\u21a6", RightTeeVector: "\u295b", RightTriangle: "\u22b3",
  RightTriangleBar: "\u29d0", RightTriangleEqual: "\u22b5", RightUpDownVector: "\u294f", RightUpTeeVector: "\u295c",
  RightUpVector: "\u21be", RightUpVectorBar: "\u2954", RightVector: "\u21c0", RightVectorBar: "\u2953",
  Rightarrow: "\u21d2", Ropf: "\u211d", RoundImplies: "\u2970", Rrightarrow: "\u21db", Rscr: "\u211b", Rsh: "\u21b1",
  RuleDelayed: "\u29f4", SHCHcy: "\u0429", SHcy: "\u0428", SOFTcy: "\u042c", Sacute: "\u015a", Sc: "\u2abc",
  Scaron: "\u0160", Scedil: "\u015e", Scirc: "\u015c", Scy: "\u0421", Sfr: "\u{1d516}", ShortDownArrow: "\u2193",
  ShortLeftArrow: "\u2190", ShortRightArrow: "\u2192", ShortUpArrow: "\u2191", Sigma: "\u03a3",
  SmallCircle: "\u2218", Sopf: "\u{1d54a}", Sqrt: "\u221a", Square: "\u25a1", SquareIntersection: "\u2293",
  SquareSubset: "\u228f", SquareSubsetEqual: "\u2291", SquareSuperset: "\u2290", SquareSupersetEqual: "\u2292",
  SquareUnion: "\u2294", Sscr: "\u{1d4ae}", Star: "\u22c6", Sub: "\u22d0", Subset: "\u22d0", SubsetEqual: "\u2286",
  Succeeds: "\u227b", SucceedsEqual: "\u2ab0", SucceedsSlantEqual: "\u227d", SucceedsTilde: "\u227f",
  SuchThat: "\u220b", Sum: "\u2211", Sup: "\u22d1", Superset: "\u2283", SupersetEqual: "\u2287", Supset: "\u22d1",
  THORN: "\u00de", TRADE: "\u2122", TSHcy: "\u040b", TScy: "\u0426", Tab: "\u0009", Tau: "\u03a4", Tcaron: "\u0164",
  Tcedil: "\u0162", Tcy: "\u0422", Tfr: "\u{1d517}", Therefore: "\u2234", Theta: "\u0398",
  ThickSpace: "\u205f\u200a", ThinSpace: "\u2009", Tilde: "\u223c", TildeEqual: "\u2243", TildeFullEqual: "\u2245",
  TildeTilde: "\u2248", Topf: "\u{1d54b}", TripleDot: "\u20db", Tscr: "\u{1d4af}", Tstrok: "\u0166",
  Uacute: "\u00da", Uarr: "\u219f", Uarrocir: "\u2949", Ubrcy: "\u040e", Ubreve: "\u016c", Ucirc: "\u00db",
  Ucy: "\u0423", Udblac: "\u0170", Ufr: "\u{1d518}", Ugrave: "\u00d9", Umacr: "\u016a", UnderBar: "_",
  UnderBrace: "\u23df", UnderBracket: "\u23b5", UnderParenthesis: "\u23dd", Union: "\u22c3", UnionPlus: "\u228e",
  Uogon: "\u0172", Uopf: "\u{1d54c}", UpArrow: "\u2191", UpArrowBar: "\u2912", UpArrowDownArrow: "\u21c5",
  UpDownArrow: "\u2195", UpEquilibrium: "\u296e", UpTee: "\u22a5", UpTeeArrow: "\u21a5", Uparrow: "\u21d1",
  Updownarrow: "\u21d5", UpperLeftArrow: "\u2196", UpperRightArrow: "\u2197", Upsi: "\u03d2", Upsilon: "\u03a5",
  Uring: "\u016e", Uscr: "\u{1d4b0}", Utilde: "\u0168", Uuml: "\u00dc", VDash: "\u22ab", Vbar: "\u2aeb",
  Vcy: "\u0412", Vdash: "\u22a9", Vdashl: "\u2ae6", Vee: "\u22c1", Verbar: "\u2016", Vert: "\u2016",
  VerticalBar: "\u2223", VerticalLine: "|", VerticalSeparator: "\u2758", VerticalTilde: "\u2240",
  VeryThinSpace: "\u200a", Vfr: "\u{1d519}", Vopf: "\u{1d54d}", Vscr: "\u{1d4b1}", Vvdash: "\u22aa", Wcirc: "\u0174",
  Wedge: "\u22c0", Wfr: "\u{1d51a}", Wopf: "\u{1d54e}", Wscr: "\u{1d4b2}", Xfr: "\u{1d51b}", Xi: "\u039e",
  Xopf: "\u{1d54f}", Xscr: "\u{1d4b3}", YAcy: "\u042f", YIcy: "\u0407", YUcy: "\u042e", Yacute: "\u00dd",
  Ycirc: "\u0176", Ycy: "\u042b", Yfr: "\u{1d51c}", Yopf: "\u{1d550}", Yscr: "\u{1d4b4}", Yuml: "\u0178",
  ZHcy: "\u0416", Zacute: "\u0179", Zcaron: "\u017d", Zcy: "\u0417", Zdot: "\u017b", ZeroWidthSpace: "\u200b",
  Zeta: "\u0396", Zfr: "\u2128", Zopf: "\u2124", Zscr: "\u{1d4b5}", aacute: "\u00e1", abreve: "\u0103", ac: "\u223e",
  acE: "\u223e\u0333", acd: "\u223f", acirc: "\u00e2", acute: "\u00b4", acy: "\u0430", aelig: "\u00e6", af: "\u2061",
  afr: "\u{1d51e}", agrave: "\u00e0", alefsym: "\u2135", aleph: "\u2135", alpha: "\u03b1", amacr: "\u0101",
  amalg: "\u2a3f", amp: "&", and: "\u2227", andand: "\u2a55", andd: "\u2a5c", andslope: "\u2a58", andv: "\u2a5a",
  ang: "\u2220", ange: "\u29a4", angle: "\u2220", angmsd: "\u2221", angmsdaa: "\u29a8", angmsdab: "\u29a9",
  angmsdac: "\u29aa", angmsdad: "\u29ab", angmsdae: "\u29ac", angmsdaf: "\u29ad", angmsdag: "\u29ae",
  angmsdah: "\u29af", angrt: "\u221f", angrtvb: "\u22be", angrtvbd: "\u299d", angsph: "\u2222", angst: "\u00c5",
  angzarr: "\u237c", aogon: "\u0105", aopf: "\u{1d552}", ap: "\u2248", apE: "\u2a70", apacir: "\u2a6f",
  ape: "\u224a", apid: "\u224b", apos: "'", approx: "\u2248", approxeq: "\u224a", aring: "\u00e5", ascr: "\u{1d4b6}",
  ast: "*", asymp: "\u2248", asympeq: "\u224d", atilde: "\u00e3", auml: "\u00e4", awconint: "\u2233",
  awint: "\u2a11", bNot: "\u2aed", backcong: "\u224c", backepsilon: "\u03f6", backprime: "\u2035", backsim: "\u223d",
  backsimeq: "\u22cd", barvee: "\u22bd", barwed: "\u2305", barwedge: "\u2305", bbrk: "\u23b5", bbrktbrk: "\u23b6",
  bcong: "\u224c", bcy: "\u0431", bdquo: "\u201e", becaus: "\u2235", because: "\u2235", bemptyv: "\u29b0",
  bepsi: "\u03f6", bernou: "\u212c", beta: "\u03b2", beth: "\u2136", between: "\u226c", bfr: "\u{1d51f}",
  bigcap: "\u22c2", bigcirc: "\u25ef", bigcup: "\u22c3", bigodot: "\u2a00", bigoplus: "\u2a01", bigotimes: "\u2a02",
  bigsqcup: "\u2a06", bigstar: "\u2605", bigtriangledown: "\u25bd", bigtriangleup: "\u25b3", biguplus: "\u2a04",
  bigvee: "\u22c1", bigwedge: "\u22c0", bkarow: "\u290d", blacklozenge: "\u29eb", blacksquare: "\u25aa",
  blacktriangle: "\u25b4", blacktriangledown: "\u25be", blacktriangleleft: "\u25c2", blacktriangleright: "\u25b8",
  blank: "\u2423", blk12: "\u2592", blk14: "\u2591", blk34: "\u2593", block: "\u2588", bne: "=\u20e5",
  bnequiv: "\u2261\u20e5", bnot: "\u2310", bopf: "\u{1d553}", bot: "\u22a5", bottom: "\u22a5", bowtie: "\u22c8",
  boxDL: "\u2557", boxDR: "\u2554", boxDl: "\u2556", boxDr: "\u2553", boxH: "\u2550", boxHD: "\u2566",
  boxHU: "\u2569", boxHd: "\u2564", boxHu: "\u2567", boxUL: "\u255d", boxUR: "\u255a", boxUl: "\u255c",
  boxUr: "\u2559", boxV: "\u2551", boxVH: "\u256c", boxVL: "\u2563", boxVR: "\u2560", boxVh: "\u256b",
  boxVl: "\u2562", boxVr: "\u255f", boxbox: "\u29c9", boxdL: "\u2555", boxdR: "\u2552", boxdl: "\u2510",
  boxdr: "\u250c", boxh: "\u2500", boxhD: "\u2565", boxhU: "\u2568", boxhd: "\u252c", boxhu: "\u2534",
  boxminus: "\u229f", boxplus: "\u229e", boxtimes: "\u22a0", boxuL: "\u255b", boxuR: "\u2558", boxul: "\u2518",
  boxur: "\u2514", boxv: "\u2502", boxvH: "\u256a", boxvL: "\u2561", boxvR: "\u255e", boxvh: "\u253c",
  boxvl: "\u2524", boxvr: "\u251c", bprime: "\u2035", breve: "\u02d8", brvbar: "\u00a6", bscr: "\u{1d4b7}",
  bsemi: "\u204f", bsim: "\u223d", bsime: "\u22cd", bsol: "\u005c", bsolb: "\u29c5", bsolhsub: "\u27c8",
  bull: "\u2022", bullet: "\u2022", bump: "\u224e", bumpE: "\u2aae", bumpe: "\u224f", bumpeq: "\u224f",
  cacute: "\u0107", cap: "\u2229", capand: "\u2a44", capbrcup: "\u2a49", capcap: "\u2a4b", capcup: "\u2a47",
  capdot: "\u2a40", caps: "\u2229\ufe00", caret: "\u2041", caron: "\u02c7", ccaps: "\u2a4d", ccaron: "\u010d",
  ccedil: "\u00e7", ccirc: "\u0109", ccups: "\u2a4c", ccupssm: "\u2a50", cdot: "\u010b", cedil: "\u00b8",
  cemptyv: "\u29b2", cent: "\u00a2", centerdot: "\u00b7", cfr: "\u{1d520}", chcy: "\u0447", check: "\u2713",
  checkmark: "\u2713", chi: "\u03c7", cir: "\u25cb", cirE: "\u29c3", circ: "\u02c6", circeq: "\u2257",
  circlearrowleft: "\u21ba", circlearrowright: "\u21bb", circledR: "\u00ae", circledS: "\u24c8",
  circledast: "\u229b", circledcirc: "\u229a", circleddash: "\u229d", cire: "\u2257", cirfnint: "\u2a10",
  cirmid: "\u2aef", cirscir: "\u29c2", clubs: "\u2663", clubsuit: "\u2663", colon: ":", colone: "\u2254",
  coloneq: "\u2254", comma: ",", commat: "@", comp: "\u2201", compfn: "\u2218", complement: "\u2201",
  complexes: "\u2102", cong: "\u2245", congdot: "\u2a6d", conint: "\u222e", copf: "\u{1d554}", coprod: "\u2210",
  copy: "\u00a9", copysr: "\u2117", crarr: "\u21b5", cross: "\u2717", cscr: "\u{1d4b8}", csub: "\u2acf",
  csube: "\u2ad1", csup: "\u2ad0", csupe: "\u2ad2", ctdot: "\u22ef", cudarrl: "\u2938", cudarrr: "\u2935",
  cuepr: "\u22de", cuesc: "\u22df", cularr: "\u21b6", cularrp: "\u293d", cup: "\u222a", cupbrcap: "\u2a48",
  cupcap: "\u2a46", cupcup: "\u2a4a", cupdot: "\u228d", cupor: "\u2a45", cups: "\u222a\ufe00", curarr: "\u21b7",
  curarrm: "\u293c", curlyeqprec: "\u22de", curlyeqsucc: "\u22df", curlyvee: "\u22ce", curlywedge: "\u22cf",
  curren: "\u00a4", curvearrowleft: "\u21b6", curvearrowright: "\u21b7", cuvee: "\u22ce", cuwed: "\u22cf",
  cwconint: "\u2232", cwint: "\u2231", cylcty: "\u232d", dArr: "\u21d3", dHar: "\u2965", dagger: "\u2020",
  daleth: "\u2138", darr: "\u2193", dash: "\u2010", dashv: "\u22a3", dbkarow: "\u290f", dblac: "\u02dd",
  dcaron: "\u010f", dcy: "\u0434", dd: "\u2146", ddagger: "\u2021", ddarr: "\u21ca", ddotseq: "\u2a77",
  deg: "\u00b0", delta: "\u03b4", demptyv: "\u29b1", dfisht: "\u297f", dfr: "\u{1d521}", dharl: "\u21c3",
  dharr: "\u21c2", diam: "\u22c4", diamond: "\u22c4", diamondsuit: "\u2666", diams: "\u2666", die: "\u00a8",
  digamma: "\u03dd", disin: "\u22f2", div: "\u00f7", divide: "\u00f7", divideontimes: "\u22c7", divonx: "\u22c7",
  djcy: "\u0452", dlcorn: "\u231e", dlcrop: "\u230d", dollar: "$", dopf: "\u{1d555}", dot: "\u02d9", doteq: "\u2250",
  doteqdot: "\u2251", dotminus: "\u2238", dotplus: "\u2214", dotsquare: "\u22a1", doublebarwedge: "\u2306",
  downarrow: "\u2193", downdownarrows: "\u21ca", downharpoonleft: "\u21c3", downharpoonright: "\u21c2",
  drbkarow: "\u2910", drcorn: "\u231f", drcrop: "\u230c", dscr: "\u{1d4b9}", dscy: "\u0455", dsol: "\u29f6",
  dstrok: "\u0111", dtdot: "\u22f1", dtri: "\u25bf", dtrif: "\u25be", duarr: "\u21f5", duhar: "\u296f",
  dwangle: "\u29a6", dzcy: "\u045f", dzigrarr: "\u27ff", eDDot: "\u2a77", eDot: "\u2251", eacute: "\u00e9",
  easter: "\u2a6e", ecaron: "\u011b", ecir: "\u2256", ecirc: "\u00ea", ecolon: "\u2255", ecy: "\u044d",
  edot: "\u0117", ee: "\u2147", efDot: "\u2252", efr: "\u{1d522}", eg: "\u2a9a", egrave: "\u00e8", egs: "\u2a96",
  egsdot: "\u2a98", el: "\u2a99", elinters: "\u23e7", ell: "\u2113", els: "\u2a95", elsdot: "\u2a97",
  emacr: "\u0113", empty: "\u2205", emptyset: "\u2205", emptyv: "\u2205", emsp: "\u2003", emsp13: "\u2004",
  emsp14: "\u2005", eng: "\u014b", ensp: "\u2002", eogon: "\u0119", eopf: "\u{1d556}", epar: "\u22d5",
  eparsl: "\u29e3", eplus: "\u2a71", epsi: "\u03b5", epsilon: "\u03b5", epsiv: "\u03f5", eqcirc: "\u2256",
  eqcolon: "\u2255", eqsim: "\u2242", eqslantgtr: "\u2a96", eqslantless: "\u2a95", equals: "=", equest: "\u225f",
  equiv: "\u2261", equivDD: "\u2a78", eqvparsl: "\u29e5", erDot: "\u2253", erarr: "\u2971", escr: "\u212f",
  esdot: "\u2250", esim: "\u2242", eta: "\u03b7", eth: "\u00f0", euml: "\u00eb", euro: "\u20ac", excl: "!",
  exist: "\u2203", expectation: "\u2130", exponentiale: "\u2147", fallingdotseq: "\u2252", fcy: "\u0444",
  female: "\u2640", ffilig: "\ufb03", fflig: "\ufb00", ffllig: "\ufb04", ffr: "\u{1d523}", filig: "\ufb01",
  fjlig: "fj", flat: "\u266d", fllig: "\ufb02", fltns: "\u25b1", fnof: "\u0192", fopf: "\u{1d557}", forall: "\u2200",
  fork: "\u22d4", forkv: "\u2ad9", fpartint: "\u2a0d", frac12: "\u00bd", frac13: "\u2153", frac14: "\u00bc",
  frac15: "\u2155", frac16: "\u2159", frac18: "\u215b", frac23: "\u2154", frac25: "\u2156", frac34: "\u00be",
  frac35: "\u2157", frac38: "\u215c", frac45: "\u2158", frac56: "\u215a", frac58: "\u215d", frac78: "\u215e",
  frasl: "\u2044", frown: "\u2322", fscr: "\u{1d4bb}", gE: "\u2267", gEl: "\u2a8c", gacute: "\u01f5",
  gamma: "\u03b3", gammad: "\u03dd", gap: "\u2a86", gbreve: "\u011f", gcirc: "\u011d", gcy: "\u0433", gdot: "\u0121",
  ge: "\u2265", gel: "\u22db", geq: "\u2265", geqq: "\u2267", geqslant: "\u2a7e", ges: "\u2a7e", gescc: "\u2aa9",
  gesdot: "\u2a80", gesdoto: "\u2a82", gesdotol: "\u2a84", gesl: "\u22db\ufe00", gesles: "\u2a94", gfr: "\u{1d524}",
  gg: "\u226b", ggg: "\u22d9", gimel: "\u2137", gjcy: "\u0453", gl: "\u2277", glE: "\u2a92", gla: "\u2aa5",
  glj: "\u2aa4", gnE: "\u2269", gnap: "\u2a8a", gnapprox: "\u2a8a", gne: "\u2a88", gneq: "\u2a88", gneqq: "\u2269",
  gnsim: "\u22e7", gopf: "\u{1d558}", grave: "`", gscr: "\u210a", gsim: "\u2273", gsime: "\u2a8e", gsiml: "\u2a90",
  gt: ">", gtcc: "\u2aa7", gtcir: "\u2a7a", gtdot: "\u22d7", gtlPar: "\u2995", gtquest: "\u2a7c",
  gtrapprox: "\u2a86", gtrarr: "\u2978", gtrdot: "\u22d7", gtreqless: "\u22db", gtreqqless: "\u2a8c",
  gtrless: "\u2277", gtrsim: "\u2273", gvertneqq: "\u2269\ufe00", gvnE: "\u2269\ufe00", hArr: "\u21d4",
  hairsp: "\u200a", half: "\u00bd", hamilt: "\u210b", hardcy: "\u044a", harr: "\u2194", harrcir: "\u2948",
  harrw: "\u21ad", hbar: "\u210f", hcirc: "\u0125", hearts: "\u2665", heartsuit: "\u2665", hellip: "\u2026",
  hercon: "\u22b9", hfr: "\u{1d525}", hksearow: "\u2925", hkswarow: "\u2926", hoarr: "\u21ff", homtht: "\u223b",
  hookleftarrow: "\u21a9", hookrightarrow: "\u21aa", hopf: "\u{1d559}", horbar: "\u2015", hscr: "\u{1d4bd}",
  hslash: "\u210f", hstrok: "\u0127", hybull: "\u2043", hyphen: "\u2010", iacute: "\u00ed", ic: "\u2063",
  icirc: "\u00ee", icy: "\u0438", iecy: "\u0435", iexcl: "\u00a1", iff: "\u21d4", ifr: "\u{1d526}", igrave: "\u00ec",
  ii: "\u2148", iiiint: "\u2a0c", iiint: "\u222d", iinfin: "\u29dc", iiota: "\u2129", ijlig: "\u0133",
  imacr: "\u012b", image: "\u2111", imagline: "\u2110", imagpart: "\u2111", imath: "\u0131", imof: "\u22b7",
  imped: "\u01b5", in: "\u2208", incare: "\u2105", infin: "\u221e", infintie: "\u29dd", inodot: "\u0131",
  int: "\u222b", intcal: "\u22ba", integers: "\u2124", intercal: "\u22ba", intlarhk: "\u2a17", intprod: "\u2a3c",
  iocy: "\u0451", iogon: "\u012f", iopf: "\u{1d55a}", iota: "\u03b9", iprod: "\u2a3c", iquest: "\u00bf",
  iscr: "\u{1d4be}", isin: "\u2208", isinE: "\u22f9", isindot: "\u22f5", isins: "\u22f4", isinsv: "\u22f3",
  isinv: "\u2208", it: "\u2062", itilde: "\u0129", iukcy: "\u0456", iuml: "\u00ef", jcirc: "\u0135", jcy: "\u0439",
  jfr: "\u{1d527}", jmath: "\u0237", jopf: "\u{1d55b}", jscr: "\u{1d4bf}", jsercy: "\u0458", jukcy: "\u0454",
  kappa: "\u03ba", kappav: "\u03f0", kcedil: "\u0137", kcy: "\u043a", kfr: "\u{1d528}", kgreen: "\u0138",
  khcy: "\u0445", kjcy: "\u045c", kopf: "\u{1d55c}", kscr: "\u{1d4c0}", lAarr: "\u21da", lArr: "\u21d0",
  lAtail: "\u291b", lBarr: "\u290e", lE: "\u2266", lEg: "\u2a8b", lHar: "\u2962", lacute: "\u013a",
  laemptyv: "\u29b4", lagran: "\u2112", lambda: "\u03bb", lang: "\u27e8", langd: "\u2991", langle: "\u27e8",
  lap: "\u2a85", laquo: "\u00ab", larr: "\u2190", larrb: "\u21e4", larrbfs: "\u291f", larrfs: "\u291d",
  larrhk: "\u21a9", larrlp: "\u21ab", larrpl: "\u2939", larrsim: "\u2973", larrtl: "\u21a2", lat: "\u2aab",
  latail: "\u2919", late: "\u2aad", lates: "\u2aad\ufe00", lbarr: "\u290c", lbbrk: "\u2772", lbrace: "{",
  lbrack: "[", lbrke: "\u298b", lbrksld: "\u298f", lbrkslu: "\u298d", lcaron: "\u013e", lcedil: "\u013c",
  lceil: "\u2308", lcub: "{", lcy: "\u043b", ldca: "\u2936", ldquo: "\u201c", ldquor: "\u201e", ldrdhar: "\u2967",
  ldrushar: "\u294b", ldsh: "\u21b2", le: "\u2264", leftarrow: "\u2190", leftarrowtail: "\u21a2",
  leftharpoondown: "\u21bd", leftharpoonup: "\u21bc", leftleftarrows: "\u21c7", leftrightarrow: "\u2194",
  leftrightarrows: "\u21c6", leftrightharpoons: "\u21cb", leftrightsquigarrow: "\u21ad", leftthreetimes: "\u22cb",
  leg: "\u22da", leq: "\u2264", leqq: "\u2266", leqslant: "\u2a7d", les: "\u2a7d", lescc: "\u2aa8", lesdot: "\u2a7f",
  lesdoto: "\u2a81", lesdotor: "\u2a83", lesg: "\u22da\ufe00", lesges: "\u2a93", lessapprox: "\u2a85",
  lessdot: "\u22d6", lesseqgtr: "\u22da", lesseqqgtr: "\u2a8b", lessgtr: "\u2276", lesssim: "\u2272",
  lfisht: "\u297c", lfloor: "\u230a", lfr: "\u{1d529}", lg: "\u2276", lgE: "\u2a91", lhard: "\u21bd",
  lharu: "\u21bc", lharul: "\u296a", lhblk: "\u2584", ljcy: "\u0459", ll: "\u226a", llarr: "\u21c7",
  llcorner: "\u231e", llhard: "\u296b", lltri: "\u25fa", lmidot: "\u0140", lmoust: "\u23b0", lmoustache: "\u23b0",
  lnE: "\u2268", lnap: "\u2a89", lnapprox: "\u2a89", lne: "\u2a87", lneq: "\u2a87", lneqq: "\u2268", lnsim: "\u22e6",
  loang: "\u27ec", loarr: "\u21fd", lobrk: "\u27e6", longleftarrow: "\u27f5", longleftrightarrow: "\u27f7",
  longmapsto: "\u27fc", longrightarrow: "\u27f6", looparrowleft: "\u21ab", looparrowright: "\u21ac", lopar: "\u2985",
  lopf: "\u{1d55d}", loplus: "\u2a2d", lotimes: "\u2a34", lowast: "\u2217", lowbar: "_", loz: "\u25ca",
  lozenge: "\u25ca", lozf: "\u29eb", lpar: "(", lparlt: "\u2993", lrarr: "\u21c6", lrcorner: "\u231f",
  lrhar: "\u21cb", lrhard: "\u296d", lrm: "\u200e", lrtri: "\u22bf", lsaquo: "\u2039", lscr: "\u{1d4c1}",
  lsh: "\u21b0", lsim: "\u2272", lsime: "\u2a8d", lsimg: "\u2a8f", lsqb: "[", lsquo: "\u2018", lsquor: "\u201a",
  lstrok: "\u0142", lt: "<", ltcc: "\u2aa6", ltcir: "\u2a79", ltdot: "\u22d6", lthree: "\u22cb", ltimes: "\u22c9",
  ltlarr: "\u2976", ltquest: "\u2a7b", ltrPar: "\u2996", ltri: "\u25c3", ltrie: "\u22b4", ltrif: "\u25c2",
  lurdshar: "\u294a", luruhar: "\u2966", lvertneqq: "\u2268\ufe00", lvnE: "\u2268\ufe00", mDDot: "\u223a",
  macr: "\u00af", male: "\u2642", malt: "\u2720", maltese: "\u2720", map: "\u21a6", mapsto: "\u21a6",
  mapstodown: "\u21a7", mapstoleft: "\u21a4", mapstoup: "\u21a5", marker: "\u25ae", mcomma: "\u2a29", mcy: "\u043c",
  mdash: "\u2014", measuredangle: "\u2221", mfr: "\u{1d52a}", mho: "\u2127", micro: "\u00b5", mid: "\u2223",
  midast: "*", midcir: "\u2af0", middot: "\u00b7", minus: "\u2212", minusb: "\u229f", minusd: "\u2238",
  minusdu: "\u2a2a", mlcp: "\u2adb", mldr: "\u2026", mnplus: "\u2213", models: "\u22a7", mopf: "\u{1d55e}",
  mp: "\u2213", mscr: "\u{1d4c2}", mstpos: "\u223e", mu: "\u03bc", multimap: "\u22b8", mumap: "\u22b8",
  nGg: "\u22d9\u0338", nGt: "\u226b\u20d2", nGtv: "\u226b\u0338", nLeftarrow: "\u21cd", nLeftrightarrow: "\u21ce",
  nLl: "\u22d8\u0338", nLt: "\u226a\u20d2", nLtv: "\u226a\u0338", nRightarrow: "\u21cf", nVDash: "\u22af",
  nVdash: "\u22ae", nabla: "\u2207", nacute: "\u0144", nang: "\u2220\u20d2", nap: "\u2249", napE: "\u2a70\u0338",
  napid: "\u224b\u0338", napos: "\u0149", napprox: "\u2249", natur: "\u266e", natural: "\u266e", naturals: "\u2115",
  nbsp: "\u00a0", nbump: "\u224e\u0338", nbumpe: "\u224f\u0338", ncap: "\u2a43", ncaron: "\u0148", ncedil: "\u0146",
  ncong: "\u2247", ncongdot: "\u2a6d\u0338", ncup: "\u2a42", ncy: "\u043d", ndash: "\u2013", ne: "\u2260",
  neArr: "\u21d7", nearhk: "\u2924", nearr: "\u2197", nearrow: "\u2197", nedot: "\u2250\u0338", nequiv: "\u2262",
  nesear: "\u2928", nesim: "\u2242\u0338", nexist: "\u2204", nexists: "\u2204", nfr: "\u{1d52b}",
  ngE: "\u2267\u0338", nge: "\u2271", ngeq: "\u2271", ngeqq: "\u2267\u0338", ngeqslant: "\u2a7e\u0338",
  nges: "\u2a7e\u0338", ngsim: "\u2275", ngt: "\u226f", ngtr: "\u226f", nhArr: "\u21ce", nharr: "\u21ae",
  nhpar: "\u2af2", ni: "\u220b", nis: "\u22fc", nisd: "\u22fa", niv: "\u220b", njcy: "\u045a", nlArr: "\u21cd",
  nlE: "\u2266\u0338", nlarr: "\u219a", nldr: "\u2025", nle: "\u2270", nleftarrow: "\u219a",
  nleftrightarrow: "\u21ae", nleq: "\u2270", nleqq: "\u2266\u0338", nleqslant: "\u2a7d\u0338", nles: "\u2a7d\u0338",
  nless: "\u226e", nlsim: "\u2274", nlt: "\u226e", nltri: "\u22ea", nltrie: "\u22ec", nmid: "\u2224",
  nopf: "\u{1d55f}", not: "\u00ac", notin: "\u2209", notinE: "\u22f9\u0338", notindot: "\u22f5\u0338",
  notinva: "\u2209", notinvb: "\u22f7", notinvc: "\u22f6", notni: "\u220c", notniva: "\u220c", notnivb: "\u22fe",
  notnivc: "\u22fd", npar: "\u2226", nparallel: "\u2226", nparsl: "\u2afd\u20e5", npart: "\u2202\u0338",
  npolint: "\u2a14", npr: "\u2280", nprcue: "\u22e0", npre: "\u2aaf\u0338", nprec: "\u2280", npreceq: "\u2aaf\u0338",
  nrArr: "\u21cf", nrarr: "\u219b", nrarrc: "\u2933\u0338", nrarrw: "\u219d\u0338", nrightarrow: "\u219b",
  nrtri: "\u22eb", nrtrie: "\u22ed", nsc: "\u2281", nsccue: "\u22e1", nsce: "\u2ab0\u0338", nscr: "\u{1d4c3}",
  nshortmid: "\u2224", nshortparallel: "\u2226", nsim: "\u2241", nsime: "\u2244", nsimeq: "\u2244", nsmid: "\u2224",
  nspar: "\u2226", nsqsube: "\u22e2", nsqsupe: "\u22e3", nsub: "\u2284", nsubE: "\u2ac5\u0338", nsube: "\u2288",
  nsubset: "\u2282\u20d2", nsubseteq: "\u2288", nsubseteqq: "\u2ac5\u0338", nsucc: "\u2281", nsucceq: "\u2ab0\u0338",
  nsup: "\u2285", nsupE: "\u2ac6\u0338", nsupe: "\u2289", nsupset: "\u2283\u20d2", nsupseteq: "\u2289",
  nsupseteqq: "\u2ac6\u0338", ntgl: "\u2279", ntilde: "\u00f1", ntlg: "\u2278", ntriangleleft: "\u22ea",
  ntrianglelefteq: "\u22ec", ntriangleright: "\u22eb", ntrianglerighteq: "\u22ed", nu: "\u03bd", num: "#",
  numero: "\u2116", numsp: "\u2007", nvDash: "\u22ad", nvHarr: "\u2904", nvap: "\u224d\u20d2", nvdash: "\u22ac",
  nvge: "\u2265\u20d2", nvgt: ">\u20d2", nvinfin: "\u29de", nvlArr: "\u2902", nvle: "\u2264\u20d2", nvlt: "<\u20d2",
  nvltrie: "\u22b4\u20d2", nvrArr: "\u2903", nvrtrie: "\u22b5\u20d2", nvsim: "\u223c\u20d2", nwArr: "\u21d6",
  nwarhk: "\u2923", nwarr: "\u2196", nwarrow: "\u2196", nwnear: "\u2927", oS: "\u24c8", oacute: "\u00f3",
  oast: "\u229b", ocir: "\u229a", ocirc: "\u00f4", ocy: "\u043e", odash: "\u229d", odblac: "\u0151", odiv: "\u2a38",
  odot: "\u2299", odsold: "\u29bc", oelig: "\u0153", ofcir: "\u29bf", ofr: "\u{1d52c}", ogon: "\u02db",
  ograve: "\u00f2", ogt: "\u29c1", ohbar: "\u29b5", ohm: "\u03a9", oint: "\u222e", olarr: "\u21ba", olcir: "\u29be",
  olcross: "\u29bb", oline: "\u203e", olt: "\u29c0", omacr: "\u014d", omega: "\u03c9", omicron: "\u03bf",
  omid: "\u29b6", ominus: "\u2296", oopf: "\u{1d560}", opar: "\u29b7", operp: "\u29b9", oplus: "\u2295",
  or: "\u2228", orarr: "\u21bb", ord: "\u2a5d", order: "\u2134", orderof: "\u2134", ordf: "\u00aa", ordm: "\u00ba",
  origof: "\u22b6", oror: "\u2a56", orslope: "\u2a57", orv: "\u2a5b", oscr: "\u2134", oslash: "\u00f8",
  osol: "\u2298", otilde: "\u00f5", otimes: "\u2297", otimesas: "\u2a36", ouml: "\u00f6", ovbar: "\u233d",
  par: "\u2225", para: "\u00b6", parallel: "\u2225", parsim: "\u2af3", parsl: "\u2afd", part: "\u2202",
  pcy: "\u043f", percnt: "%", period: ".", permil: "\u2030", perp: "\u22a5", pertenk: "\u2031", pfr: "\u{1d52d}",
  phi: "\u03c6", phiv: "\u03d5", phmmat: "\u2133", phone: "\u260e", pi: "\u03c0", pitchfork: "\u22d4", piv: "\u03d6",
  planck: "\u210f", planckh: "\u210e", plankv: "\u210f", plus: "+", plusacir: "\u2a23", plusb: "\u229e",
  pluscir: "\u2a22", plusdo: "\u2214", plusdu: "\u2a25", pluse: "\u2a72", plusmn: "\u00b1", plussim: "\u2a26",
  plustwo: "\u2a27", pm: "\u00b1", pointint: "\u2a15", popf: "\u{1d561}", pound: "\u00a3", pr: "\u227a",
  prE: "\u2ab3", prap: "\u2ab7", prcue: "\u227c", pre: "\u2aaf", prec: "\u227a", precapprox: "\u2ab7",
  preccurlyeq: "\u227c", preceq: "\u2aaf", precnapprox: "\u2ab9", precneqq: "\u2ab5", precnsim: "\u22e8",
  precsim: "\u227e", prime: "\u2032", primes: "\u2119", prnE: "\u2ab5", prnap: "\u2ab9", prnsim: "\u22e8",
  prod: "\u220f", profalar: "\u232e", profline: "\u2312", profsurf: "\u2313", prop: "\u221d", propto: "\u221d",
  prsim: "\u227e", prurel: "\u22b0", pscr: "\u{1d4c5}", psi: "\u03c8", puncsp: "\u2008", qfr: "\u{1d52e}",
  qint: "\u2a0c", qopf: "\u{1d562}", qprime: "\u2057", qscr: "\u{1d4c6}", quaternions: "\u210d", quatint: "\u2a16",
  quest: "?", questeq: "\u225f", quot: "\u0022", rAarr: "\u21db", rArr: "\u21d2", rAtail: "\u291c", rBarr: "\u290f",
  rHar: "\u2964", race: "\u223d\u0331", racute: "\u0155", radic: "\u221a", raemptyv: "\u29b3", rang: "\u27e9",
  rangd: "\u2992", range: "\u29a5", rangle: "\u27e9", raquo: "\u00bb", rarr: "\u2192", rarrap: "\u2975",
  rarrb: "\u21e5", rarrbfs: "\u2920", rarrc: "\u2933", rarrfs: "\u291e", rarrhk: "\u21aa", rarrlp: "\u21ac",
  rarrpl: "\u2945", rarrsim: "\u2974", rarrtl: "\u21a3", rarrw: "\u219d", ratail: "\u291a", ratio: "\u2236",
  rationals: "\u211a", rbarr: "\u290d", rbbrk: "\u2773", rbrace: "}", rbrack: "]", rbrke: "\u298c",
  rbrksld: "\u298e", rbrkslu: "\u2990", rcaron: "\u0159", rcedil: "\u0157", rceil: "\u2309", rcub: "}",
  rcy: "\u0440", rdca: "\u2937", rdldhar: "\u2969", rdquo: "\u201d", rdquor: "\u201d", rdsh: "\u21b3",
  real: "\u211c", realine: "\u211b", realpart: "\u211c", reals: "\u211d", rect: "\u25ad", reg: "\u00ae",
  rfisht: "\u297d", rfloor: "\u230b", rfr: "\u{1d52f}", rhard: "\u21c1", rharu: "\u21c0", rharul: "\u296c",
  rho: "\u03c1", rhov: "\u03f1", rightarrow: "\u2192", rightarrowtail: "\u21a3", rightharpoondown: "\u21c1",
  rightharpoonup: "\u21c0", rightleftarrows: "\u21c4", rightleftharpoons: "\u21cc", rightrightarrows: "\u21c9",
  rightsquigarrow: "\u219d", rightthreetimes: "\u22cc", ring: "\u02da", risingdotseq: "\u2253", rlarr: "\u21c4",
  rlhar: "\u21cc", rlm: "\u200f", rmoust: "\u23b1", rmoustache: "\u23b1", rnmid: "\u2aee", roang: "\u27ed",
  roarr: "\u21fe", robrk: "\u27e7", ropar: "\u2986", ropf: "\u{1d563}", roplus: "\u2a2e", rotimes: "\u2a35",
  rpar: ")", rpargt: "\u2994", rppolint: "\u2a12", rrarr: "\u21c9", rsaquo: "\u203a", rscr: "\u{1d4c7}",
  rsh: "\u21b1", rsqb: "]", rsquo: "\u2019", rsquor: "\u2019", rthree: "\u22cc", rtimes: "\u22ca", rtri: "\u25b9",
  rtrie: "\u22b5", rtrif: "\u25b8", rtriltri: "\u29ce", ruluhar: "\u2968", rx: "\u211e", sacute: "\u015b",
  sbquo: "\u201a", sc: "\u227b", scE: "\u2ab4", scap: "\u2ab8", scaron: "\u0161", sccue: "\u227d", sce: "\u2ab0",
  scedil: "\u015f", scirc: "\u015d", scnE: "\u2ab6", scnap: "\u2aba", scnsim: "\u22e9", scpolint: "\u2a13",
  scsim: "\u227f", scy: "\u0441", sdot: "\u22c5", sdotb: "\u22a1", sdote: "\u2a66", seArr: "\u21d8",
  searhk: "\u2925", searr: "\u2198", searrow: "\u2198", sect: "\u00a7", semi: ";", seswar: "\u2929",
  setminus: "\u2216", setmn: "\u2216", sext: "\u2736", sfr: "\u{1d530}", sfrown: "\u2322", sharp: "\u266f",
  shchcy: "\u0449", shcy: "\u0448", shortmid: "\u2223", shortparallel: "\u2225", shy: "\u00ad", sigma: "\u03c3",
  sigmaf: "\u03c2", sigmav: "\u03c2", sim: "\u223c", simdot: "\u2a6a", sime: "\u2243", simeq: "\u2243",
  simg: "\u2a9e", simgE: "\u2aa0", siml: "\u2a9d", simlE: "\u2a9f", simne: "\u2246", simplus: "\u2a24",
  simrarr: "\u2972", slarr: "\u2190", smallsetminus: "\u2216", smashp: "\u2a33", smeparsl: "\u29e4", smid: "\u2223",
  smile: "\u2323", smt: "\u2aaa", smte: "\u2aac", smtes: "\u2aac\ufe00", softcy: "\u044c", sol: "/", solb: "\u29c4",
  solbar: "\u233f", sopf: "\u{1d564}", spades: "\u2660", spadesuit: "\u2660", spar: "\u2225", sqcap: "\u2293",
  sqcaps: "\u2293\ufe00", sqcup: "\u2294", sqcups: "\u2294\ufe00", sqsub: "\u228f", sqsube: "\u2291",
  sqsubset: "\u228f", sqsubseteq: "\u2291", sqsup: "\u2290", sqsupe: "\u2292", sqsupset: "\u2290",
  sqsupseteq: "\u2292", squ: "\u25a1", square: "\u25a1", squarf: "\u25aa", squf: "\u25aa", srarr: "\u2192",
  sscr: "\u{1d4c8}", ssetmn: "\u2216", ssmile: "\u2323", sstarf: "\u22c6", star: "\u2606", starf: "\u2605",
  straightepsilon: "\u03f5", straightphi: "\u03d5", strns: "\u00af", sub: "\u2282", subE: "\u2ac5", subdot: "\u2abd",
  sube: "\u2286", subedot: "\u2ac3", submult: "\u2ac1", subnE: "\u2acb", subne: "\u228a", subplus: "\u2abf",
  subrarr: "\u2979", subset: "\u2282", subseteq: "\u2286", subseteqq: "\u2ac5", subsetneq: "\u228a",
  subsetneqq: "\u2acb", subsim: "\u2ac7", subsub: "\u2ad5", subsup: "\u2ad3", succ: "\u227b", succapprox: "\u2ab8",
  succcurlyeq: "\u227d", succeq: "\u2ab0", succnapprox: "\u2aba", succneqq: "\u2ab6", succnsim: "\u22e9",
  succsim: "\u227f", sum: "\u2211", sung: "\u266a", sup: "\u2283", sup1: "\u00b9", sup2: "\u00b2", sup3: "\u00b3",
  supE: "\u2ac6", supdot: "\u2abe", supdsub: "\u2ad8", supe: "\u2287", supedot: "\u2ac4", suphsol: "\u27c9",
  suphsub: "\u2ad7", suplarr: "\u297b", supmult: "\u2ac2", supnE: "\u2acc", supne: "\u228b", supplus: "\u2ac0",
  supset: "\u2283", supseteq: "\u2287", supseteqq: "\u2ac6", supsetneq: "\u228b", supsetneqq: "\u2acc",
  supsim: "\u2ac8", supsub: "\u2ad4", supsup: "\u2ad6", swArr: "\u21d9", swarhk: "\u2926", swarr: "\u2199",
  swarrow: "\u2199", swnwar: "\u292a", szlig: "\u00df", target: "\u2316", tau: "\u03c4", tbrk: "\u23b4",
  tcaron: "\u0165", tcedil: "\u0163", tcy: "\u0442", tdot: "\u20db", telrec: "\u2315", tfr: "\u{1d531}",
  there4: "\u2234", therefore: "\u2234", theta: "\u03b8", thetasym: "\u03d1", thetav: "\u03d1",
  thickapprox: "\u2248", thicksim: "\u223c", thinsp: "\u2009", thkap: "\u2248", thksim: "\u223c", thorn: "\u00fe",
  tilde: "\u02dc", times: "\u00d7", timesb: "\u22a0", timesbar: "\u2a31", timesd: "\u2a30", tint: "\u222d",
  toea: "\u2928", top: "\u22a4", topbot: "\u2336", topcir: "\u2af1", topf: "\u{1d565}", topfork: "\u2ada",
  tosa: "\u2929", tprime: "\u2034", trade: "\u2122", triangle: "\u25b5", triangledown: "\u25bf",
  triangleleft: "\u25c3", trianglelefteq: "\u22b4", triangleq: "\u225c", triangleright: "\u25b9",
  trianglerighteq: "\u22b5", tridot: "\u25ec", trie: "\u225c", triminus: "\u2a3a", triplus: "\u2a39",
  trisb: "\u29cd", tritime: "\u2a3b", trpezium: "\u23e2", tscr: "\u{1d4c9}", tscy: "\u0446", tshcy: "\u045b",
  tstrok: "\u0167", twixt: "\u226c", twoheadleftarrow: "\u219e", twoheadrightarrow: "\u21a0", uArr: "\u21d1",
  uHar: "\u2963", uacute: "\u00fa", uarr: "\u2191", ubrcy: "\u045e", ubreve: "\u016d", ucirc: "\u00fb",
  ucy: "\u0443", udarr: "\u21c5", udblac: "\u0171", udhar: "\u296e", ufisht: "\u297e", ufr: "\u{1d532}",
  ugrave: "\u00f9", uharl: "\u21bf", uharr: "\u21be", uhblk: "\u2580", ulcorn: "\u231c", ulcorner: "\u231c",
  ulcrop: "\u230f", ultri: "\u25f8", umacr: "\u016b", uml: "\u00a8", uogon: "\u0173", uopf: "\u{1d566}",
  uparrow: "\u2191", updownarrow: "\u2195", upharpoonleft: "\u21bf", upharpoonright: "\u21be", uplus: "\u228e",
  upsi: "\u03c5", upsih: "\u03d2", upsilon: "\u03c5", upuparrows: "\u21c8", urcorn: "\u231d", urcorner: "\u231d",
  urcrop: "\u230e", uring: "\u016f", urtri: "\u25f9", uscr: "\u{1d4ca}", utdot: "\u22f0", utilde: "\u0169",
  utri: "\u25b5", utrif: "\u25b4", uuarr: "\u21c8", uuml: "\u00fc", uwangle: "\u29a7", vArr: "\u21d5",
  vBar: "\u2ae8", vBarv: "\u2ae9", vDash: "\u22a8", vangrt: "\u299c", varepsilon: "\u03f5", varkappa: "\u03f0",
  varnothing: "\u2205", varphi: "\u03d5", varpi: "\u03d6", varpropto: "\u221d", varr: "\u2195", varrho: "\u03f1",
  varsigma: "\u03c2", varsubsetneq: "\u228a\ufe00", varsubsetneqq: "\u2acb\ufe00", varsupsetneq: "\u228b\ufe00",
  varsupsetneqq: "\u2acc\ufe00", vartheta: "\u03d1", vartriangleleft: "\u22b2", vartriangleright: "\u22b3",
  vcy: "\u0432", vdash: "\u22a2", vee: "\u2228", veebar: "\u22bb", veeeq: "\u225a", vellip: "\u22ee", verbar: "|",
  vert: "|", vfr: "\u{1d533}", vltri: "\u22b2", vnsub: "\u2282\u20d2", vnsup: "\u2283\u20d2", vopf: "\u{1d567}",
  vprop: "\u221d", vrtri: "\u22b3", vscr: "\u{1d4cb}", vsubnE: "\u2acb\ufe00", vsubne: "\u228a\ufe00",
  vsupnE: "\u2acc\ufe00", vsupne: "\u228b\ufe00", vzigzag: "\u299a", wcirc: "\u0175", wedbar: "\u2a5f",
  wedge: "\u2227", wedgeq: "\u2259", weierp: "\u2118", wfr: "\u{1d534}", wopf: "\u{1d568}", wp: "\u2118",
  wr: "\u2240", wreath: "\u2240", wscr: "\u{1d4cc}", xcap: "\u22c2", xcirc: "\u25ef", xcup: "\u22c3",
  xdtri: "\u25bd", xfr: "\u{1d535}", xhArr: "\u27fa", xharr: "\u27f7", xi: "\u03be", xlArr: "\u27f8",
  xlarr: "\u27f5", xmap: "\u27fc", xnis: "\u22fb", xodot: "\u2a00", xopf: "\u{1d569}", xoplus: "\u2a01",
  xotime: "\u2a02", xrArr: "\u27f9", xrarr: "\u27f6", xscr: "\u{1d4cd}", xsqcup: "\u2a06", xuplus: "\u2a04",
  xutri: "\u25b3", xvee: "\u22c1", xwedge: "\u22c0", yacute: "\u00fd", yacy: "\u044f", ycirc: "\u0177",
  ycy: "\u044b", yen: "\u00a5", yfr: "\u{1d536}", yicy: "\u0457", yopf: "\u{1d56a}", yscr: "\u{1d4ce}",
  yucy: "\u044e", yuml: "\u00ff", zacute: "\u017a", zcaron: "\u017e", zcy: "\u0437", zdot: "\u017c",
  zeetrf: "\u2128", zeta: "\u03b6", zfr: "\u{1d537}", zhcy: "\u0436", zigrarr: "\u21dd", zopf: "\u{1d56b}",
  zscr: "\u{1d4cf}", zwj: "\u200d", zwnj: "\u200c",
};

// The HTML standard's table for the number codes 128 to 159, which mean Windows-1252's characters; '.' stays as it is.
const CP1252 = '\u20ac.\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152.\u017d..\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153.\u017e\u0178';
// The names the standard also reads without a semicolon.
const BARE = new Set(('AElig AMP Aacute Acirc Agrave Aring Atilde Auml COPY Ccedil ETH Eacute Ecirc Egrave Euml GT Iacute Icirc Igrave Iuml LT Ntilde Oacute Ocirc Ograve Oslash Otilde Ouml QUOT REG THORN Uacute Ucirc Ugrave Uuml Yacute '
  + 'aacute acirc acute aelig agrave amp aring atilde auml brvbar ccedil cedil cent copy curren deg divide eacute ecirc egrave eth euml frac12 frac14 frac34 gt iacute icirc iexcl igrave iquest iuml laquo lt macr micro middot nbsp not ntilde '
  + 'oacute ocirc ograve ordf ordm oslash otilde ouml para plusmn pound quot raquo reg sect shy sup1 sup2 sup3 szlig thorn times uacute ucirc ugrave uml uuml yacute yen yuml').split(' '));

/** `inText` is for the words of a title; in an attribute a bare name run into more letters is part of an address. */
function decodeEntities(s, inText = false) {
  return String(s).replace(/&(?:#(x[0-9a-f]+|\d+);?|([a-z][a-z0-9]*)(;|=?))/gi, (all, number, name, after) => {
    if (number) {
      const n = number[0] === 'x' || number[0] === 'X' ? parseInt(number.slice(1), 16) : parseInt(number, 10);
      if (!Number.isFinite(n) || n < 1 || n > 0x10ffff || (n >= 0xd800 && n < 0xe000)) return '';
      return n >= 128 && n < 160 && CP1252[n - 128] !== '.' ? CP1252[n - 128] : String.fromCodePoint(n);
    }
    if (after === ';' && Object.prototype.hasOwnProperty.call(ENTITIES, name)) return ENTITIES[name];
    if (!inText && after) return all;
    // The longest such name the run starts with, as a browser takes it in text.
    let end = name.length;
    while (end > 1 && !BARE.has(name.slice(0, end))) end--;
    if (!BARE.has(name.slice(0, end)) || (!inText && end < name.length)) return all;
    return ENTITIES[name.slice(0, end)] + name.slice(end) + after;
  });
}

function clean(s, inText = false) {
  if (s == null) return null;
  const t = decodeEntities(s, inText).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim();
  return t || null;
}

/**
 * The end of the tag that opens at `from` (the index just past its closing >), or -1. As in a browser, a quote
 * opens a value only straight after an =; anywhere else it is a plain character. A quoted value is one unit, so
 * a > inside it ends nothing; a quote that never closes is taken as a plain character. One pass, so a stray
 * quote cannot make later tags rescan the page.
 */
function tagEnd(text, from) {
  let i = from;
  let value = false; // only space since an =
  while (i < text.length) {
    const c = text[i];
    if (c === '>') return i + 1;
    if (value && (c === '"' || c === "'")) {
      const close = text.indexOf(c, i + 1);
      if (close >= 0) { i = close + 1; value = false; continue; }
    }
    value = c === '=' || (value && /\s/.test(c));
    i++;
  }
  return -1;
}

/** Every tag of these names, as written: `<meta ...>`. */
function tagsOf(text, names) {
  const out = [];
  const open = new RegExp(`<(?:${names})\\b`, 'gi');
  let m;
  while ((m = open.exec(text))) {
    const end = tagEnd(text, m.index + m[0].length);
    if (end < 0) break;
    out.push({ text: text.slice(m.index, end), index: m.index, end });
    open.lastIndex = end;
  }
  return out;
}

function titleOf(head) {
  const open = tagsOf(head, 'title')[0];
  if (!open) return null;
  const rest = head.slice(open.end);
  const close = rest.search(/<\/title>/i);
  return [null, close >= 0 ? rest.slice(0, close) : rest];
}

function parseAttrs(tag) {
  const attrs = {};
  const re = /([^\s"'<>\/=]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  const body = tag.replace(/^<\s*[a-zA-Z0-9]+/, '').replace(/\/?>$/, '');
  let m;
  while ((m = re.exec(body))) {
    const name = m[1].toLowerCase();
    if (!(name in attrs)) attrs[name] = m[2] !== undefined ? m[2] : m[3] !== undefined ? m[3] : m[4] !== undefined ? m[4] : '';
  }
  return attrs;
}

/**
 * Absolute http(s) URL from what a page wrote, or null. `base` is the page's
 * own address. A protocol-relative `//host/x` takes the page's scheme. Anything
 * that is not http or https (data:, javascript:, file:) is null on purpose.
 */
function resolveUrl(value, base) {
  if (value == null) return null;
  const v = String(value).trim();
  if (!v) return null;
  try {
    const u = base ? new URL(v, base) : new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.href : null;
  } catch (e) {
    return null;
  }
}

function isAbsoluteHttp(value) {
  return /^https?:\/\//i.test(String(value || '').trim());
}

/**
 * What the page says about itself. Reads the whole document, the head first: some frameworks (Next.js 15
 * among them) stream a page's title, og:* tags and icons into the body for an ordinary visitor, and only
 * the crawlers of the share places get them in the head. The head wins where a tag is in both, and what
 * was found only in the body is listed in `tagsInBody`. Tolerates unclosed tags and bad quoting, and
 * never throws. `base` is the page address for turning relative addresses into absolute ones; the
 * values as written are kept alongside in `declared`.
 */
function parseHead(html, { base = null } = {}) {
  const text = String(html == null ? '' : html);
  const bodyAt = text.search(/<body[\s>]/i);
  const strip = (s) => s.replace(/<!--[\s\S]*?(?:-->|$)/g, '').replace(/<script[\s\S]*?(?:<\/script>|$)/gi, '').replace(/<style[\s\S]*?(?:<\/style>|$)/gi, '');
  const head = strip(bodyAt >= 0 ? text.slice(0, bodyAt) : text);
  // A drawing's own <title> (an inline svg) is its caption, not the page's, and a template is not shown.
  const rest = bodyAt >= 0 ? strip(text.slice(bodyAt)).replace(/<svg\b[\s\S]*?(?:<\/svg>|$)/gi, '').replace(/<template\b[\s\S]*?(?:<\/template>|$)/gi, '') : '';

  const meta = {
    title: null, description: null, lang: null, themeColor: null,
    og: { title: null, description: null, image: null, imageAlt: null, imageWidth: null, imageHeight: null, url: null, type: null, siteName: null, locale: null },
    twitter: { card: null, title: null, description: null, image: null, imageAlt: null, site: null, creator: null },
    canonical: null, favicon: null, faviconDeclared: null, icons: [], manifest: null, base: null, tagsFound: [], tagsInBody: [],
  };
  const found = new Set();
  const inHead = new Set();

  const htmlTag = (tagsOf(head, 'html')[0] || null);
  if (htmlTag) meta.lang = clean(parseAttrs(htmlTag.text).lang);

  const baseMatch = (tagsOf(head, 'base')[0] || null);
  let root = base;
  if (baseMatch) {
    const href = clean(parseAttrs(baseMatch.text).href);
    const resolved = href ? resolveUrl(href, base) : null;
    if (resolved) { meta.base = resolved; root = resolved; }
  }

  const ogMap = { 'og:title': 'title', 'og:description': 'description', 'og:image': 'image', 'og:image:url': 'image', 'og:image:secure_url': 'image', 'og:image:alt': 'imageAlt', 'og:image:width': 'imageWidth', 'og:image:height': 'imageHeight', 'og:url': 'url', 'og:type': 'type', 'og:site_name': 'siteName', 'og:locale': 'locale' };
  const twMap = { 'twitter:card': 'card', 'twitter:title': 'title', 'twitter:description': 'description', 'twitter:image': 'image', 'twitter:image:src': 'image', 'twitter:image:alt': 'imageAlt', 'twitter:site': 'site', 'twitter:creator': 'creator' };
  const declared = {};

  // One region of the page, the head or then the body. A tag already read is never replaced, so the head wins.
  const read = (region, fromBody) => {
    const seen = (key) => { found.add(key); if (!fromBody) inHead.add(key); };
    const titleMatch = titleOf(region);
    if (titleMatch && meta.title == null) { meta.title = clean(titleMatch[1], true); if (meta.title) seen('title'); }
    const tags = tagsOf(region, 'meta|link').map((t) => t.text);
    for (const tag of tags) {
      const a = parseAttrs(tag);
      if (/^<meta/i.test(tag)) {
        const key = (a.property || a.name || '').toLowerCase().trim();
        const content = clean(a.content);
        if (!key || content == null) continue;
        if (key in ogMap) {
          const f = ogMap[key];
          // The first og:image wins, and the plain one beats its :url/:secure variants.
          if (meta.og[f] == null) { meta.og[f] = content; seen(key); if (f === 'image') declared.ogImage = content; }
          else if (key === 'og:image') seen(key);
        } else if (key in twMap) {
          const f = twMap[key];
          if (meta.twitter[f] == null) { meta.twitter[f] = content; seen(key); if (f === 'image') declared.twImage = content; }
        } else if (key === 'description' && meta.description == null) {
          meta.description = content; seen('description');
        } else if (key === 'theme-color' && meta.themeColor == null && /^#[0-9a-f]{3,8}$/i.test(content)) {
          meta.themeColor = content;
        }
      } else {
        const rel = (a.rel || '').toLowerCase().split(/\s+/);
        const href = clean(a.href);
        if (!href) continue;
        if (rel.includes('manifest') && meta.manifest == null) { meta.manifest = resolveUrl(href, root) || href; seen('manifest'); }
        if (rel.includes('canonical') && meta.canonical == null) { meta.canonical = resolveUrl(href, root) || href; seen('canonical'); }
        if (rel.includes('icon') || rel.includes('apple-touch-icon') || rel.includes('apple-touch-icon-precomposed') || rel.includes('shortcut')) {
          const absolute = resolveUrl(href, root) || href;
          if (!meta.icons.some((i) => i.href === absolute && i.rel === rel.join(' '))) meta.icons.push({ href: absolute, declared: href, rel: rel.join(' '), sizes: clean(a.sizes) });
          seen('icon');
        }
      }
    }
  };
  read(head, false);
  if (rest) read(rest, true);

  if (meta.icons.length) {
    const pick = meta.icons.find((i) => !/apple/.test(i.rel)) || meta.icons[0];
    meta.favicon = pick.href;
    meta.faviconDeclared = pick.declared;
  }
  meta.declared = declared;
  meta.tagsFound = [...found];
  meta.tagsInBody = [...found].filter((k) => !inHead.has(k));
  return meta;
}

/**
 * Which picture a platform would use, and how the page wrote it. `prefer` is
 * 'twitter' for X (which reads its own tag first) or 'og'.
 */
function imageRef(meta, base, prefer = 'og') {
  const og = meta.og.image;
  const tw = meta.twitter.image;
  const order = prefer === 'twitter' ? [['twitter:image', tw], ['og:image', og]] : [['og:image', og], ['twitter:image', tw]];
  for (const [source, declared] of order) {
    if (declared) {
      const absolute = isAbsoluteHttp(declared) || /^\/\//.test(declared);
      // With no page address to take a scheme from, //host/x is https.
      return { source, declared, relative: !absolute, url: resolveUrl(declared, meta.base || base) || (/^\/\//.test(declared) ? resolveUrl(`https:${declared}`) : null) };
    }
  }
  return null;
}

/* ------------------------------------------------------------------ the platforms */

/*
 * Sizes are CSS pixels of the card as drawn at 1x. `image` rules: minimum for
 * the picture to be used at all, the one that earns the large layout, the
 * recommended size, a documented or widely reported weight limit, and formats.
 * `sure` says how much of the card is from documentation (true) or from
 * looking at it (false); PLAN.md has the detail.
 */
const PLATFORMS = [
  { id: 'imessage', label: 'iMessage', kind: 'chat', themes: ['light', 'dark'], sure: false,
    reads: ['og:title', 'title', 'og:site_name', 'og:image', 'twitter:image', 'icon'],
    unchecked: { layouts: ['small'], themes: ['dark'] },
    specs: { width: 300, imageWidth: 300, ratioMin: 0.75, ratioMax: 2.2, largeFrom: { w: 200, h: 100 }, thumb: 80, iconBox: 40, title: { px: 15, lines: 3, bold: true, wide: 268, smallWide: 184, iconWide: 224 }, description: null,
      image: { min: { w: 1, h: 1 }, rec: { w: 1200, h: 630 }, maxBytes: null, formats: ['png', 'jpeg', 'gif', 'webp'] } } },
  { id: 'whatsapp', label: 'WhatsApp', kind: 'chat', themes: ['light', 'dark'], sure: false,
    reads: ['og:title', 'og:description', 'og:image', 'og:url'],
    specs: { width: 340, imageWidth: 340, ratio: 1.91, largeFrom: { w: 300, h: 157 }, thumb: 80, title: { px: 15, lines: 2, bold: true, wide: 316, smallWide: 224 }, description: { px: 13, lines: 2, wide: 316, smallWide: 224 },
      image: { min: { w: 1, h: 1 }, rec: { w: 1200, h: 630 }, maxBytes: 300 * 1024, maxHard: false, formats: ['png', 'jpeg', 'gif', 'webp'] } } },
  { id: 'discord', label: 'Discord', kind: 'chat', themes: ['light', 'dark'], sure: false,
    reads: ['og:site_name', 'og:title', 'og:description', 'og:image', 'twitter:card', 'theme-color'],
    unchecked: { themes: ['light'] },
    specs: { width: 432, smallWidth: 472, imageWidth: 400, maxImageH: 300, thumb: 80, title: { px: 16, lines: 2, bold: true, wide: 400, smallWide: 352, maxChars: 70, dots: true }, description: { px: 14, lines: 8, wide: 400, smallWide: 352, maxChars: 350, dots: true },
      image: { min: { w: 1, h: 1 }, rec: { w: 1200, h: 630 }, maxBytes: 10 * 1024 * 1024, formats: ['png', 'jpeg', 'gif', 'webp'] } } },
  { id: 'slack', label: 'Slack', kind: 'chat', themes: ['light', 'dark'], sure: false,
    reads: ['og:site_name', 'og:title', 'og:description', 'og:image', 'twitter:image', 'icon'],
    unchecked: { themes: ['light'], layouts: ['large'] },
    specs: { width: 480, imageWidth: 360, maxImageH: 270, thumb: 75, title: { px: 15, lines: 1, bold: true, wide: 440, smallWide: 352 }, description: { px: 15, lines: 2, wide: 440, smallWide: 352 },
      image: { min: { w: 1, h: 1 }, rec: { w: 1200, h: 630 }, maxBytes: null, formats: ['png', 'jpeg', 'gif', 'webp'] } } },
  { id: 'x', label: 'X', kind: 'social', themes: ['light', 'dark'], sure: false, unchecked: { always: 'shape' },
    reads: ['twitter:card', 'twitter:title', 'twitter:description', 'twitter:image', 'og:title', 'og:description', 'og:image'],
    specs: { width: 506, largeRatio: 2, largeMin: { w: 300, h: 157 }, smallMin: { w: 144, h: 144 }, thumb: 130, title: { px: 15, lines: 1, bold: true, wide: 460, smallWide: 340, maxChars: 70 }, description: { px: 14, lines: 2, wide: 340, maxChars: 200 },
      image: { min: { w: 144, h: 144 }, rec: { w: 1200, h: 600 }, maxBytes: 5 * 1024 * 1024, maxHard: true, formats: ['png', 'jpeg', 'gif', 'webp'] } } },
  { id: 'facebook', label: 'Facebook', kind: 'social', themes: ['light', 'dark'], sure: true,
    reads: ['og:title', 'og:description', 'og:image', 'og:url', 'og:site_name'],
    specs: { width: 500, imageWidth: 500, ratio: 1.91, largeMin: { w: 600, h: 315 }, smallMin: { w: 200, h: 200 }, thumb: 168, title: { px: 16, lines: 2, bold: true, wide: 468, smallWide: 290, maxChars: 88 }, description: { px: 14, lines: 1, wide: 468, smallWide: 290 },
      image: { min: { w: 200, h: 200 }, rec: { w: 1200, h: 630 }, maxBytes: 8 * 1024 * 1024, maxHard: true, formats: ['png', 'jpeg', 'gif', 'webp'] } } },
  { id: 'linkedin', label: 'LinkedIn', kind: 'social', themes: ['light', 'dark'], sure: false,
    reads: ['og:title', 'og:description', 'og:image', 'og:url'],
    specs: { width: 552, imageWidth: 552, ratio: 1.91, largeMin: { w: 401, h: 209 }, thumb: 96, title: { px: 14, lines: 2, bold: true, wide: 520, smallWide: 420, maxChars: 70 }, description: { px: 13, lines: 2, wide: 520, smallWide: 420 },
      image: { min: { w: 200, h: 200 }, rec: { w: 1200, h: 627 }, maxBytes: 5 * 1024 * 1024, maxHard: true, formats: ['png', 'jpeg', 'gif'] } } },
  { id: 'google', label: 'Google search', kind: 'search', themes: ['light', 'dark'], sure: true,
    reads: ['title', 'description', 'canonical', 'icon', 'og:site_name'],
    specs: { width: 620, title: { px: 20, lines: 1, wide: 590 }, description: { px: 14, lines: 2, wide: 460 },
      image: { min: { w: 8, h: 8 }, rec: { w: 48, h: 48 }, maxBytes: null, formats: ['png', 'jpeg', 'gif', 'webp', 'svg'] } } },
];

const PLATFORM_IDS = PLATFORMS.map((p) => p.id);
const platformById = (id) => PLATFORMS.find((p) => p.id === id) || null;
// The names are the platforms' own, except Google's, which is a description.
const platformLabel = (p) => (p.id === 'google' ? planWords.t('Google search') : p.label);

/*
 * Who the page is fetched as. A page may answer a share place's crawler differently from an
 * ordinary visitor (a framework that streams its tags into the body, a site that checks who is
 * asking), so by default each place's cards are made from the page as that place's own crawler is
 * given it ('each'). One of the places can be named to fetch everything as that one, and 'plain'
 * fetches as Just Peek itself. These are the user agents those crawlers announce themselves with.
 */
const CRAWLERS = {
  facebook: 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)',
  x: 'Twitterbot/1.0',
  slack: 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)',
  discord: 'Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)',
  imessage: 'facebookexternalhit/1.1 Facebot Twitterbot/1.0',
  whatsapp: `WhatsApp/${[2, 23, 20, 0].join('.')} A`,
  linkedin: 'LinkedInBot/1.0 (compatible; Mozilla/5.0; Apache-HttpClient +https://www.linkedin.com)',
  google: 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
};
const FETCH_AS_IDS = ['each', 'plain', ...PLATFORM_IDS];

/* -------------------------------------------------------------------- the cards */

function hostOf(url) {
  try { return new URL(url).host.replace(/^www\./, ''); } catch (e) { return null; }
}

function cover(boxW, boxH, fromW, fromH) {
  const imgRatio = fromW / fromH;
  const boxRatio = boxW / boxH;
  const lost = imgRatio > boxRatio ? 1 - boxRatio / imgRatio : 1 - imgRatio / boxRatio;
  return Math.max(0, Math.round(lost * 100));
}

function imageBox(platform, layout, image) {
  const s = platform.specs;
  const ratio = image.width / image.height;
  let w; let h;
  switch (platform.id) {
    case 'imessage': {
      // A small picture is a thumbnail beside the title, as on the other cards; a large one runs the card's width.
      if (layout === 'small') return { w: s.thumb, h: s.thumb };
      w = s.imageWidth;
      const r = Math.min(Math.max(ratio, s.ratioMin), s.ratioMax);
      h = Math.round(w / r);
      return { w, h, free: true };
    }
    case 'discord': {
      // A small picture sits inside an 80 by 80 box with its own shape kept, not cropped (seen on the real app).
      if (layout === 'small') { const k = Math.min(s.thumb / image.width, s.thumb / image.height, 1); return { w: Math.max(1, Math.round(image.width * k)), h: Math.max(1, Math.round(image.height * k)), free: true }; }
      w = Math.min(s.imageWidth, image.width);
      h = Math.round(w / ratio);
      if (h > s.maxImageH) { h = s.maxImageH; w = Math.round(h * ratio); }
      return { w, h, free: true };
    }
    case 'slack': {
      if (layout === 'small') return { w: s.thumb, h: s.thumb };
      w = Math.min(s.imageWidth, image.width);
      h = Math.round(w / ratio);
      if (h > s.maxImageH) { h = s.maxImageH; w = Math.round(h * ratio); }
      return { w, h, free: true };
    }
    case 'x':
      return layout === 'small' ? { w: s.thumb, h: s.thumb } : { w: s.width, h: Math.round(s.width / s.largeRatio) };
    case 'facebook':
      return layout === 'small' ? { w: s.thumb, h: s.thumb } : { w: s.imageWidth, h: Math.round(s.imageWidth / s.ratio) };
    case 'linkedin':
      return layout === 'small' ? { w: s.thumb, h: s.thumb } : { w: s.imageWidth, h: Math.round(s.imageWidth / s.ratio) };
    case 'whatsapp':
      return layout === 'small' ? { w: s.thumb, h: s.thumb } : { w: s.imageWidth, h: Math.round(s.imageWidth / s.ratio) };
    default:
      return { w: 0, h: 0 };
  }
}

function chooseLayout(platform, meta, image) {
  const s = platform.specs;
  if (platform.id === 'google') return 'result';
  if (!image || !image.loaded || !image.width || !image.height) {
    // Slack keeps the place of a picture a page promised but did not give: a grey box with a picture mark (seen on the real app).
    return platform.id === 'slack' && meta.twitter.card ? 'small' : 'text';
  }
  const { width: w, height: h } = image;
  switch (platform.id) {
    case 'imessage': return w >= s.largeFrom.w && h >= s.largeFrom.h ? 'large' : 'small';
    case 'whatsapp': return w >= s.largeFrom.w && h >= s.largeFrom.h ? 'large' : 'small';
    case 'discord': return meta.twitter.card === 'summary_large_image' ? 'large' : 'small';
    case 'slack': return meta.twitter.card === 'summary' || w < 200 ? 'small' : 'large';
    case 'x': {
      const wantsLarge = meta.twitter.card === 'summary_large_image';
      if (wantsLarge && w >= s.largeMin.w && h >= s.largeMin.h) return 'large';
      if (w >= s.smallMin.w && h >= s.smallMin.h) return 'small';
      return 'text';
    }
    case 'facebook':
      if (w >= s.largeMin.w && h >= s.largeMin.h) return 'large';
      if (w >= s.smallMin.w && h >= s.smallMin.h) return 'small';
      return 'text';
    case 'linkedin': return w < s.image.min.w || h < s.image.min.h ? 'text' : w >= s.largeMin.w ? 'large' : 'small';
    default: return 'text';
  }
}

function pick(...values) {
  for (const v of values) if (v != null && String(v).trim() !== '') return v;
  return null;
}

function platformText(id, meta) {
  const og = meta.og; const tw = meta.twitter;
  switch (id) {
    case 'x': return { title: pick(tw.title, og.title, meta.title), description: pick(tw.description, og.description, meta.description) };
    case 'google': return { title: pick(meta.title, og.title), description: pick(meta.description, og.description) };
    case 'imessage': return { title: withoutSiteName(pick(og.title, tw.title, meta.title), og.siteName), description: null };
    default: return { title: pick(og.title, tw.title, meta.title), description: pick(og.description, tw.description, meta.description) };
  }
}

/** iMessage leaves the site's name off the title: "GitHub - repo: words" and "Page - NASA" show as "repo: words" and "Page" (seen on the real app). */
function withoutSiteName(title, site) {
  const t = title == null ? null : String(title).trim();
  const name = site == null ? '' : String(site).trim();
  if (!t || !name) return t;
  const esc = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const sep = '\\s*[-\u2013\u2014|:\u00b7\u2022]\\s+';
  const cut = t.replace(new RegExp(`^${esc}${sep}`, 'i'), '').replace(new RegExp(`${sep}${esc}$`, 'i'), '').trim();
  return cut || t;
}

// dots: the place cuts to `max` characters counting its own three dots (Discord: 67 and "...", 347 and "...").
function limitChars(text, max, dots = false) {
  if (!text || !max) return text;
  const chars = [...text];
  if (chars.length <= max) return text;
  return dots ? `${chars.slice(0, max - 3).join('').trimEnd()}...` : `${chars.slice(0, max).join('').trimEnd()}…`;
}
const keptChars = (max, dots) => (dots ? max - 3 : max);

/**
 * The cards, one per platform and theme asked for. `ctx.image` is the picture
 * as the engine found it ({ loaded, width, height, bytes, format }) or null;
 * `ctx.url` is the address the page was read from.
 */
// The width of a drawn line as the cut was worked out for it; the card draws the line at exactly this width.
const measured = (line, px, bold) => Math.round(textWidth(line, px, bold) * 10) / 10;

function buildCards(meta, ctx = {}) {
  const wanted = (ctx.platforms && ctx.platforms.length ? ctx.platforms : PLATFORM_IDS).filter((id) => platformById(id));
  const themes = ctx.dark === 'dark' ? ['dark'] : ctx.dark === 'light' ? ['light'] : ['light', 'dark'];
  const domain = hostOf(ctx.url) || hostOf(meta.og.url) || hostOf(meta.canonical) || '';
  const mainImage = ctx.image || null;
  const cards = [];

  for (const id of wanted) {
    const p = platformById(id);
    const s = p.specs;
    const text = platformText(id, meta);
    // X reads its own picture first; only when that one was fetched (switches.js) is it used here.
    const image = id === 'x' && ctx.xImage ? ctx.xImage : mainImage;
    const layout = chooseLayout(p, meta, image);
    const notes = [];

    // Where a platform clamps by characters before it clamps by lines, apply that first.
    let titleText = text.title || (id === 'google' ? domain : '') || domain;
    let titleChars = false;
    if (s.title.maxChars && [...titleText].length > s.title.maxChars) { titleText = limitChars(titleText, s.title.maxChars, s.title.dots); titleChars = true; }
    const withIcon = id === 'imessage' && layout === 'text' && !!(ctx.favicon && ctx.favicon.loaded);
    const tWide = withIcon ? s.title.iconWide : layout === 'small' && s.title.smallWide ? s.title.smallWide : s.title.wide;
    const titleFit = fitText(titleText, { widthPx: tWide, fontPx: s.title.px, maxLines: s.title.lines, bold: !!s.title.bold });
    const title = { text: text.title || '', fit: tWide, lines: titleFit.lines, widths: titleFit.lines.map((l) => measured(l, s.title.px, !!s.title.bold)), cut: titleFit.cut || titleChars, cutAt: titleFit.cut ? titleFit.cutAt : titleChars ? keptChars(s.title.maxChars, s.title.dots) : null, shown: titleFit.cut ? titleFit.shown : titleChars ? [...text.title].slice(0, keptChars(s.title.maxChars, s.title.dots)).join('').trimEnd() : text.title || '' };
    if (!text.title) { title.lines = titleFit.lines; title.cut = false; title.cutAt = null; title.shown = ''; }

    let description = null;
    if (s.description && (layout !== 'large' || id !== 'x')) {
      const dWide = layout === 'small' && s.description.smallWide ? s.description.smallWide : s.description.wide;
      let dText = text.description || '';
      let dChars = false;
      if (s.description.maxChars && [...dText].length > s.description.maxChars) { dText = limitChars(dText, s.description.maxChars, s.description.dots); dChars = true; }
      const df = fitText(dText, { widthPx: dWide, fontPx: s.description.px, maxLines: s.description.lines });
      description = { text: text.description || '', fit: dWide, lines: df.lines, widths: df.lines.map((l) => measured(l, s.description.px, false)), cut: df.cut || dChars, cutAt: df.cut ? df.cutAt : dChars ? keptChars(s.description.maxChars, s.description.dots) : null, shown: df.cut ? df.shown : dChars ? [...text.description].slice(0, keptChars(s.description.maxChars, s.description.dots)).join('').trimEnd() : text.description || '' };
    }

    let img = null;
    if (id === 'slack' && layout === 'small' && !(image && image.loaded)) {
      img = { box: { w: s.thumb, h: s.thumb }, ratio: 1, crop: 'cover', lostPercent: 0, fromW: 0, fromH: 0, scale: 'ok', placeholder: true };
    } else if (layout === 'large' || layout === 'small') {
      const box = imageBox(p, layout, image);
      const lostPercent = box.free ? 0 : cover(box.w, box.h, image.width, image.height);
      img = {
        box: { w: box.w, h: box.h }, ratio: Math.round((box.w / box.h) * 100) / 100, crop: 'cover', lostPercent,
        fromW: image.width, fromH: image.height,
        scale: image.width < box.w / 2 ? 'tiny' : image.width < box.w ? 'upscaled' : 'ok',
      };
    }

    // The notes: what this platform does that matters here, in plain words.
    if (id === 'imessage') notes.push(planWords.t('Shows the title and the site only; the description is not used.'));
    if (id === 'x') {
      if (!meta.twitter.card) notes.push(planWords.t('No twitter:card, so X chooses for you; drawn as the small card.'));
      if (layout === 'large') notes.push(planWords.t('The title sits over the picture; the description is not shown.'));
      if (layout === 'large') notes.push(planWords.t('Keep words and logos out of the bottom left of the picture, where the title sits.'));
    }
    if (id === 'google') notes.push(planWords.t('Google writes its own title and description when it thinks it can do better; this is the likely one.'));
    if (id === 'discord' && layout === 'small') notes.push(planWords.t('Without twitter:card set to summary_large_image Discord shows a small picture.'));
    if (id === 'x' && ctx.xImage) notes.push(planWords.t("Drawn with the picture from twitter:image, which is different from og:image."));
    // Discord's own card is as wide as what is in it, up to a limit; Slack and the rest are one width.
    const width = cardWidth(p, layout, title, description, meta);

    for (const theme of themes) {
      // Every card that was not checked against the real app says so, in one plain sentence.
      const closeNote = closeSentence(p, layout, theme);
      cards.push({
        key: `${id}-${theme}`, platform: id, label: platformLabel(p), theme, layout, close: !!closeNote, closeNote,
        width, height: cardHeight(p, layout, img, title, description),
        siteName: pick(meta.og.siteName, domain), domain,
        accent: id === 'discord' ? meta.themeColor || null : null,
        title, description, image: img,
        favicon: id === 'google' || id === 'slack' || (id === 'imessage' && layout === 'text') ? !!(ctx.favicon && ctx.favicon.loaded) : false,
        notes: closeNote ? [...notes, closeNote] : notes,
      });
    }
  }
  return cards;
}

/**
 * The one plain sentence a card carries when it was not checked against the real app, or null when it was.
 * A place with no `unchecked` entry is a guess everywhere; one with an entry is a guess only in the themes and
 * layouts it names (the rest was compared with the real app); X is only unchecked in its picture's shape.
 */
function closeSentence(p, layout, theme) {
  if (p.sure) return null;
  const u = p.unchecked;
  if (!u) return planWords.t('This card is a close guess, not checked against the real app.');
  if (u.always === 'shape') return planWords.t('The shape of the picture is a close guess, not checked against the real app.');
  if (u.layouts && u.layouts.includes(layout)) return layout === 'large' ? planWords.t('The card with a big picture is a close guess, not checked against the real app.') : planWords.t('The card with a small picture is a close guess, not checked against the real app.');
  if (u.themes && u.themes.includes(theme)) return theme === 'light' ? planWords.t('The light card is a close guess, not checked against the real app.') : planWords.t('The dark card is a close guess, not checked against the real app.');
  return null;
}

/** Discord draws its card as wide as its words, up to the width of its picture or its thumbnail beside the text. */
function cardWidth(p, layout, title, description, meta) {
  const s = p.specs;
  if (p.id !== 'discord') return s.width;
  if (layout === 'large') return s.width;
  if (layout === 'small') return s.smallWidth;
  const widest = Math.max(
    textWidth(String(meta.og.siteName || ''), 12, false),
    ...title.lines.map((l) => textWidth(l, s.title.px, true)),
    ...(description ? description.lines.map((l) => textWidth(l, s.description.px, false)) : [0]));
  return Math.min(s.width, Math.ceil(widest) + 40);
}

function cardHeight(p, layout, img, title, description) {
  const pad = 12;
  const titleH = title.lines.length * Math.round(p.specs.title.px * 1.3);
  const descH = description ? description.lines.length * Math.round(p.specs.description.px * 1.35) : 0;
  const domainH = 18;
  if (layout === 'result') return pad + 28 + titleH + 6 + descH + pad;
  // Slack and Discord set the text first and the picture below it, with a small gap.
  if (layout === 'large' && (p.id === 'slack' || p.id === 'discord')) return pad + domainH + titleH + (descH ? 4 + descH : 0) + 8 + (img ? img.box.h : 0) + pad;
  if (layout === 'large') return (img ? img.box.h : 0) + (p.id === 'x' ? 0 : pad + domainH + titleH + (descH ? 4 + descH : 0) + pad);
  // Slack: the title, the description, then a line with the site, and a picture box as high as the card at the right.
  if (p.id === 'slack') return Math.max(img ? img.box.h : 0, pad + titleH + (descH ? 4 + descH : 0) + 6 + 16 + pad);
  // iMessage with no picture: the title, then the site, at the left of the site's icon.
  if (p.id === 'imessage' && layout === 'text') return Math.max(56, pad + titleH + 4 + 16 + pad);
  if (layout === 'small') return Math.max(img ? img.box.h : 0, pad + domainH + titleH + descH + pad) + (img ? 0 : 0);
  return pad + domainH + titleH + (descH ? 4 + descH : 0) + pad;
}

/* ---------------------------------------------------------------------- warnings */

const mb = (n) => `${Math.round((n / (1024 * 1024)) * 10) / 10} MB`;
const kb = (n) => `${Math.round(n / 1024)} KB`;

function weight(n) { return n >= 1024 * 1024 ? mb(n) : kb(n); }

// Parameters that only say where a visitor came from. A shared address is better without them.
const TRACKING = /^(utm_[a-z0-9_]+|fbclid|gclid|dclid|msclkid|mc_cid|mc_eid|igshid|ref|ref_src|ref_url|_ga|_gl|si)$/i;
const isTrackingParam = (name) => TRACKING.test(String(name));

/** The parts of an address that decide which page it is: host without www, path without a trailing slash, and the query that is not tracking. */
function addressKey(value, base) {
  try {
    const u = new URL(String(value), base || undefined);
    const query = [...u.searchParams.entries()].filter(([k]) => !TRACKING.test(k)).map(([k, v]) => `${k}=${v}`).sort();
    return { host: u.host.toLowerCase().replace(/^www\./, ''), path: decodeURIComponent(u.pathname).replace(/\/+$/, '') || '/', query };
  } catch (e) {
    return null;
  }
}

/**
 * Plain warnings about the page. Each is `{ id, severity, platform, message,
 * where?, fix?, family? }`. `family` points to a sibling tool that can help
 * ('icons' for a missing favicon, 'shots' for a picture of the whole page).
 */
function findWarnings(meta, ctx = {}) {
  const out = [];
  const add = (id, severity, platform, message, extra = {}) => out.push({ id, severity, platform, message, ...extra });
  const image = ctx.image || null;
  const ref = ctx.imageRef || null;
  const isFile = ctx.source === 'file';
  const cards = ctx.cards || [];
  const platforms = ctx.platforms && ctx.platforms.length ? ctx.platforms : PLATFORM_IDS;
  const label = (id) => platformLabel(platformById(id));

  // Tags.
  if (!meta.title && !meta.og.title && !meta.twitter.title) add('no-title', 'problem', null, planWords.t('The page has no title at all, so every platform will show only the address.'), { fix: planWords.t('Add a <title> and og:title.') });
  else if (!meta.og.title) add('no-og-title', 'warn', null, planWords.t('No og:title. Most platforms fall back to the page title, but they are allowed to choose differently.'), { fix: planWords.t('Add <meta property="og:title" content="...">.') });
  if (!meta.og.description) {
    if (!meta.description && !meta.twitter.description) add('no-description', 'warn', null, planWords.t('No description anywhere, so cards that show one will show none.'), { fix: planWords.t('Add og:description and a description meta tag.') });
    else add('no-og-description', 'warn', null, planWords.t('No og:description. Platforms will borrow the description meta tag, if they read it.'), { fix: planWords.t('Add <meta property="og:description" content="...">.') });
  }
  if (!meta.og.image && !meta.twitter.image) add('no-og-image', 'problem', null, planWords.t('No og:image, so most platforms will show a plain text card with no picture.'), { fix: planWords.t('Add <meta property="og:image" content="a full address"> (1200 by 630 is the safe size).') });
  else if (!meta.og.image) add('no-og-image', 'warn', null, planWords.t('No og:image (only twitter:image). Only X reads that one; everywhere else gets no picture.'), { fix: planWords.t('Add og:image as well.') });
  if (!meta.og.url) add('no-og-url', 'info', null, planWords.t('No og:url. Platforms then use the address they were given, tracking parameters and all.'), { fix: planWords.t('Add <meta property="og:url" content="the clean address">.') });
  // og:url that names another page: Facebook, LinkedIn and WhatsApp follow it, so the share shows and links that page.
  if (meta.og.url && ctx.pageUrl && !isFile && platforms.some((id) => ['facebook', 'linkedin', 'whatsapp'].includes(id))) {
    const here = addressKey(ctx.pageUrl);
    const named = addressKey(meta.og.url, ctx.pageUrl);
    // A development server's og:url rightly names the live site, so there only the path has to agree.
    const moved = here && named && here.host !== named.host && !(isLocalHost(here.host) && !isLocalHost(named.host));
    if (here && named && (moved || here.path !== named.path)) {
      add('og-url-elsewhere', 'problem', null, planWords.t('og:url points at another page ({address}). Facebook and LinkedIn follow it, so a share of this page shows and links that page instead.', { address: meta.og.url }), { fix: planWords.t("Make og:url this page's own address.") });
    } else if (here && named && here.query.length && here.query.join('&') !== named.query.join('&')) {
      add('og-url-drops-query', 'warn', null, planWords.t('og:url leaves out what this address has after the question mark ({query}). Facebook and LinkedIn follow og:url, so if that part changes what the page shows, a share lands on the page without it.', { query: here.query.join('&') }), { fix: planWords.t('Put it in og:url, or share the address without it.') });
    }
  }
  // Tags that only arrived in the body of the page (a framework that streams them in), so a place that reads the head alone would miss them.
  if (meta.tagsInBody && ['title', 'og:title', 'og:image'].some((k) => meta.tagsInBody.includes(k))) {
    add('tags-in-body', 'info', null, planWords.t('The tags came in the body of the page, not the head (some frameworks stream them in). A place that reads only the head would not see them, unless the site sends them in the head to that place.'), { fix: planWords.t('Have the server put the title and og tags in the head.') });
  }
  if (platforms.includes('x') && !meta.twitter.card) add('no-twitter-card', 'warn', 'x', planWords.t('No twitter:card, so X decides how to draw it, and usually chooses the small card.'), { fix: planWords.t('Add <meta name="twitter:card" content="summary_large_image">.') });
  if (!meta.canonical && platforms.includes('google')) add('no-canonical', 'info', 'google', planWords.t('No canonical link. Search engines may treat address variations as separate pages.'), { fix: planWords.t('Add <link rel="canonical" href="...">.') });
  if (platforms.includes('google') && !meta.description) add('no-meta-description', 'warn', 'google', planWords.t('No description meta tag. Google will pick a snippet from the page text instead.'), { fix: planWords.t('Add <meta name="description" content="...">.') });

  // The picture.
  if (ref && ref.relative) {
    add('image-relative', 'warn', null, planWords.t('The image address is relative ({address}). Platforms fetch it on their own and many will not resolve it.', { address: ref.declared }), { fix: planWords.t('Use a full address starting with https.') });
  }
  if (ref && !image && ctx.imageOutside) {
    add('image-outside-folder', 'warn', null, planWords.t("The image ({address}) is outside the page's own folder, so it was not read.", { address: ref.declared }), { fix: planWords.t('Keep the picture next to the page, or beneath it.') });
  } else if (isFile && ref && ref.url && !ctx.imageLocal && !image) {
    add('image-not-checked', 'info', null, planWords.t('The image is online ({address}), and this is a local file, so it was not fetched. The cards show no picture.', { address: ref.url }), { fix: planWords.t('Open the page by its address to see the picture.') });
  } else if (ref && (!image || !image.loaded)) {
    add('image-not-loaded', 'problem', null, (image && image.error ? planWords.t('The image did not load: {reason}.', { reason: String(image.error).replace(/[.\s]+$/, '') }) : planWords.t('The image did not load.')), { where: ref.declared, fix: planWords.t('Check the address opens in a browser, and that it is a picture.') });
  }
  if (ref && !meta.og.imageAlt && !meta.twitter.imageAlt) {
    add('no-image-alt', 'info', null, planWords.t('The picture has no description (og:image:alt), so it is read out as nothing to people who cannot see it.'), { fix: planWords.t('Add <meta property="og:image:alt" content="what the picture shows">.') });
  }
  if (ref && ref.url && /^http:\/\//i.test(ref.url) && ctx.url && /^https:\/\//i.test(ctx.url)) {
    add('image-http', 'warn', null, planWords.t('The page is secure but its picture address is not (http://). Some platforms refuse it.'), { fix: planWords.t('Use https for the image.') });
  }
  if (image && image.loaded) {
    if (image.transparent && image.transparent.share >= 0.05) {
      const percent = Math.round(image.transparent.share * 100);
      add('image-transparent', 'warn', null, planWords.t('The picture is transparent in about {percent} percent of it. On a card it takes the colour behind it, so on a dark card a dark logo or dark words can nearly disappear.', { percent }), { fix: planWords.t('Put the picture on a solid background.') });
    }
    if (image.format === 'svg') add('image-format', 'problem', null, planWords.t('The image is an SVG. None of these platforms will use one for a card.'), { fix: planWords.t('Use a PNG or JPEG.') });
    else if (image.format === 'avif') add('image-format', 'warn', null, planWords.t('The image is AVIF. Several platforms do not read it.'), { fix: planWords.t('Use a PNG or JPEG.') });
    for (const id of platforms) {
      const p = platformById(id);
      if (id === 'google') continue;
      const rules = p.specs.image;
      const { width: w, height: h, bytes } = image;
      if (image.format && image.format !== 'svg' && image.format !== 'avif' && !rules.formats.includes(image.format)) {
        add('image-format', 'warn', id, planWords.t('{platform} may not show a {format} picture.', { platform: label(id), format: image.format.toUpperCase() }), { fix: planWords.t('Use a PNG or JPEG.') });
      }
      if (w && h && (w < rules.min.w || h < rules.min.h)) {
        add('image-small', 'problem', id, planWords.t('The image is {w} by {h}. {platform} needs at least {minW} by {minH} and will leave it out.', { w, h, platform: label(id), minW: rules.min.w, minH: rules.min.h }), { fix: planWords.t('Make it {w} by {h}.', { w: rules.rec.w, h: rules.rec.h }) });
      } else if (w && h) {
        const card = cards.find((c) => c.platform === id && c.image);
        if (card && card.image.scale !== 'ok') add('image-small', 'warn', id, planWords.t('The image is {w} by {h}, smaller than the {box} px {platform} draws it at, so it will look soft.', { w, h, box: card.image.box.w, platform: label(id) }), { fix: planWords.t('Make it {w} by {h}.', { w: rules.rec.w, h: rules.rec.h }) });
        if (card && card.image.lostPercent >= 15) add('image-ratio', 'warn', id, planWords.t('{platform} crops the picture to {ratio}:1 and will cut away about {percent}% of it.', { platform: label(id), ratio: card.image.ratio, percent: card.image.lostPercent }), { fix: planWords.t('Keep the important part in the middle, or make it {w} by {h}.', { w: rules.rec.w, h: rules.rec.h }) });
        // Facebook and LinkedIn draw the small card only for size; X also when the page does not ask for the large one.
        const tooSmall = id !== 'x' || (meta.twitter.card !== 'summary' && card && (card.image.fromW < p.specs.largeMin.w || card.image.fromH < p.specs.largeMin.h));
        if (card && card.layout === 'small' && tooSmall && ['x', 'facebook', 'linkedin'].includes(id)) add('image-small', 'warn', id, planWords.t('The image is {w} by {h}: too small for the large card on {platform}, so it gets the small one.', { w, h, platform: label(id) }), { fix: planWords.t('Make it {w} by {h}.', { w: rules.rec.w, h: rules.rec.h }) });
      }
      if (rules.maxBytes && bytes && bytes > rules.maxBytes) {
        const hard = rules.maxHard !== false;
        add('image-heavy', hard ? 'problem' : 'warn', id, hard
          ? planWords.t('The image weighs {size}; {platform} accepts up to {limit} and will drop it.', { size: weight(bytes), platform: label(id), limit: weight(rules.maxBytes) })
          : planWords.t('The image weighs {size}. {platform} often skips pictures over about {limit} (reported by many, not documented).', { size: weight(bytes), platform: label(id), limit: weight(rules.maxBytes) }), { fix: planWords.t('Save the file as a smaller JPEG, or compress it. If a server draws the picture, have it send a JPEG instead of a PNG: the same picture is often a fifth of the size.') });
      }
    }
  }

  // X reads twitter:image before og:image. When the two differ, say which one the card is drawn from.
  if (platforms.includes('x') && meta.twitter.image && meta.og.image && meta.twitter.image !== meta.og.image) {
    if (ctx.xImage && !ctx.xImage.loaded) add('twitter-image-not-loaded', 'warn', 'x', planWords.t('The twitter:image did not load: {reason}. X reads that one first.', { reason: String(ctx.xImage.error || planWords.t('no picture came back')).replace(/[.\s]+$/, '') }), { where: meta.twitter.image, fix: planWords.t('Check the address opens in a browser, and that it is a picture.') });
    else if (!ctx.xImage) add('twitter-image-differs', 'info', 'x', planWords.t('X reads twitter:image first, and it is not the same as og:image. The X card here is drawn with the og:image picture.'), { fix: planWords.t('Turn on "Use X\'s own picture" to fetch the twitter:image as well.') });
  }

  // Text that will be cut. Light and dark are cut the same, so look at one.
  const seen = new Set();
  for (const card of cards) {
    if (seen.has(card.platform)) continue;
    seen.add(card.platform);
    for (const [name, part] of [['title', card.title], ['description', card.description]]) {
      if (part && part.cut) {
        const after = part.shown.length > 28 ? `…${part.shown.slice(-28)}` : part.shown;
        // How many characters this place shows of it: the number to keep what matters under.
        const limit = [...part.shown].length;
        add(`${name}-cut`, name === 'title' ? 'warn' : 'info', card.platform, (card.platform === 'x'
          ? (name === 'title' ? planWords.t('{platform} will cut the title after "{after}".', { platform: label(card.platform), after }) : planWords.t('{platform} will cut the description after "{after}".', { platform: label(card.platform), after }))
          : (name === 'title' ? planWords.t('{platform} may cut the title after "{after}".', { platform: label(card.platform), after }) : planWords.t('{platform} may cut the description after "{after}".', { platform: label(card.platform), after }))), { where: planWords.t('after character {n}', { n: limit }), fix: planWords.tn(limit, 'Put what matters in the first {n} character.', 'Put what matters in the first {n} characters.'), limit });
      }
    }
  }

  // X draws its title over the bottom left of a large picture, over whatever the picture has there.
  const xCard = cards.find((c) => c.platform === 'x' && c.layout === 'large' && c.image);
  if (xCard) {
    const percent = Math.ceil((34 / xCard.image.box.h) * 100);
    add('x-title-overlay', 'info', 'x', planWords.t('X draws the title over the bottom left of the picture, over the lowest {percent} percent of it, as far across as the title is long.', { percent }), { fix: planWords.t('Keep words and logos out of that corner.') });
  }

  // Icon.
  if (!meta.favicon && !(ctx.favicon && ctx.favicon.loaded)) add('no-favicon', 'info', null, planWords.t('No icon (favicon) is named in the page. Google and Slack show one next to the site.'), { fix: planWords.t('Add <link rel="icon" href="...">.'), family: 'icons' });
  else if (isFile && /^\/(?!\/)/.test(String(meta.favicon || ''))) add('favicon-root-relative', 'info', null, planWords.t('The icon address starts with a slash, which a local file cannot resolve, so it was not checked.'), { where: meta.favicon, fix: planWords.t('Open the page by its address to check the icon.'), family: 'icons' });
  else if (ctx.favicon && ctx.favicon.outside) add('favicon-outside-folder', 'info', null, planWords.t("The icon is outside this page's own folder, so it was not checked."), { where: meta.faviconDeclared || meta.favicon, fix: planWords.t('Open the page by its address to check the icon.'), family: 'icons' });
  else if (ctx.favicon && ctx.favicon.attempted && !ctx.favicon.loaded) add('favicon-not-loaded', 'warn', null, ctx.favicon.error ? planWords.t('The icon the page names could not be used: {reason}.', { reason: String(ctx.favicon.error).replace(/[.\s]+$/, '') }) : planWords.t('The icon the page names did not load.'), { where: meta.favicon, fix: planWords.t('Check the address opens, and is a picture.'), family: 'icons' });

  // The other icons a site is judged by. Both only point at Just Icons: the manifest itself is
  // never fetched (it is not one of the things this tool may ask for).
  if (!meta.icons.some((i) => /apple-touch-icon/.test(i.rel))) add('no-apple-touch-icon', 'info', null, planWords.t('No Apple touch icon. iPhones and iPads use it when someone adds the page to the home screen.'), { fix: planWords.t('Add <link rel="apple-touch-icon" href="..."> (180 by 180).'), family: 'icons' });
  if (!meta.manifest) add('no-manifest-icons', 'info', null, planWords.t('No web manifest is linked, so there are no icons for Android and installed apps. The manifest itself is never fetched here.'), { fix: planWords.t('Add <link rel="manifest" href="..."> with 192 and 512 pixel icons.'), family: 'icons' });

  return out;
}

/* ------------------------------------------------------------------ addresses */

/** Loopback, private, link-local, unspecified and mapped forms, v4 and v6. */
function isPrivateAddress(ip) {
  let s = String(ip || '').trim().toLowerCase().replace(/^\[|\]$/g, '').replace(/%.*$/, '');
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(s);
  if (mapped) s = mapped[1];
  const mappedHex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(s);
  if (mappedHex) {
    const hi = parseInt(mappedHex[1], 16); const lo = parseInt(mappedHex[2], 16);
    s = `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
  }
  const v4 = /^(\d+)\.(\d+)\.(\d+)\.(\d+)$/.exec(s);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    return a === 0 || a === 10 || a === 127 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127) || a >= 224;
  }
  if (s.includes(':')) {
    if (s === '::' || s === '::1') return true;
    const first = parseInt(s.split(':')[0] || '0', 16);
    if ((first & 0xfe00) === 0xfc00) return true; // fc00::/7
    if ((first & 0xffc0) === 0xfe80) return true; // fe80::/10
    if ((first & 0xff00) === 0xff00) return true; // multicast
    return false;
  }
  return true; // not an address at all: do not trust it
}

/** A host (with or without a port) that is this computer or a private network's. */
function isLocalHost(host) {
  const name = String(host).replace(/:\d+$/, '');
  if (/^(\d+\.){3}\d+$|^\[/.test(name)) return isPrivateAddress(name);
  return /(^|\.)(localhost|local)$/.test(name);
}

/*
 * The one reading of what a person typed, used by the command line, the engine and the window.
 *   url           an http or https address; `url` is the absolute address (a bare name gets https,
 *                 localhost and an IP address, with or without a port, get http)
 *   other-scheme  ftp:, file:, javascript: and the like, which are never looked at
 *   path          a name that exists on this computer (`exists` says so; this file never asks the disk)
 *   missing       anything else: a name with a file ending a page or a list would have (list.txt,
 *                 notes.md, page.php), or a path, that is not there. It is never fetched.
 * `host/path.html` has a host and a path, so it is an address; `page.html` alone is a file name.
 */
const SLASHES = '//'; // kept apart so the network check does not read a guess as a hard-wired address
const FILE_ENDINGS = /\.(txt|md|php|html?|xhtml|json|csv)$/i;
const LOCAL_HOST = /^(localhost|\d{1,3}(\.\d{1,3}){3}|\[[0-9a-f:]+\])(:\d+)?([\/?#]|$)/i;
const DOTTED_HOST = /^[a-z0-9-]+(\.[a-z0-9-]+)+(:\d+)?([\/?#]|$)/i;

function readAddress(input, exists = false) {
  const s = String(input == null ? '' : input).trim();
  const done = (kind, url = null) => ({ kind, url });
  if (!s) return done('missing');
  if (exists) return done('path');
  if (/^https?:\/\//i.test(s)) {
    try { return done('url', new URL(s).href); } catch (e) { return done('missing'); }
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(s) || /^(data|javascript|mailto|file):/i.test(s)) return done('other-scheme');
  let guess = null;
  if (LOCAL_HOST.test(s)) guess = `http:${SLASHES}${s}`;
  else if (DOTTED_HOST.test(s) && (/[\/?#]/.test(s) || !FILE_ENDINGS.test(s))) guess = `https:${SLASHES}${s}`;
  if (!guess) return done('missing');
  try { return done('url', new URL(guess).href); } catch (e) { return done('missing'); }
}

const justpeekPlan = {
  PLATFORMS, PLATFORM_IDS, platformById, platformLabel, isTrackingParam, CRAWLERS, FETCH_AS_IDS,
  charWidth, textWidth, fitText,
  decodeEntities, parseHead, resolveUrl, isAbsoluteHttp, imageRef,
  buildCards, findWarnings, useWords, words, isPrivateAddress, readAddress, hostOf,
};

if (typeof module !== 'undefined' && module.exports) {
  module.exports = justpeekPlan;
} else if (typeof window !== 'undefined') {
  window.justpeekPlan = justpeekPlan;
}

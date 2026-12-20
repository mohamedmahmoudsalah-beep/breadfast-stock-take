/** Right-to-left (Arabic) text for jsPDF.
 *  jsPDF shapes Arabic letters but does not lay out mixed lines (Arabic words with numbers / English names inside).
 *  So a line is cut into runs by direction — Arabic runs are drawn by jsPDF (shaped), English / number runs are drawn as plain
 *  text — and the runs are placed from the right edge to the left, which is how an Arabic paragraph reads. */
import type { jsPDF } from 'jspdf';

export type Dir = 'ar' | 'ltr' | 'brk' | 'pun';
export interface Token {
  text: string;
  dir: Dir;
  /** no space before this token (a bracket glued to the word next to it) */
  glue: boolean;
}

const AR = /[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/;
const LAT = /[A-Za-z0-9]/;
/** sentence punctuation: drawn on its own, because jsPDF moves it to the wrong end of an Arabic run */
const PUN = new Set(['.', ':', ',', '!', '?', ';', '\u060C', '\u061B', '\u061F']);
const ARPUN = /[\u060C\u061B\u061F]/;
const isPun = (w: string) => w.length > 0 && [...w].every((c) => PUN.has(c) || c === '-' || c === '_');
const OPEN = new Set(['(', '[']);
const CLOSE = new Set([')', ']']);
const MIRROR: Record<string, string> = { '(': ')', ')': '(', '[': ']', ']': '[' };

/** Words with their direction. Brackets are split off the words; punctuation takes the direction of its neighbours. */
export function tokenize(text: string): Token[] {
  const raw: { text: string; dir: Dir | 'neutral'; glue: boolean }[] = [];
  for (const chunk of text.split(/\s+/).filter(Boolean)) {
    let word = chunk;
    const lead: string[] = [];
    const trail: string[] = [];
    while (word.length > 1 && OPEN.has(word[0])) {
      lead.push(word[0]);
      word = word.slice(1);
    }
    while (word.length > 1 && (CLOSE.has(word[word.length - 1]) || PUN.has(word[word.length - 1])) && !isPun(word)) {
      trail.unshift(word[word.length - 1]);
      word = word.slice(0, -1);
    }
    let first = true;
    for (const b of lead) {
      raw.push({ text: b, dir: 'neutral', glue: !first });
      first = false;
    }
    if (word) raw.push({ text: word, dir: isPun(word) ? 'pun' : AR.test(word) ? 'ar' : LAT.test(word) ? 'ltr' : 'neutral', glue: !first });
    for (const b of trail) raw.push({ text: b, dir: PUN.has(b) ? 'pun' : 'neutral', glue: true });
  }
  // neutral brackets: "(" follows the next word, everything else the previous one (punctuation is skipped)
  const dirAt = (i: number, step: 1 | -1): Dir | null => {
    for (let k = i + step; k >= 0 && k < raw.length; k += step) if (raw[k].dir !== 'neutral' && raw[k].dir !== 'pun') return raw[k].dir as Dir;
    return null;
  };
  return raw.map((r, i) => {
    let dir: Dir;
    if (r.dir !== 'neutral') dir = r.dir;
    else if (OPEN.has(r.text)) dir = dirAt(i, 1) ?? dirAt(i, -1) ?? 'ar';
    else if (CLOSE.has(r.text)) dir = dirAt(i, -1) ?? dirAt(i, 1) ?? 'ar';
    else dir = dirAt(i, -1) === 'ltr' && dirAt(i, 1) === 'ltr' ? 'ltr' : 'pun'; // "12 / 12 / 2026" stays one number run; "a / b" across scripts is drawn on its own
    // a bracket that sits inside Arabic text is mirrored and drawn on its own
    if (dir === 'ar' && r.dir === 'neutral' && (OPEN.has(r.text) || CLOSE.has(r.text))) return { text: MIRROR[r.text], dir: 'brk' as Dir, glue: r.glue };
    return { text: r.text, dir, glue: r.glue };
  });
}

export interface RtlFonts {
  /** font name registered for Arabic text */
  arabic: string;
  /** font name for English / numbers */
  latin: string;
}

interface Measure {
  width: (text: string, dir: Dir) => number;
  space: number;
}

function measurer(doc: jsPDF, fonts: RtlFonts, bold: boolean, size: number): Measure {
  const style = bold ? 'bold' : 'normal';
  const ar = (s: string) => {
    doc.setFont(fonts.arabic, style);
    doc.setFontSize(size);
    const shaped = (doc as unknown as { processArabic?: (t: string) => string }).processArabic?.(s) ?? s;
    return doc.getTextWidth(shaped);
  };
  const lat = (s: string) => {
    doc.setFont(fonts.latin, style);
    doc.setFontSize(size);
    return doc.getTextWidth(s);
  };
  return { width: (t, d) => (d === 'ar' || (d === 'pun' && ARPUN.test(t)) ? ar(t) : lat(t)), space: ar(' ') || lat(' ') };
}

interface Run {
  text: string;
  dir: Dir;
  lead: boolean; // a space goes before it
}

/** Greedy wrap in logical order; returns lines of runs (logical order). */
export function wrapRuns(tokens: Token[], maxWidth: number, m: Measure): Run[][] {
  const lines: Run[][] = [];
  let cur: Token[] = [];
  let curW = 0;
  const flush = () => {
    if (!cur.length) return;
    const runs: Run[] = [];
    for (const t of cur) {
      const last = runs[runs.length - 1];
      if (last && last.dir === t.dir && (t.dir === 'ar' || t.dir === 'ltr') && !t.glue) last.text += ` ${t.text}`;
      else if (last && last.dir === t.dir && (t.dir === 'ar' || t.dir === 'ltr') && t.glue) last.text += t.text;
      else runs.push({ text: t.text, dir: t.dir, lead: runs.length > 0 && !t.glue });
    }
    lines.push(runs);
    cur = [];
    curW = 0;
  };
  for (const t of tokens) {
    const w = m.width(t.text, t.dir) + (cur.length && !t.glue ? m.space : 0);
    if (cur.length && curW + w > maxWidth) flush();
    curW += cur.length ? w : m.width(t.text, t.dir);
    cur.push(t);
  }
  flush();
  return lines;
}

export interface RtlOptions {
  /** right edge (x) of the paragraph */
  right: number;
  y: number;
  width: number;
  size?: number;
  bold?: boolean;
  lineHeight?: number;
  fonts?: RtlFonts;
}

export const DEFAULT_FONTS: RtlFonts = { arabic: 'Naskh', latin: 'helvetica' };

/** Draws one right-aligned Arabic paragraph (wrapping as needed). Returns the y for the next paragraph. */
export function drawRtl(doc: jsPDF, text: string, o: RtlOptions): number {
  const fonts = o.fonts ?? DEFAULT_FONTS;
  const size = o.size ?? 12;
  const bold = !!o.bold;
  const lh = o.lineHeight ?? size * 1.7;
  const style = bold ? 'bold' : 'normal';
  const m = measurer(doc, fonts, bold, size);
  let y = o.y;
  for (const para of text.split('\n')) {
    if (!para.trim()) {
      y += lh;
      continue;
    }
    for (const runs of wrapRuns(tokenize(para), o.width, m)) {
      let x = o.right;
      for (const r of runs) {
        if (r.lead) x -= m.space;
        const w = m.width(r.text, r.dir);
        x -= w;
        doc.setFont(r.dir === 'ar' || (r.dir === 'pun' && ARPUN.test(r.text)) ? fonts.arabic : fonts.latin, style);
        doc.setFontSize(size);
        doc.text(r.dir === 'pun' && r.text.length > 1 ? [...r.text].reverse().join('') : r.text, x, y);
      }
      y += lh;
    }
  }
  return y;
}

/** Width of a single line of RTL text (for centring or placing things next to it). */
export function rtlWidth(doc: jsPDF, text: string, size: number, bold: boolean, fonts: RtlFonts = DEFAULT_FONTS): number {
  const m = measurer(doc, fonts, bold, size);
  const runs = wrapRuns(tokenize(text), Number.POSITIVE_INFINITY, m)[0] ?? [];
  return runs.reduce((s, r) => s + (r.lead ? m.space : 0) + m.width(r.text, r.dir), 0);
}

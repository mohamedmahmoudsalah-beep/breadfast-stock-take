/** Excel hands us numbers (6.22e12), padded strings, "123.0"… normalise to a plain digit string. */
export function normalizeBarcode(v: unknown): string | null {
  if (v === null || v === undefined) return null;
  let s: string;
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return null;
    s = Number.isInteger(v) ? v.toFixed(0) : String(v);
  } else {
    s = String(v);
  }
  s = s.trim().replace(/\s+/g, '');
  if (/^\d+\.0+$/.test(s)) s = s.replace(/\.0+$/, '');
  if (/^\d(\.\d+)?e\+?\d+$/i.test(s)) {
    const n = Number(s);
    if (Number.isFinite(n)) s = n.toFixed(0);
  }
  return s === '' ? null : s;
}

/** A cell may hold several barcodes separated by , ; or new lines. */
export function splitBarcodes(v: unknown): string[] {
  if (v === null || v === undefined) return [];
  if (typeof v === 'number') {
    const n = normalizeBarcode(v);
    return n ? [n] : [];
  }
  const seen = new Set<string>();
  for (const part of String(v).split(/[,;\n\r|]+/)) {
    const n = normalizeBarcode(part);
    if (n) seen.add(n);
  }
  return [...seen];
}

export function normalizeProductId(v: unknown): string | null {
  const n = normalizeBarcode(v);
  return n;
}

/** Cameras report UPC-A as EAN-13 (leading 0) and vice versa; try the common spellings of the same code. */
export function barcodeVariants(code: string): string[] {
  const c = code.trim();
  if (!c) return [];
  const out = new Set<string>([c]);
  if (/^\d+$/.test(c)) {
    const bare = c.replace(/^0+/, '');
    if (bare) out.add(bare);
    for (const len of [8, 12, 13, 14]) if (bare && bare.length <= len) out.add(bare.padStart(len, '0'));
  }
  return [...out];
}

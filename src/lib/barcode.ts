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

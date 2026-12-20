/** Column widths (pt) that fit the page: wide text columns wrap, narrow ones keep their content, nothing overlaps. */
export function fitColumnWidths(header: string[], body: string[][], total: number, fontSize = 6.5, sample = 300): number[] {
  const cw = fontSize * 0.55; // average glyph width
  const pad = 7;
  const want: number[] = [];
  const min: number[] = [];
  header.forEach((h, i) => {
    let longestCell = h.length;
    let longestWord = Math.max(...h.split(/\s+/).map((w) => w.length), 1);
    for (const r of body.slice(0, sample)) {
      const s = r[i] ?? '';
      longestCell = Math.max(longestCell, Math.min(s.length, 38));
      longestWord = Math.max(longestWord, ...s.split(/\s+/).map((w) => w.length));
    }
    want.push(longestCell * cw + pad);
    min.push(Math.min(longestWord, 24) * cw + pad);
  });
  const sumWant = want.reduce((a, b) => a + b, 0);
  const sumMin = min.reduce((a, b) => a + b, 0);
  if (sumWant <= total) return want.map((w) => (w / sumWant) * total); // room to spare: spread proportionally
  if (sumMin >= total) return min.map((w) => (w / sumMin) * total); // very tight: everything at its minimum, scaled
  const extra = total - sumMin; // shrink the flexible part of every column by the same ratio
  const flex = want.map((w, i) => w - min[i]);
  const sumFlex = flex.reduce((a, b) => a + b, 0);
  return min.map((m, i) => m + (flex[i] / sumFlex) * extra);
}

export const isNumericColumn = (body: string[][], i: number) => {
  const vals = body.slice(0, 200).map((r) => r[i]).filter((s) => s !== undefined && s !== '');
  return vals.length > 0 && vals.every((s) => /^-?[\d.,]+%?$/.test(s));
};

/** Nothing in the stores is counted in quantities this large, so a bigger number is a mistake
 *  (usually a barcode that went into the quantity box). */
export const MAX_QTY = 50_000;

export function qtyTooBig(q: number): boolean {
  return Math.abs(q) > MAX_QTY;
}

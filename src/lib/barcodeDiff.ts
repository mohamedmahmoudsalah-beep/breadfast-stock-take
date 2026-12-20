/** Shows what differs between the scanned barcode and a catalog barcode: the common beginning and end stay plain,
 *  the part in the middle (the wrong / extra / missing digit) is marked. */
export interface DiffParts {
  head: string;
  /** the differing part of the CATALOG barcode */
  mid: string;
  tail: string;
}

export function diffBarcode(scanned: string, candidate: string): DiffParts {
  let a = 0;
  while (a < scanned.length && a < candidate.length && scanned[a] === candidate[a]) a++;
  let b = 0;
  while (b < scanned.length - a && b < candidate.length - a && scanned[scanned.length - 1 - b] === candidate[candidate.length - 1 - b]) b++;
  return { head: candidate.slice(0, a), mid: candidate.slice(a, candidate.length - b), tail: candidate.slice(candidate.length - b) };
}

export type SimilarKind = 'missing' | 'extra' | 'different' | 'swapped';

export interface SimilarHit {
  product_id: string;
  name: string;
  internal_category: string | null;
  barcode: string;
  kind: SimilarKind;
  system_qty: number | null;
  counted: boolean;
}

export interface FieldSpec {
  key: string;
  label: string;
  required: boolean;
  synonyms: string[];
}

const norm = (s: unknown) => String(s ?? '').toLowerCase().replace(/[^a-z0-9\u0600-\u06FF]/g, '');

export const PRODUCT_FIELDS: FieldSpec[] = [
  { key: 'product_id', label: 'Product ID', required: true, synonyms: ['productid', 'internalreference', 'id', 'sku', 'كودالصنف'] },
  { key: 'barcode', label: 'Barcode', required: false, synonyms: ['productbarcode', 'barcode', 'باركود'] },
  { key: 'name', label: 'Product Name', required: true, synonyms: ['productnameen', 'name', 'productname', 'اسمالصنف'] },
  { key: 'internal_category', label: 'Internal Category', required: false, synonyms: ['internalcategoryname', 'internalcat', 'internalcategory', 'financialcategory', 'category'] },
  { key: 'price', label: 'Price', required: false, synonyms: ['nowregularprice', 'salesprice', 'price'] },
  { key: 'cost', label: 'Cost', required: false, synonyms: ['cost', 'standardprice', 'التكلفة'] },
  { key: 'image_url', label: 'Image URL', required: false, synonyms: ['imageurl', 'imagelink', 'image', 'photo', 'picture', 'صورة', 'لينكالصورة'] },
];

export const SNAPSHOT_FIELDS: FieldSpec[] = [
  { key: 'product_id', label: 'Product ID', required: true, synonyms: ['productid', 'internalreference', 'id'] },
  { key: 'system_qty', label: 'FP Stock (System Qty)', required: true, synonyms: ['fpstock', 'systemqty', 'sys', 'stock', 'quantity', 'qty'] },
  { key: 'barcode', label: 'Barcode', required: false, synonyms: ['barcode', 'productbarcode'] },
  { key: 'cost', label: 'Cost', required: false, synonyms: ['cost'] },
  { key: 'internal_category', label: 'Internal Category (الكاتيجوري)', required: false, synonyms: ['internalcategoryname', 'internalcategory', 'productcategory', 'category', 'cat'] },
];

export type Mapping = Record<string, string | null>;

export function autoMap(headers: string[], fields: FieldSpec[]): Mapping {
  const used = new Set<string>();
  const out: Mapping = {};
  for (const f of fields) {
    // exact synonym match first (in synonym priority order), then loose "contains"
    let hit: string | undefined;
    for (const syn of f.synonyms) {
      hit = headers.find((h) => !used.has(h) && norm(h) === syn);
      if (hit) break;
    }
    out[f.key] = hit ?? null;
    if (hit) used.add(hit);
  }
  return out;
}

/** Many exports have a Tableau header row above the Odoo one; pick the row that matches the most fields. */
export function detectHeaderRow(matrix: unknown[][], fields: FieldSpec[], scan = 6): number {
  let best = 0;
  let bestScore = -1;
  for (let i = 0; i < Math.min(scan, matrix.length); i++) {
    const headers = (matrix[i] ?? []).map((c) => String(c ?? ''));
    const m = autoMap(headers, fields);
    const score = Object.values(m).filter(Boolean).length;
    if (score > bestScore) {
      best = i;
      bestScore = score;
    }
  }
  return best;
}

export function missingRequired(mapping: Mapping, fields: FieldSpec[]): string[] {
  return fields.filter((f) => f.required && !mapping[f.key]).map((f) => f.label);
}

export interface ParsedTable {
  headers: string[];
  rows: Record<string, unknown>[];
}

export function tableFromMatrix(matrix: unknown[][], headerRow: number): ParsedTable {
  const headers = (matrix[headerRow] ?? []).map((c, i) => {
    const s = String(c ?? '').trim();
    return s || `Column ${i + 1}`;
  });
  const rows: Record<string, unknown>[] = [];
  for (let r = headerRow + 1; r < matrix.length; r++) {
    const line = matrix[r] ?? [];
    if (line.every((c) => c === null || c === undefined || c === '')) continue;
    const obj: Record<string, unknown> = {};
    headers.forEach((h, i) => (obj[h] = line[i]));
    rows.push(obj);
  }
  return { headers, rows };
}

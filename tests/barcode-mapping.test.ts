import { describe, expect, it } from 'vitest';
import { normalizeBarcode, splitBarcodes } from '@/lib/barcode';
import { PRODUCT_FIELDS, SNAPSHOT_FIELDS, autoMap, detectHeaderRow, missingRequired, tableFromMatrix } from '@/lib/mapping';

describe('barcode normalisation', () => {
  it('numbers from Excel become plain digits', () => expect(normalizeBarcode(6221234567890)).toBe('6221234567890'));
  it('scientific notation text', () => expect(normalizeBarcode('6.22123E+12')).toBe('6221230000000'));
  it('trailing .0 and spaces', () => {
    expect(normalizeBarcode('6221234567890.0')).toBe('6221234567890');
    expect(normalizeBarcode(' 622 123 ')).toBe('622123');
  });
  it('empty values', () => {
    expect(normalizeBarcode('')).toBeNull();
    expect(normalizeBarcode(null)).toBeNull();
    expect(normalizeBarcode(undefined)).toBeNull();
  });
  it('keeps leading zeros of text barcodes', () => expect(normalizeBarcode('00123')).toBe('00123'));
  it('splits many barcodes in one cell and de-duplicates', () => {
    expect(splitBarcodes('111, 222;333\n111')).toEqual(['111', '222', '333']);
    expect(splitBarcodes(555)).toEqual(['555']);
  });
});

describe('column mapping', () => {
  it('maps the Tableau/Odoo products list headers', () => {
    const m = autoMap(['Product Barcode', 'Product Id', 'Product Name En', 'Now Regular Price', 'Internal Category Name'], PRODUCT_FIELDS);
    expect(m).toMatchObject({ product_id: 'Product Id', barcode: 'Product Barcode', name: 'Product Name En', price: 'Now Regular Price', internal_category: 'Internal Category Name' });
    expect(missingRequired(m, PRODUCT_FIELDS)).toEqual([]);
  });
  it('maps the Odoo header row', () => {
    const m = autoMap(['Barcode', 'Internal Reference', 'Name', 'Sales Price', 'Financial Category'], PRODUCT_FIELDS);
    expect(m.product_id).toBe('Internal Reference');
    expect(m.name).toBe('Name');
    expect(m.internal_category).toBe('Financial Category');
  });
  it('maps the FP Stock Snapshot headers', () => {
    const m = autoMap(['Product ID', 'Product Name En', 'Internal Category', 'FP Stock', 'Cost', 'Total System', 'Barcode'], SNAPSHOT_FIELDS);
    expect(m).toMatchObject({ product_id: 'Product ID', system_qty: 'FP Stock', cost: 'Cost', barcode: 'Barcode' });
  });
  it('reports missing required columns', () => {
    expect(missingRequired(autoMap(['foo', 'bar'], SNAPSHOT_FIELDS), SNAPSHOT_FIELDS)).toEqual(['Product ID', 'FP Stock (System Qty)']);
  });
  it('detects the header row under a Tableau header', () => {
    const matrix = [
      ['Some title', null, null],
      ['Product Barcode', 'Product Id', 'Product Name En'],
      ['622', 'P1', 'Milk'],
    ];
    const h = detectHeaderRow(matrix, PRODUCT_FIELDS);
    expect(h).toBe(1);
    const t = tableFromMatrix(matrix, h);
    expect(t.rows).toEqual([{ 'Product Barcode': '622', 'Product Id': 'P1', 'Product Name En': 'Milk' }]);
  });
  it('skips fully blank rows', () => {
    const t = tableFromMatrix([['a', 'b'], [1, 2], [null, null], [3, 4]], 0);
    expect(t.rows).toHaveLength(2);
  });
});

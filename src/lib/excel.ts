import * as XLSX from 'xlsx';
import type { Sheet } from './export';
import { detectHeaderRow, tableFromMatrix, type FieldSpec, type ParsedTable } from './mapping';

export interface Workbook {
  sheetNames: string[];
  read: (sheet: string, fields: FieldSpec[]) => ParsedTable & { headerRow: number };
}

export async function openWorkbook(file: File): Promise<Workbook> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array', cellDates: false });
  return {
    sheetNames: wb.SheetNames,
    read(sheet, fields) {
      const ws = wb.Sheets[sheet];
      const matrix = XLSX.utils.sheet_to_json<unknown[]>(ws, { header: 1, raw: true, defval: null, blankrows: false });
      const headerRow = detectHeaderRow(matrix, fields);
      return { ...tableFromMatrix(matrix, headerRow), headerRow };
    },
  };
}

/** Download as .xlsx with the company look (purple header, borders, number formats). Plain {name, rows} works too. */
export async function downloadWorkbook(sheets: Sheet[], filename: string) {
  const { downloadStyledWorkbook } = await import('./excelStyled');
  await downloadStyledWorkbook(sheets, filename);
}

import * as XLSX from 'xlsx';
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

export function downloadWorkbook(sheets: { name: string; rows: (string | number | null)[][] }[], filename: string) {
  const wb = XLSX.utils.book_new();
  for (const s of sheets) {
    const ws = XLSX.utils.aoa_to_sheet(s.rows);
    XLSX.utils.book_append_sheet(wb, ws, s.name.slice(0, 31));
  }
  XLSX.writeFile(wb, filename);
}

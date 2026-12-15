import type { Sheet } from './export';

/** One sheet -> landscape A4 PDF (jsPDF + autotable, loaded on demand). Preamble rows (FP name / date / totals) go above the table. */
export async function downloadSheetPdf(sheet: Sheet, title: string, filename: string) {
  const [{ jsPDF }, autoTable] = await Promise.all([import('jspdf'), import('jspdf-autotable').then((x) => x.default)]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const head = sheet.header ?? 0;
  doc.setFontSize(13);
  doc.text(title, 28, 28);
  doc.setFontSize(8);
  let y = 42;
  for (const r of sheet.rows.slice(0, head)) {
    const line = r.filter((c) => c !== null && c !== '').join('   ');
    if (line) {
      doc.text(line, 28, y);
      y += 11;
    }
  }
  const header = sheet.rows[head].map((c) => String(c ?? ''));
  const body = sheet.rows.slice(head + 1).map((r) => header.map((_, i) => (r[i] === null || r[i] === undefined ? '' : String(r[i]))));
  autoTable(doc, {
    head: [header],
    body,
    startY: y + 4,
    styles: { fontSize: 6.5, cellPadding: 2, overflow: 'ellipsize' },
    headStyles: { fillColor: [31, 41, 55] },
    margin: { left: 20, right: 20 },
    didDrawPage: () => {
      const n = doc.getNumberOfPages();
      doc.setFontSize(7);
      doc.text(`${n}`, doc.internal.pageSize.getWidth() - 30, doc.internal.pageSize.getHeight() - 12);
    },
  });
  doc.save(filename);
}

import type { Sheet } from './export';
import { fitColumnWidths, isNumericColumn } from './pdfLayout';
import { saveBlob } from './download';

async function loadLogo(): Promise<string | null> {
  try {
    const res = await fetch('/logo.png');
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

/**
 * One sheet -> landscape A4 PDF (jsPDF + autotable, loaded on demand).
 * Column widths are fitted to the page (text wraps, nothing overlaps), the logo is on every page and
 * a faint logo watermark sits in the middle of each page.
 */
export async function downloadSheetPdf(sheet: Sheet, title: string, filename: string) {
  const doc = await buildSheetPdf(sheet, title, await loadLogo());
  saveBlob(doc.output('blob'), filename);
}

export async function buildSheetPdf(sheet: Sheet, title: string, logo: string | null) {
  const [{ jsPDF }, autoTable] = await Promise.all([import('jspdf'), import('jspdf-autotable').then((x) => x.default)]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 24;
  const head = sheet.header ?? 0;

  const header = sheet.rows[head].map((c) => String(c ?? ''));
  const body = sheet.rows.slice(head + 1).map((r) => header.map((_, i) => (r[i] === null || r[i] === undefined ? '' : String(r[i]))));
  const fontSize = 6.5;
  const widths = fitColumnWidths(header, body, pageW - margin * 2, fontSize);
  const columnStyles: Record<number, { cellWidth: number; halign: 'left' | 'right' }> = {};
  header.forEach((_, i) => {
    columnStyles[i] = { cellWidth: widths[i], halign: isNumericColumn(body, i) ? 'right' : 'left' };
  });

  const topBlock = () => {
    if (logo) doc.addImage(logo, 'PNG', margin, 14, 26, 26);
    doc.setFontSize(13);
    doc.setTextColor(20);
    doc.text(title, margin + (logo ? 34 : 0), 32);
  };
  const decorate = () => {
    // faint centered watermark
    if (logo) {
      const size = Math.min(pageH * 0.62, 340);
      const gs = new (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState({ opacity: 0.07 });
      doc.setGState(gs as never);
      doc.addImage(logo, 'PNG', (pageW - size) / 2, (pageH - size) / 2, size, size);
      doc.setGState(new (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState({ opacity: 1 }) as never);
      doc.addImage(logo, 'PNG', pageW - margin - 22, 16, 20, 20); // small logo on the top corner of every page
    }
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(`${doc.getNumberOfPages()}`, pageW - margin, pageH - 12, { align: 'right' });
  };

  topBlock();
  doc.setFontSize(8);
  doc.setTextColor(60);
  let y = 50;
  for (const r of sheet.rows.slice(0, head)) {
    // totals sit under their column: name them ("System Qty: 1200") instead of printing bare numbers
    const line = r.map((c, i) => (typeof c === 'number' && header[i] ? `${header[i]}: ${c}` : c)).filter((c) => c !== null && c !== '').join('   ');
    if (line) {
      doc.text(line, margin, y);
      y += 11;
    }
  }

  autoTable(doc, {
    head: [header],
    body,
    startY: y + 4,
    tableWidth: pageW - margin * 2,
    margin: { left: margin, right: margin, top: 56, bottom: 24 },
    columnStyles,
    styles: { fontSize, cellPadding: 2.5, overflow: 'linebreak', valign: 'middle', lineColor: [225, 228, 232], lineWidth: 0.3 },
    headStyles: { fillColor: [31, 41, 55], textColor: 255, halign: 'center', overflow: 'linebreak' },
    alternateRowStyles: { fillColor: [247, 248, 250] },
    rowPageBreak: 'avoid',
    didDrawPage: (d) => {
      if (d.pageNumber > 1) topBlock();
      decorate();
    },
  });
  return doc;
}

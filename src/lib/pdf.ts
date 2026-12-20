import { formatCell, type Sheet } from './export';
import { BRAND_RGB } from './brand';
import { fitColumnWidths, isNumericColumn } from './pdfLayout';
import { saveBlob } from './download';

export async function loadImage(url: string): Promise<string | null> {
  try {
    const res = await fetch(url);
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
  const [logo, mark] = await Promise.all([loadImage('/logo.png'), loadImage('/watermark.png')]);
  const doc = await buildSheetPdf(sheet, title, logo, mark);
  saveBlob(doc.output('blob'), filename);
}

/** logo: the small mark in the corner of every page; watermark: a transparent logo faintly behind the table. */
export async function buildSheetPdf(sheet: Sheet, title: string, logo: string | null, watermark: string | null = null) {
  const [{ jsPDF }, autoTable] = await Promise.all([import('jspdf'), import('jspdf-autotable').then((x) => x.default)]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4' });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const margin = 24;
  const head = sheet.header ?? 0;

  const heads = [head, ...(sheet.headers ?? [])].sort((a, b) => a - b);
  const totals = new Set(sheet.totals ?? []);
  const header = sheet.rows[head].map((c) => String(c ?? ''));
  // every stacked table: its header row and its (formatted) body rows, remembering each row's index in the sheet
  const tables = heads.map((h, k) => {
    const end = k + 1 < heads.length ? heads[k + 1] : sheet.rows.length;
    const idx: number[] = [];
    const body: string[][] = [];
    for (let r = h + 1; r < end; r++) {
      if (sheet.rows[r].length === 0) continue;
      idx.push(r);
      body.push(header.map((_, i) => formatCell(sheet.rows[r][i], sheet.formats?.[i])));
    }
    return { head: sheet.rows[h].map((c) => String(c ?? '')), body, idx };
  });
  const allBody = tables.flatMap((t) => t.body);
  const fontSize = 6.5;
  const widths = fitColumnWidths(header, allBody, pageW - margin * 2, fontSize);
  const columnStyles: Record<number, { cellWidth: number; halign: 'left' | 'right' }> = {};
  header.forEach((_, i) => {
    columnStyles[i] = { cellWidth: widths[i], halign: isNumericColumn(allBody, i) ? 'right' : 'left' };
  });

  const drawn = new Set<number>(); // pages that already got their logo / watermark / number (several tables can share a page)
  const topBlock = () => {
    if (logo) doc.addImage(logo, 'PNG', margin, 14, 26, 26);
    doc.setFontSize(13);
    doc.setTextColor(20);
    doc.text(title, margin + (logo ? 34 : 0), 32);
  };
  const decorate = () => {
    const page = doc.getNumberOfPages();
    if (drawn.has(page)) return;
    drawn.add(page);
    if (watermark) {
      // faint, transparent logo in the middle of the page
      const size = Math.min(pageH * 0.62, 340);
      const G = (doc as unknown as { GState: new (o: { opacity: number }) => unknown }).GState;
      doc.setGState(new G({ opacity: 0.08 }) as never);
      doc.addImage(watermark, 'PNG', (pageW - size) / 2, (pageH - size) / 2, size, size);
      doc.setGState(new G({ opacity: 1 }) as never);
    }
    if (logo) doc.addImage(logo, 'PNG', pageW - margin - 22, 16, 20, 20); // small logo on the top corner of every page
    doc.setFontSize(7);
    doc.setTextColor(120);
    doc.text(`${page}`, pageW - margin, pageH - 12, { align: 'right' });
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

  y += 4;
  for (const t of tables) {
    autoTable(doc, {
      head: [t.head],
      body: t.body,
      startY: y,
      tableWidth: pageW - margin * 2,
      margin: { left: margin, right: margin, top: 56, bottom: 24 },
      columnStyles,
      styles: { fontSize, cellPadding: 2.5, overflow: 'linebreak', valign: 'middle', lineColor: [140, 140, 140], lineWidth: 0.4, textColor: 30 },
      headStyles: { fillColor: BRAND_RGB, textColor: 255, halign: 'center', overflow: 'linebreak', fontStyle: 'bold' },
      alternateRowStyles: { fillColor: [250, 245, 249] },
      rowPageBreak: 'avoid',
      didParseCell: (d) => {
        if (d.section === 'body' && totals.has(t.idx[d.row.index])) {
          d.cell.styles.fillColor = BRAND_RGB;
          d.cell.styles.textColor = 255;
          d.cell.styles.fontStyle = 'bold';
        }
      },
      didDrawPage: (d) => {
        if (d.pageNumber > 1 && !drawn.has(doc.getNumberOfPages())) topBlock();
        decorate();
      },
    });
    y = ((doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y) + 12;
  }
  return doc;
}

import { describe, expect, it } from 'vitest';
import { buildSheetPdf } from '@/lib/pdf';
import { matchPerson, normalizePin, pinHash, validPin } from '@/lib/people';

describe('PDF', () => {
  it('builds a real PDF file', async () => {
    const doc = await buildSheetPdf({ name: 'T', rows: [['Product', 'Qty'], ['Milk', 3], ['Bread', 5]] }, 'Test', null);
    const blob = doc.output('blob');
    expect(blob.size).toBeGreaterThan(1000);
    const head = new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 5));
    expect(head).toBe('%PDF-');
  });
});

describe('people + PIN', () => {
  const user = '00000000-0000-0000-0000-00000000001d';
  it('uses the same hash as the database (person_pin_hash)', async () => {
    // value produced by Postgres: encode(sha256(convert_to('<user>:1234','utf8')),'hex')
    expect(await pinHash(user, '1234')).toBe('ea578eaed2a5e0f8f11c8e133fab83b05e7182c67444579027d8b567fe784317');
  });
  it('finds the person by PIN, offline-safe', async () => {
    const people = [
      { id: 'a', name: 'Ali', pin_hash: await pinHash(user, '1234') },
      { id: 'b', name: 'Sara', pin_hash: await pinHash(user, '5678') },
    ];
    expect(await matchPerson(people, user, '5678')).toEqual({ id: 'b', name: 'Sara' });
    expect(await matchPerson(people, user, '0000')).toBeNull();
    expect(await matchPerson(people, user, '12')).toBeNull();
    expect(await matchPerson(people, 'other-login', '1234')).toBeNull();
  });
  it('accepts Arabic-Indic digits and rejects bad PINs', async () => {
    expect(normalizePin('١٢٣٤')).toBe('1234');
    expect(normalizePin('12 34')).toBe('1234');
    expect(validPin('1234')).toBe(true);
    expect(validPin('123')).toBe(false);
    expect(validPin('123456789')).toBe(false);
    expect(validPin('12a4')).toBe(false);
  });
});

import { groupUnknown } from '@/components/session/UnknownTab';
describe('unknown barcodes review list', () => {
  it('groups rows per barcode: total, who, stands, rounds', () => {
    const g = groupUnknown([
      { barcode: '777', qty: 2, counter_name: 'Ali', stand_number: '1', round_no: 1, created_at: '2026-12-17T10:00:00Z' },
      { barcode: '777', qty: 3, counter_name: 'Sara', stand_number: '2', round_no: 2, created_at: '2026-12-17T11:00:00Z' },
      { barcode: '555', qty: 4, counter_name: 'Ali', stand_number: null, round_no: 2, created_at: '2026-12-17T12:00:00Z' },
    ]);
    expect(g.map((x) => x.barcode)).toEqual(['555', '777']); // newest first
    const b = g.find((x) => x.barcode === '777')!;
    expect(b.total).toBe(5);
    expect(b.scans).toBe(2);
    expect(b.who).toEqual(['Ali', 'Sara']);
    expect(b.stands).toEqual(['1', '2']);
    expect(b.rounds).toEqual([1, 2]);
  });
});

import { rowAmount, rowQty, sortRows } from '@/components/session/CheckPicker';
import type { ResultRow } from '@/lib/calc';
const mk = (id: string, status: ResultRow['status'], sys: number, cnt: number, cost: number): ResultRow => ({
  product_id: id, name: id, internal_category: 'C', barcode: null, system_qty: sys, counted_qty: cnt, variance: cnt - sys, cost, status, last_round: 1,
});
describe('Checks picker ordering', () => {
  it('values: variance for gains/losses, system qty for not counted, counted qty for missing in system', () => {
    expect(rowQty(mk('a', 'increase', 5, 8, 2))).toBe(3);
    expect(rowAmount(mk('a', 'increase', 5, 8, 2))).toBe(6);
    expect(rowAmount(mk('b', 'not_counted', 4, 0, 10))).toBe(40);
    expect(rowAmount(mk('c', 'missing_sys', 0, 3, 5))).toBe(15);
  });
  it('largest value first, then quantity; shortages sort by their size', () => {
    const rows = [mk('small', 'decrease', 10, 9, 1), mk('big', 'decrease', 10, 4, 5), mk('mid', 'decrease', 10, 7, 4)];
    expect(sortRows(rows, 'value').map((r) => r.product_id)).toEqual(['big', 'mid', 'small']);
    const q = [mk('x', 'increase', 0, 2, 100), mk('y', 'increase', 0, 9, 1)];
    expect(sortRows(q, 'value')[0].product_id).toBe('x');
    expect(sortRows(q, 'qty')[0].product_id).toBe('y');
  });
});

import fs from 'fs';
import { categoryGrid, countedCategories, dayWord, minutesText, weekdayAr, buildMinutesPdf } from '@/lib/minutes';
import { tokenize } from '@/lib/arabicPdf';
import { formatCell, sumSheet } from '@/lib/export';
import { buildStyledWorkbook } from '@/lib/excelStyled';

const rr = (id: string, cat: string | null, status: ResultRow['status'], sys: number, cnt: number, cost = 10): ResultRow => ({
  product_id: id, name: id, internal_category: cat, barcode: null, system_qty: sys, counted_qty: cnt, variance: cnt - sys, cost, status, last_round: 1,
});

describe('inventory minutes (محضر الجرد)', () => {
  const results = [rr('a', 'Food', 'increase', 10, 13), rr('b', 'Milk', 'decrease', 5, 4), rr('c', 'Water', 'not_counted', 3, 0), rr('d', 'sourdough', 'matched', 2, 2), rr('e', null, 'matched', 1, 1)];
  it('names the day of the week and the ordinal day', () => {
    expect(weekdayAr('2026-12-12')).toBe('السبت');
    expect(weekdayAr('2026-12-17')).toBe('الخميس');
    expect(dayWord(1)).toBe('First Day');
    expect(dayWord(2)).toBe('Second Day');
    expect(dayWord(9)).toBe('Day 9');
  });
  it('lists only counted categories, A→Z ignoring case, in three columns filled column by column', () => {
    expect(countedCategories(results)).toEqual(['Food', 'Milk', 'sourdough']); // Water was not counted, no-category skipped
    const g = categoryGrid(['A', 'B', 'C', 'D', 'E', 'F', 'G']);
    expect(g).toEqual([['A', 'D', 'G'], ['B', 'E', ''], ['C', 'F', '']]);
  });
  it('writes the figures like the template: physical vs system, and a net surplus', () => {
    const t = minutesText({ branchName: 'Alexandria FP #3', sessionDate: '2026-12-17', dayNo: 2, results });
    expect(t.dateLine).toBe('انة فى يوم ( الخميس ) الموافق 17 / 12 / 2026 م');
    expect(t.title).toBe('محضر جرد المخزون بمخزن / Alexandria FP #3 Day 2');
    expect(t.compare[0]).toContain('( 20 )'); // physical qty 13+4+0+2+1
    expect(t.compare[0]).toContain('( 200 )'); // physical amount
    expect(t.compare[1]).toContain('( 21 )'); // system qty
    expect(t.compare[1]).toContain('( 210 )'); // system amount
    expect(t.net).toBe('و تم وجود صافي (عجز) بقيمه 10 جنيه مصري لاغير.');
    expect(t.dayWord).toBe('Second Day');
  });
  it('says surplus (زياده) when physical is more, and a match when equal', () => {
    const more = minutesText({ branchName: 'X', sessionDate: '2026-12-17', dayNo: 1, results: [rr('a', 'F', 'increase', 1, 5)] });
    expect(more.net).toContain('(زياده)');
    const same = minutesText({ branchName: 'X', sessionDate: '2026-12-17', dayNo: 1, results: [rr('a', 'F', 'matched', 2, 2)] });
    expect(same.net).toContain('(تطابق)');
  });
  it('builds a 2-page PDF (portrait report + landscape SUM) with the Arabic font embedded', async () => {
    const assets = {
      logo: null,
      fontRegular: fs.readFileSync('public/fonts/NotoNaskhArabic-Regular.ttf').toString('base64'),
      fontBold: fs.readFileSync('public/fonts/NotoNaskhArabic-Bold.ttf').toString('base64'),
    };
    const doc = await buildMinutesPdf({ branchName: 'Alexandria FP #3', sessionDate: '2026-12-17', dayNo: 2, results }, assets);
    expect(doc.getNumberOfPages()).toBe(2);
    const head = new TextDecoder().decode(new Uint8Array(doc.output('arraybuffer')).slice(0, 5));
    expect(head).toBe('%PDF-');
  });
});

describe('Arabic text layout for PDF', () => {
  it('keeps "( 31,719 )" and a date as one left-to-right run, splits brackets and punctuation off Arabic words', () => {
    const tk = tokenize('بكميات ( 31,719 ) جنيه.');
    expect(tk.map((x) => [x.text, x.dir])).toEqual([['بكميات', 'ar'], ['(', 'ltr'], ['31,719', 'ltr'], [')', 'ltr'], ['جنيه', 'ar'], ['.', 'pun']]);
    const date = tokenize('الموافق 12 / 12 / 2026 م');
    expect(date.map((x) => x.dir)).toEqual(['ar', 'ltr', 'ltr', 'ltr', 'ltr', 'ltr', 'ar']);
    const paren = tokenize('(زياده)');
    expect(paren.map((x) => [x.text, x.dir])).toEqual([[')', 'brk'], ['زياده', 'ar'], ['(', 'brk']]); // mirrored, drawn on their own
  });
});

describe('report formatting', () => {
  it('formats numbers and never shows -0', () => {
    expect(formatCell(1234.5, 'num')).toBe('1,234.50');
    expect(formatCell(1234, 'num')).toBe('1,234');
    expect(formatCell(-0, 'num')).toBe('0');
    expect(formatCell(-0.001, 'int')).toBe('0');
    expect(formatCell(0.9468, 'pct2')).toBe('94.68%');
    expect(formatCell(1.02, 'pct0')).toBe('102%');
    expect(formatCell(null, 'num')).toBe('');
  });
  it('the styled Excel has the company purple header, grid borders and number formats', async () => {
    const sheet = sumSheet({ branchName: 'FP', results: [rr('a', 'Food', 'increase', 10, 13)], counts: [], unknown: [] });
    const { wb } = await buildStyledWorkbook([sheet]);
    const ws = wb.Sheets.SUM as Record<string, { v?: unknown; s?: { fill?: { fgColor?: { rgb?: string } }; font?: { bold?: boolean }; border?: { left?: { style?: string } } }; z?: string }>;
    expect(ws.A1.s?.fill?.fgColor?.rgb).toBe('9D1F80');
    expect(ws.A1.s?.font?.bold).toBe(true);
    expect(ws.A1.s?.border?.left?.style).toBe('thin');
    expect(ws.I2.z).toBe('0%');
    expect(ws.P2.z).toBe('0.00%');
    expect(ws.A3.s?.fill?.fgColor?.rgb).toBe('9D1F80'); // Grand Total row
  });
});

import { diffBarcode } from '@/lib/barcodeDiff';
describe('barcode hints', () => {
  it('marks the digit that is different, missing or extra in the catalog barcode', () => {
    expect(diffBarcode('6001000000012', '6001000000011')).toEqual({ head: '600100000001', mid: '1', tail: '' }); // last digit wrong
    expect(diffBarcode('600100000001', '6001000000011')).toEqual({ head: '600100000001', mid: '1', tail: '' }); // last digit missing in the scan
    expect(diffBarcode('6001000000011', '6001000000011')).toEqual({ head: '6001000000011', mid: '', tail: '' });
    const mid = diffBarcode('6001000000082', '6001000000028');
    expect(mid.head + mid.mid + mid.tail).toBe('6001000000028'); // always rebuilds the catalog barcode
    expect(diffBarcode('60010000000111', '6001000000011').head.length).toBeGreaterThan(8); // extra digit in the scan
  });
});

import { fetchAll } from '@/lib/results';
describe('paged downloads in waves', () => {
  const all = Array.from({ length: 4500 }, (_, i) => ({ n: i }));
  const build = (calls: number[]) => (from: number, to: number) => {
    calls.push(from);
    return Promise.resolve({ data: all.slice(from, to + 1), error: null });
  };
  it('returns every row once, in order', async () => {
    const calls: number[] = [];
    const rows = await fetchAll<{ n: number }>(build(calls));
    expect(rows).toHaveLength(4500);
    expect(rows.every((r, i) => r.n === i)).toBe(true);
  });
  it('asks 4 pages at a time (4500 rows = 5 pages: two waves, not five round trips)', async () => {
    const calls: number[] = [];
    await fetchAll(build(calls));
    expect(calls.slice(0, 4)).toEqual([0, 1000, 2000, 3000]);
    expect(calls.length).toBe(8);
  });
  it('treats "range not satisfiable" past the end as the end', async () => {
    const rows = await fetchAll<{ n: number }>((from, to) =>
      from >= 2000 ? Promise.resolve({ data: null, error: { message: 'Requested range not satisfiable' } }) : Promise.resolve({ data: all.slice(from, to + 1), error: null }),
    );
    expect(rows).toHaveLength(2000);
  });
  it('a real error is thrown', async () => {
    await expect(fetchAll(() => Promise.resolve({ data: null, error: { message: 'boom' } }))).rejects.toThrow('boom');
  });
});

import { MAX_QTY, qtyTooBig } from '@/lib/limits';
describe('quantity guard', () => {
  it('a barcode typed into the quantity box is refused, a real quantity is not', () => {
    expect(MAX_QTY).toBe(50000);
    expect(qtyTooBig(6001234567890)).toBe(true);
    expect(qtyTooBig(50001)).toBe(true);
    expect(qtyTooBig(50000)).toBe(false);
    expect(qtyTooBig(12.5)).toBe(false);
    expect(qtyTooBig(0)).toBe(false);
  });
});

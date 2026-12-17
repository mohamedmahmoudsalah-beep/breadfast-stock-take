import { describe, expect, it } from 'vitest';
import { buildSheetPdf } from '@/lib/pdf';
import { matchPerson, normalizePin, pinHash, validPin } from '@/lib/people';

describe('PDF', () => {
  it('builds a real PDF file', async () => {
    const doc = await buildSheetPdf({ headers: ['Product', 'Qty'], rows: [['Milk', 3], ['Bread', 5]] } as never, 'Test', null);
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

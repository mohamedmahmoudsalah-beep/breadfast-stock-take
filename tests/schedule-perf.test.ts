import { describe, expect, it } from 'vitest';
import { parseDate, parseDay, parseSchedule, SCHEDULE_FIELDS } from '@/lib/schedule';
import { autoMap } from '@/lib/mapping';
import { durationLabel, hhmm, perfOf } from '@/lib/perf';

const branches = [{ id: 'b1', name: 'Alexandria FP #1' }, { id: 'b2', name: 'Cairo FP #2' }];

describe('schedule dates', () => {
  it('parses the common spellings, day first', () => {
    expect(parseDate('2026-12-14')).toBe('2026-12-14');
    expect(parseDate('14/12/2026')).toBe('2026-12-14');
    expect(parseDate('5-1-26')).toBe('2026-01-05');
    expect(parseDate(46370)).toBe('2026-12-14'); // Excel serial
    expect(parseDate(new Date(Date.UTC(2026, 11, 14)))).toBe('2026-12-14');
  });
  it('rejects nonsense', () => {
    expect(parseDate('31/02/2026')).toBeNull();
    expect(parseDate('soon')).toBeNull();
    expect(parseDate(null)).toBeNull();
  });
  it('day number', () => {
    expect(parseDay('Day 2')).toBe(2);
    expect(parseDay(2)).toBe(2);
    expect(parseDay('اليوم 2')).toBe(2);
    expect(parseDay(undefined)).toBe(1);
    expect(parseDay('Day 0')).toBe(1);
  });
});

describe('schedule import', () => {
  const headers = ['Branch', 'Date', 'Day'];
  const mapping = autoMap(headers, SCHEDULE_FIELDS);
  it('maps headers in English and Arabic', () => {
    expect(mapping).toMatchObject({ branch: 'Branch', date: 'Date', day: 'Day' });
    expect(autoMap(['الفرع', 'التاريخ', 'اليوم'], SCHEDULE_FIELDS)).toMatchObject({ branch: 'الفرع', date: 'التاريخ', day: 'اليوم' });
  });
  it('matches branch names loosely, dedupes and reports bad rows', () => {
    const r = parseSchedule([
      { Branch: 'alexandria  fp #1', Date: '14/12/2026', Day: 'Day 1' },
      { Branch: 'Alexandria FP #1', Date: '2026-12-14', Day: 1 },
      { Branch: 'Cairo FP #2', Date: '15/12/2026', Day: 2 },
      { Branch: 'Nowhere', Date: '15/12/2026', Day: 1 },
      { Branch: 'Cairo FP #2', Date: 'x', Day: 1 },
      { Branch: '', Date: '' },
    ], mapping, branches);
    expect(r.items).toEqual([
      { branch_id: 'b1', count_date: '2026-12-14', day_no: 1 },
      { branch_id: 'b2', count_date: '2026-12-15', day_no: 2 },
    ]);
    expect(r.errors).toHaveLength(2);
  });
});

describe('counter performance', () => {
  const base = { counter_id: 'c', counter_name: 'Ali', items: 500, qty: 5000, ops: 600 };
  it('5 hours, 500 items, 5000 pieces -> UPH 100, QPH 1000', () => {
    const p = perfOf({ ...base, first_at: '2026-12-14T08:00:00Z', last_at: '2026-12-14T13:00:00Z' });
    expect(p.hours).toBe(5);
    expect(p.uph).toBe(100);
    expect(p.qph).toBe(1000);
  });
  it('under a minute of work gives no rate', () => {
    const p = perfOf({ ...base, first_at: '2026-12-14T08:00:00Z', last_at: '2026-12-14T08:00:30Z' });
    expect(p.uph).toBeNull();
    expect(durationLabel(p.hours)).toBe('—');
  });
  it('formats duration and Cairo time', () => {
    expect(durationLabel(5.5)).toBe('5h 30m');
    expect(hhmm('2026-12-14T08:00:00Z')).toBe('10:00'); // Cairo is UTC+2 in winter
  });
});

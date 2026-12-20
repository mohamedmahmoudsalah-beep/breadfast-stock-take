import { describe, expect, it } from 'vitest';
import { BurstDetector, isEnterKey, isTabKey, splitTerminator } from '@/lib/scanner';

describe('PDA scanner endings', () => {
  it('knows Enter however the device reports it', () => {
    expect(isEnterKey({ key: 'Enter' })).toBe(true);
    expect(isEnterKey({ key: 'Unidentified', keyCode: 13 })).toBe(true); // Android WebView with an IME / wedge
    expect(isEnterKey({ key: 'Unidentified', which: 13 })).toBe(true);
    expect(isEnterKey({ code: 'NumpadEnter' })).toBe(true);
    expect(isEnterKey({ key: 'a', keyCode: 65 })).toBe(false);
  });
  it('knows Tab (wedge set to "Tab" as the suffix)', () => {
    expect(isTabKey({ key: 'Tab' })).toBe(true);
    expect(isTabKey({ keyCode: 9 })).toBe(true);
    expect(isTabKey({ key: 'Enter' })).toBe(false);
  });
  it('strips a line break / tab typed into the field and says the scan ended', () => {
    expect(splitTerminator('6001234567890\n')).toEqual({ text: '6001234567890', ended: true });
    expect(splitTerminator('6001234567890\r\n')).toEqual({ text: '6001234567890', ended: true });
    expect(splitTerminator('6001234567890\t')).toEqual({ text: '6001234567890', ended: true });
    expect(splitTerminator('6001234567890')).toEqual({ text: '6001234567890', ended: false });
  });
});

describe('scanner with no ending key (burst detector)', () => {
  const type = (gap: number, chars: number) => {
    const d = new BurstDetector();
    let t = 1000;
    for (let i = 0; i < chars; i++) {
      d.push(t);
      t += gap;
    }
    return d.isScan(chars);
  };
  it('a scanner (characters a few ms apart) is recognised', () => {
    expect(type(5, 13)).toBe(true);
    expect(type(30, 8)).toBe(true);
  });
  it('a person typing is not mistaken for a scan', () => {
    expect(type(180, 13)).toBe(false);
    expect(type(120, 6)).toBe(false);
  });
  it('very short input is never auto-committed', () => {
    expect(type(5, 2)).toBe(false);
  });
  it('reset forgets the burst', () => {
    const d = new BurstDetector();
    [0, 5, 10, 15].forEach((t) => d.push(t));
    expect(d.isScan(4)).toBe(true);
    d.reset();
    expect(d.isScan(4)).toBe(false);
  });
});

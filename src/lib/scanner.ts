/** Hardware scanners ("keyboard wedge" PDAs) end a scan in different ways: Enter, Tab, a line break typed into the
 *  field, or nothing at all. These helpers let one input understand all of them. */

/** the key that ends a scan (or confirms a quantity) on any of the devices we know */
export function isEnterKey(e: { key?: string; code?: string; keyCode?: number; which?: number }): boolean {
  return e.key === 'Enter' || e.code === 'NumpadEnter' || e.code === 'Enter' || e.keyCode === 13 || e.which === 13 || e.keyCode === 10;
}
export function isTabKey(e: { key?: string; keyCode?: number }): boolean {
  return e.key === 'Tab' || e.keyCode === 9;
}

/** Some wedges type the terminator into the field as a character. Returns the text without it, and whether it was there. */
export function splitTerminator(value: string): { text: string; ended: boolean } {
  const ended = /[\r\n\t]/.test(value);
  return { text: value.replace(/[\r\n\t]+/g, '').trim(), ended };
}

/**
 * Burst detector for scanners that send NO terminator: characters arrive a few milliseconds apart, a person types
 * a key every 150 ms or more. After a short pause following such a burst the code is treated as scanned.
 */
export class BurstDetector {
  private last = 0;
  private fast = 0;
  constructor(private gapMs = 60, private minChars = 3) {}

  /** call on every change of the field */
  push(now: number): void {
    this.fast = now - this.last < this.gapMs ? this.fast + 1 : 0;
    this.last = now;
  }
  /** true when the last characters came in as a burst (a scanner) and the value is long enough to be a code */
  isScan(valueLength: number): boolean {
    return this.fast >= this.minChars - 1 && valueLength >= this.minChars;
  }
  reset(): void {
    this.last = 0;
    this.fast = 0;
  }
}

/** How long after the last character a burst counts as finished. */
export const BURST_IDLE_MS = 220;

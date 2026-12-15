import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { en } from '@/lib/en';

function walk(dir: string): string[] {
  return readdirSync(dir).flatMap((f) => {
    const p = join(dir, f);
    return statSync(p).isDirectory() ? walk(p) : /\.tsx?$/.test(p) ? [p] : [];
  });
}

describe('English translations', () => {
  it('every Arabic string passed to t() has an English entry', () => {
    const missing = new Set<string>();
    for (const f of walk('src')) {
      const s = readFileSync(f, 'utf8');
      for (const m of s.matchAll(/\bt\(\s*(['"])((?:(?!\1).)*[\u0600-\u06FF](?:(?!\1).)*)\1/g)) if (!en[m[2]]) missing.add(m[2]);
    }
    expect([...missing]).toEqual([]);
  });
});

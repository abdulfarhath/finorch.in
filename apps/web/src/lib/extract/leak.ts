/** Test / bench helper (R2): which cell values reached a prompt. Values shorter than 3 characters are too common to prove anything. */
export function assertNoValues(texts: string[], values: string[]): string[] {
  const found = new Set<string>();
  for (const v of values) {
    if (v.length < 3) continue;
    if (texts.some((t) => t.includes(v))) found.add(v);
  }
  return [...found];
}

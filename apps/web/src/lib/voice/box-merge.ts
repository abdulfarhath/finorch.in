/**
 * U11 (D-170): put live voice words into the order box. The voice words own one region of the text (from the caret
 * when listening started); each new partial replaces that region. Text the user types before or after it stays,
 * and the region moves with it. An edit inside the region gives those words to the user: the region closes and new
 * voice words start after the edit (`cut`; the caller starts a new audio segment so nothing is written twice).
 */

export type Region = { at: number; len: number };

export function placeVoiceText(text: string, region: Region, voice: string, max = Infinity): { text: string; region: Region } {
  const before = text.slice(0, region.at);
  const after = text.slice(region.at + region.len);
  const v = voice.replace(/\s+/g, " ").trim();
  let ins = "";
  if (v) {
    const lead = before && !/\s$/.test(before) ? " " : "";
    const trail = after && !/^\s/.test(after) ? " " : "";
    ins = lead + v + trail;
    const room = Math.max(0, max - before.length - after.length);
    if (ins.length > room) ins = ins.slice(0, room).trimEnd();
  }
  return { text: before + ins + after, region: { at: region.at, len: ins.length } };
}

/**
 * D-rev17: where the caret goes when the voice words change from `old` to `next` (same start). Before or at their
 * start: unchanged; inside them or at their end: their new end; after them: moved by the change in length.
 */
export function mapCaret(pos: number, old: Region, next: Region): number {
  if (pos <= old.at) return pos;
  if (pos <= old.at + old.len) return next.at + next.len;
  return pos + next.len - old.len;
}

/** Moves the region after the user changed the box from `prev` to `next`. */
export function trackEdit(prev: string, next: string, region: Region): { region: Region; cut: boolean } {
  if (prev === next) return { region, cut: false };
  const min = Math.min(prev.length, next.length);
  let p = 0;
  while (p < min && prev[p] === next[p]) p++;
  let s = 0;
  while (s < min - p && prev[prev.length - 1 - s] === next[next.length - 1 - s]) s++;
  const prevEnd = prev.length - s;
  const nextEnd = next.length - s;
  const delta = next.length - prev.length;
  const end = region.at + region.len;
  if (prevEnd <= region.at) return { region: { at: region.at + delta, len: region.len }, cut: false };
  if (p >= end) return { region, cut: false };
  return { region: { at: prevEnd >= end ? nextEnd : end + delta, len: 0 }, cut: true };
}

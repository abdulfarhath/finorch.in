/**
 * Tiny markdown reader for the text card (3.17). No dependency and no HTML: it returns plain data that the
 * renderer turns into React elements, so every character the model wrote is shown as text (XSS-safe).
 * Supports paragraphs, "#" headings (as a bold line), "- " / "* " bullets, "1. " numbered lists, **bold**,
 * `code` and [links](url), which are shown as plain text with the address in brackets (never clickable).
 */
export type Inline = { t: "text" | "b" | "code"; v: string };
export type Block =
  | { t: "p"; lines: Inline[][] }
  | { t: "h"; line: Inline[] }
  | { t: "ul"; items: Inline[][] }
  | { t: "ol"; start: number; items: Inline[][] };

const UL = /^\s*[-*+]\s+(.*)$/;
const OL = /^\s*(\d{1,9})[.)]\s+(.*)$/;
const H = /^\s*#{1,6}\s+(.*)$/;
const INLINE = /\*\*(.+?)\*\*|`([^`]+)`|\[([^\]]+)\]\(([^)\s]+)\)/g;

/** **bold**, `code` and [text](url) inside one line. */
export function parseInline(line: string): Inline[] {
  const out: Inline[] = [];
  const text = (v: string) => {
    if (!v) return;
    const last = out[out.length - 1];
    if (last?.t === "text") last.v += v;
    else out.push({ t: "text", v });
  };
  let at = 0;
  for (const m of line.matchAll(INLINE)) {
    text(line.slice(at, m.index));
    if (m[1] !== undefined) out.push({ t: "b", v: m[1] });
    else if (m[2] !== undefined) out.push({ t: "code", v: m[2] });
    else text(m[3] === m[4] ? m[4]! : `${m[3]} (${m[4]})`);
    at = m.index + m[0].length;
  }
  text(line.slice(at));
  return out;
}

export function parseMarkdown(md: string): Block[] {
  const blocks: Block[] = [];
  let para: string[] = [];
  const flush = () => {
    if (para.length) blocks.push({ t: "p", lines: para.map(parseInline) });
    para = [];
  };
  for (const raw of md.replace(/\r\n?/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) { flush(); continue; }
    const h = H.exec(line);
    const ul = UL.exec(line);
    const ol = ul ? null : OL.exec(line);
    if (h) {
      flush();
      blocks.push({ t: "h", line: parseInline(h[1]!) });
    } else if (ul) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.t === "ul") last.items.push(parseInline(ul[1]!));
      else blocks.push({ t: "ul", items: [parseInline(ul[1]!)] });
    } else if (ol) {
      flush();
      const last = blocks[blocks.length - 1];
      if (last?.t === "ol") last.items.push(parseInline(ol[2]!));
      else blocks.push({ t: "ol", start: Number(ol[1]), items: [parseInline(ol[2]!)] });
    } else para.push(line);
  }
  flush();
  return blocks;
}

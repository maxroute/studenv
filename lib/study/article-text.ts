// ---------------------------------------------------------------------------
// The readable text of a web page, and which addresses may be fetched
// ---------------------------------------------------------------------------
//
// Pure: no network, database or React.

import { isIP } from "node:net";

/** Shortest text worth studying from; anything less is a menu, a login or a page built by scripts. */
export const MIN_ARTICLE_CHARS = 400;
/** Longest text kept; the study tools sample long sources anyway. */
export const MAX_ARTICLE_CHARS = 60_000;

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", rsquo: "’", lsquo: "‘", rdquo: "”", ldquo: "“" };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : " ";
    }
    return ENTITIES[name.toLowerCase()] ?? whole;
  });
}

/** The part of the page that holds the writing: its <article>, else <main>, else the body. */
function mainPart(html: string): string {
  for (const tag of ["article", "main"]) {
    const found = new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)</${tag}>`, "i").exec(html);
    if (found && found[1].replace(/<[^>]+>/g, "").trim().length >= MIN_ARTICLE_CHARS) return found[1];
  }
  return /<body\b[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
}

/** Plain text from a page's HTML: paragraphs and headings kept as lines, menus, scripts and styles dropped. */
export function extractReadableText(html: string): { title: string | null; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1];
  let part = mainPart(html)
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(script|style|noscript|svg|template|iframe|form|nav|header|footer|aside|button|select)\b[\s\S]*?<\/\1>/gi, " ");
  part = part
    .replace(/<\/(p|div|section|li|tr|h[1-6]|blockquote|pre|figcaption)>/gi, "\n")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    // A heading keeps its place as a line of its own, however short.
    .replace(/<h[1-6]\b[^>]*>/gi, "\n\n# ")
    .replace(/<li\b[^>]*>/gi, "\n• ")
    .replace(/<[^>]+>/g, " ");
  const lines = decodeEntities(part)
    .split("\n")
    .map((line) => line.replace(/[ \t ]+/g, " ").trim())
    // A line of two or three words is a button or a label, not reading.
    .filter((line) => line.length > 0 && (line.split(" ").length > 3 || /^[•#]/.test(line) || line.length > 25));
  const text = lines.join("\n").replace(/\n{3,}/g, "\n\n").slice(0, MAX_ARTICLE_CHARS).trim();
  return { title: title ? decodeEntities(title.replace(/\s+/g, " ")).trim() || null : null, text };
}

/**
 * False for addresses a server must never fetch for someone else: this
 * machine, private networks, link-local ranges (cloud metadata) and
 * unspecified or multicast addresses.
 */
export function isPublicAddress(address: string): boolean {
  const version = isIP(address);
  if (version === 4) {
    const [a, b] = address.split(".").map(Number);
    if (a === 0 || a === 10 || a === 127 || a >= 224) return false;
    if (a === 100 && b >= 64 && b <= 127) return false;
    if (a === 169 && b === 254) return false;
    if (a === 172 && b >= 16 && b <= 31) return false;
    if (a === 192 && (b === 168 || (b === 0 && address.startsWith("192.0.0.")))) return false;
    if (a === 198 && (b === 18 || b === 19)) return false;
    return true;
  }
  if (version === 6) {
    const lower = address.toLowerCase();
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/.exec(lower);
    if (mapped) return isPublicAddress(mapped[1]);
    if (lower === "::" || lower === "::1") return false;
    if (/^f[cd]/.test(lower) || /^fe[89ab]/.test(lower) || lower.startsWith("ff")) return false;
    return true;
  }
  return false;
}

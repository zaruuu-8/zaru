/** Turns an assistant reply (Markdown with Vault citations) into plain speakable text. */
export function cleanForSpeech(markdown: string): string {
  return (
    markdown
      // Code is not worth reading aloud.
      .replace(/```[\s\S]*?```/g, " ")
      .replace(/`([^`]*)`/g, "$1")
      // Citations like [Vault: Daily/2026-11-28.md] are for the screen only.
      .replace(/\[Vault:[^\]]*\]/gi, "")
      // [label](url) -> label; bare URLs dropped.
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/https?:\/\/\S+/g, "")
      // Headings, emphasis, list and quote markers, tables.
      .replace(/^\s{0,3}#{1,6}\s+/gm, "")
      .replace(/(\*\*|__|\*|_|~~)(?=\S)([\s\S]*?\S)\1/g, "$2")
      .replace(/^\s*(?:[-*+]|\d+[.)])\s+/gm, "")
      .replace(/^\s*>\s?/gm, "")
      .replace(/\|/g, ", ")
      .replace(/^[\s,:-]+$/gm, "")
      // Speech engines pause on a sentence end, so list lines become sentences.
      .replace(/([^.!?:;…\s])\s*\n+/g, "$1. ")
      .replace(/\s+/g, " ")
      .replace(/\s+([.,!?;:])/g, "$1")
      .trim()
  );
}

/**
 * Splits text into chunks of whole sentences so the first chunk can play while
 * the next one is synthesized. Overlong sentences are cut at commas, then spaces.
 */
export function splitForSpeech(text: string, maxLength = 220): string[] {
  const sentences = text.match(/[^.!?…]+(?:[.!?…]+|$)/g)?.map((part) => part.trim()) ?? [];
  const chunks: string[] = [];
  let current = "";
  const push = (part: string) => {
    if (!part) return;
    if (current && current.length + part.length + 1 > maxLength) {
      chunks.push(current);
      current = "";
    }
    current = current ? `${current} ${part}` : part;
  };
  for (const sentence of sentences.filter(Boolean)) {
    if (sentence.length <= maxLength) {
      push(sentence);
      continue;
    }
    for (const piece of hardSplit(sentence, maxLength)) push(piece);
  }
  if (current) chunks.push(current);
  return chunks;
}

function hardSplit(sentence: string, maxLength: number): string[] {
  const pieces: string[] = [];
  let rest = sentence;
  while (rest.length > maxLength) {
    const window = rest.slice(0, maxLength);
    const cut = Math.max(window.lastIndexOf(", "), window.lastIndexOf("; "));
    const at = cut > maxLength / 3 ? cut + 1 : window.lastIndexOf(" ");
    const index = at > 0 ? at : maxLength;
    pieces.push(rest.slice(0, index).trim());
    rest = rest.slice(index).trim();
  }
  if (rest) pieces.push(rest);
  return pieces;
}

export function isCyrillic(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (!letters.length) return false;
  const cyrillic = letters.filter((letter) => /\p{Script=Cyrillic}/u.test(letter)).length;
  return cyrillic / letters.length >= 0.3;
}

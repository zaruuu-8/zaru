/** Phrases Whisper is known to invent from silence or noise (trained on subtitled video). */
const HALLUCINATIONS = [
  /^продолжение следует/i,
  /субтитр/i,
  /спасибо за (просмотр|внимание)/i,
  /подпис(ыв)?айтесь на (канал|наш)/i,
  /dimatorzok/i,
  /^(thank you|thanks) for watching/i,
  /^please subscribe/i,
  /amara\.org/i
];

/**
 * Cleans a Whisper transcript and returns "" when it is not real speech:
 * markers like [BLANK_AUDIO] or (typing), stray symbols, runs of one repeated
 * token, text in an unexpected script (e.g. "ლლლლ"), or known hallucinations.
 */
export function cleanTranscript(raw: string): string {
  const text = raw
    .replace(/\[[^\]]*\]|\([^)]*\)|\*[^*]*\*|♪+/g, " ")
    .replace(/^\s*>>\s*/gm, "")
    .replace(/\s+/g, " ")
    .trim();
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length < 2) return "";
  const latinOrCyrillic = letters.filter((letter) =>
    /[\p{Script=Latin}\p{Script=Cyrillic}]/u.test(letter)
  ).length;
  if (latinOrCyrillic / letters.length < 0.8) return "";
  const words = text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];
  if (words.length >= 4 && new Set(words).size === 1) return "";
  if (HALLUCINATIONS.some((pattern) => pattern.test(text))) return "";
  return text;
}

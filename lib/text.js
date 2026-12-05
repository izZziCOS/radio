/* Text helpers: search folding, match positions for highlighting, and monograms. */

const IGNORED = /[\s\-_.,·・:;!?'"’()[\]{}【】「」〜~]/g;

/**
 * Normalise text for search: full-width to half-width, lower case, hiragana to katakana, and no
 * spaces or punctuation, so "jwave" matches "J-WAVE" and "ＮＨＫ" matches "NHK".
 */
export function fold(str) {
  return str.normalize('NFKC').toLowerCase()
    .replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 0x60))
    .replace(IGNORED, '');
}

/**
 * Where an already folded query appears in `str`, as [start, end) offsets into `str` itself, or
 * null. `str` is folded one character at a time, remembering which character each folded
 * character came from, so the match can be mapped back to the text as shown.
 */
export function findMatch(str, q) {
  if (!q || !str) return null;
  let folded = '';
  const starts = [];
  const ends = [];
  let i = 0;
  for (const ch of str) {
    const f = fold(ch);
    for (let k = 0; k < f.length; k++) { starts.push(i); ends.push(i + ch.length); }
    folded += f;
    i += ch.length;
  }
  const at = folded.indexOf(q);
  return at === -1 ? null : [starts[at], ends[at + q.length - 1]];
}

/** One or two letters for a station without a logo. */
export function initials(name) {
  const clean = name.replace(/[^\p{L}\p{N}\s]/gu, ' ').trim();
  const words = clean.split(/\s+/).filter(Boolean);
  if (!words.length) return '·';
  const first = [...words[0]];
  // CJK names: a single character reads better than two.
  if (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(first[0])) return first[0];
  if (words.length === 1) return (first[0] + (first[1] || '')).toUpperCase();
  return (first[0] + [...words[1]][0]).toUpperCase();
}

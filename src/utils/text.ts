// Letters that Unicode does not decompose into a base letter and an accent.
const LETTERS: Record<string, string> = {
  ß: 'ss', æ: 'ae', œ: 'oe', ø: 'o', ł: 'l', đ: 'd', ð: 'd', þ: 'th', ŋ: 'n', ı: 'i',
};

/** Lowercase words without accents or punctuation: "Côtes-du-Rhône" -> "cotes du rhone". */
export function searchText(text: string): string {
  return text.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
    .replace(/[ßæœøłđðþŋı]/g, letter => LETTERS[letter])
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

/** Same as searchText, without separators: "Côtes du Rhône" -> "cotesdurhone". */
export function fold(text: string): string {
  return searchText(text).replaceAll(' ', '');
}

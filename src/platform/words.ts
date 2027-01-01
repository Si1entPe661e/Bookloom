// The names in a search, without the marks of the pattern they were part of.
export function wordsOf(query: string) {
  const words = [
    ...new Set(
      query
        .replace(/\\.|\[[^\]]*\]|\{[^}]*\}|[(){}?*+^$]/g, " ")
        .split(/[\s|.]+/)
        .filter((word) => /[\p{L}\p{N}]/u.test(word)),
    ),
  ];
  return words.length ? `「${words.slice(0, 3).join("、")}」` : "原文";
}

// SPDX-License-Identifier: MIT
/** packages/common/src/legacy/url.ts — `urllib.parse.quote` of Python, as the frozen zones build their links. */

const TOUJOURS_SURS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_.-~";

/** `urllib.parse.quote(texte, safe)` : octets UTF-8 hors des caractères sûrs écrits `%XX` ; une demi-paire isolée lève. */
export function quotePy(texte: string, safe = "/"): string {
  if (/\p{Surrogate}/u.test(texte.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, ""))) {
    throw new RangeError("'utf-8' codec can't encode character: surrogates not allowed");
  }
  const surs = new Set(TOUJOURS_SURS + [...safe].filter((c) => c.charCodeAt(0) < 128).join(""));
  let sortie = "";
  for (const octet of Buffer.from(texte, "utf-8")) {
    const c = String.fromCharCode(octet);
    sortie += octet < 128 && surs.has(c) ? c : "%" + octet.toString(16).toUpperCase().padStart(2, "0");
  }
  return sortie;
}

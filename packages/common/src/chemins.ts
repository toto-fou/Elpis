// SPDX-License-Identifier: MIT
/** packages/common/src/chemins.ts — lexical path helpers (`normpathPy`, `pyPath`, `pyParent`, `pyJoin`); `realpathPy` and `fnmatchPy` re-export `realpathLenient` and `matchesWildcard` of paths.ts. */
export { matchesWildcard as fnmatchPy, realpathLenient as realpathPy, UnresolvablePathError } from "./paths";

/** `posixpath.normpath`. */
export function normpathPy(p: string): string {
  if (!p) return ".";
  const initiales = p.startsWith("/") ? (p.startsWith("//") && !p.startsWith("///") ? 2 : 1) : 0;
  const sortie: string[] = [];
  for (const c of p.split("/")) {
    if (c === "" || c === ".") continue;
    if (c !== ".." || (!initiales && !sortie.length) || (sortie.length && sortie[sortie.length - 1] === ".."))
      sortie.push(c);
    else if (sortie.length) sortie.pop();
  }
  return "/".repeat(initiales) + sortie.join("/") || ".";
}

function racinePosix(p: string): string {
  if (p.startsWith("//") && !p.startsWith("///")) return "//";
  return p.startsWith("/") ? "/" : "";
}

/** `str(PurePosixPath(p))` : barres doublées et `.` retirés, `..` gardé, `//` initial conservé. */
export function pyPath(p: string): string {
  const corps = p
    .split("/")
    .filter((partie) => partie !== "" && partie !== ".")
    .join("/");
  return racinePosix(p) + corps || ".";
}

/** `PurePosixPath(p).parent`, lexical (un `..` final est retiré comme un nom). */
export function pyParent(p: string): string {
  const chemin = pyPath(p);
  const racine = racinePosix(chemin);
  const corps = chemin.slice(racine.length);
  if (corps === "" || corps === ".") return chemin;
  const i = corps.lastIndexOf("/");
  return i < 0 ? racine || "." : racine + corps.slice(0, i);
}

/** `PurePosixPath(base) / suite`. */
export function pyJoin(base: string, suite: string): string {
  if (suite.startsWith("/")) return pyPath(suite);
  return pyPath(base.endsWith("/") ? base + suite : `${base}/${suite}`);
}

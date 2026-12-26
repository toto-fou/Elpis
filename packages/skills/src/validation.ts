// SPDX-License-Identifier: MIT
/** packages/skills/src/validation.ts — contraintes du standard Agent Skills sur le frontmatter d'un skill (permissif en découverte, strict à l'écriture). */

import { strFrontmatter, veriteFrontmatter } from "./frontmatter";

export const NAME_MAX = 64;
export const DESC_MAX = 1024;
export const COMPAT_MAX = 500;

const NAME_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const RESERVED = ["anthropic", "claude"] as const;

export function validateName(
  name: string | null | undefined,
  options: { dirName?: string | null } = {},
): string[] {
  const errs: string[] = [];
  const n = (name || "").trim();
  if (!n) return ["name: required"];
  const longueur = n.length;
  if (longueur > NAME_MAX) errs.push(`name: ${longueur} > ${NAME_MAX} characters`);
  if (n.includes("<") || n.includes(">")) errs.push("name: no angle brackets/XML tags");
  if (!NAME_RE.test(n))
    errs.push(
      "name: lowercase a-z, digits and '-' only, without a leading/trailing '-' nor consecutive '--'",
    );
  const bas = n.toLowerCase();
  if (RESERVED.some((r) => bas.includes(r)))
    errs.push("name: reserved word not allowed (anthropic / claude)");
  const dossier = options.dirName;
  if (dossier !== null && dossier !== undefined && n !== dossier)
    errs.push(`name must be the same as the folder's name ("${dossier}")`);
  return errs;
}

export function validateDescription(description: string | null | undefined): string[] {
  const errs: string[] = [];
  const brut = description || "";
  const d = brut.trim();
  if (!d) errs.push("description: required (not empty)");
  else if (d.length > DESC_MAX) errs.push(`description: ${d.length} > ${DESC_MAX} characters`);
  if (brut.includes("<") || brut.includes(">")) errs.push("description: no angle brackets/XML tags");
  return errs;
}

/** Erreurs de conformité du frontmatter (vide = conforme) ; le nom manquant retombe sur celui du dossier. */
export function validateFrontmatter(
  fm: ReadonlyMap<string, unknown>,
  options: { dirName?: string | null } = {},
): string[] {
  const valeurNom = fm.get("name");
  const name = strFrontmatter(veriteFrontmatter(valeurNom) ? valeurNom : options.dirName || "").trim();
  const errs = validateName(name, options);
  const description = fm.get("description");
  errs.push(...validateDescription(strFrontmatter(veriteFrontmatter(description) ? description : "")));
  const compat = fm.get("compatibility");
  if (compat !== null && compat !== undefined && strFrontmatter(compat).length > COMPAT_MAX)
    errs.push(`compatibility: > ${COMPAT_MAX} characters`);
  return errs;
}

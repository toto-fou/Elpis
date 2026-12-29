// SPDX-License-Identifier: MIT
/** packages/skills/src/resolution.ts — a skill named by the model: shared by the tools skill_get, skill_read_file (core) and skill_run_script (tool host). */
import { realpathLenient, UnresolvablePathError } from "@elpis/common";
import { asStr } from "@elpis/mcp-tools";

import { partiesRelatives } from "./chemins";
import { discoverSkills, slugifyName } from "./discovery";
import type { SkillSpec } from "./discovery";

/** `PATH_MAX` de Linux : au-delà, le noyau refuse le chemin (ENAMETOOLONG). */
export const PATH_MAX = 4096;

/** Skill visible to the caller (personal from `dossierPerso` > global; learned left out): qualified id, exact name, `domain/name`, then slug (never an empty one); and the list seen. */
export async function resoudreSkill(
  dossierPerso: string | null,
  nom: unknown,
): Promise<[SkillSpec | null, SkillSpec[]]> {
  const skills = await discoverSkills(dossierPerso, { includeLearned: false });
  const voulu = asStr(nom).trim();
  const [domaine, feuille, reste] = voulu.split("/").map(slugifyName);
  const slug = slugifyName(voulu);
  const spec =
    skills.find((s) => s.id === voulu) ??
    skills.find((s) => s.name === voulu) ??
    (domaine && feuille && reste === undefined
      ? skills.find(
          (s) => s.depth === 0 && slugifyName(s.domain) === domaine && slugifyName(s.name) === feuille,
        )
      : undefined) ??
    (slug ? skills.find((s) => slugifyName(s.name) === slug) : undefined) ??
    null;
  return [spec, skills];
}

/** `_safe_skill_file` : `rel` résolu SOUS le dossier du skill (liens compris) ; un chemin irrésoluble (`UnresolvablePathError`) rendu en message, chemin au-delà de PATH_MAX signalé sans le résoudre. */
export function fichierSousSkill(
  dossier: string,
  rel: unknown,
): { chemin: string } | { erreur: string } | { tropLong: string } {
  const brut = asStr(rel).trim().replace(/^\/+/u, "");
  if (!brut || brut.includes("\0")) return { erreur: "path required" };
  const base = realpathLenient(dossier);
  const joined = `${base}/${brut}`;
  if (Buffer.byteLength(joined) > PATH_MAX)
    return { tropLong: [base, ...brut.split("/").filter((s) => s !== "" && s !== ".")].join("/") };
  try {
    const cible = realpathLenient(joined);
    return partiesRelatives(cible, base) === null
      ? { erreur: "path outside the skill folder" }
      : { chemin: cible };
  } catch (e) {
    if (e instanceof UnresolvablePathError) return { erreur: e.message };
    throw e;
  }
}

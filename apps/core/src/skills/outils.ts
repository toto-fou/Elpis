// SPDX-License-Identifier: MIT
/** apps/core/src/skills/outils.ts — bodies of skill_get, skill_read_file, skill_save and skill_delete over the library (personal store over the shared skills). */
import { statSync } from "node:fs";
import { open, stat } from "node:fs/promises";
import path from "node:path";

import { getCloseMatches, isErrno, messageErreurOs, realpathLenient } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { unquote } from "@elpis/mcp-tools";
import { restaurerMarqueursTour } from "@elpis/security";
import { discoverSkills, fichierSousSkill, partiesRelatives, resoudreSkill, rmtree } from "@elpis/skills";
import type { Dict } from "@elpis/common";

import {
  copierEnPerso,
  creerSkillPerso,
  cutName,
  ensureUserSkillsStore,
  garderPrecedente,
  invalidateSkillsScanCache,
  placeDuSkill,
  preparerFichiers,
  preparerReecriture,
  restaurerPrecedente,
  SkillSaveError,
  slugifyName,
  supprimerSkillPerso,
  syncUserSkillsMirror,
  verifierTexte,
  verrouEcriture,
} from "./bibliotheque";
import type { FichierSkill, SkillSpec } from "./bibliotheque";
import { pousserMiroirDuCompte } from "./miroir-distant";
import { estErreurOs } from "./chemins";

/** Octets rendus au modèle par `skill_read_file`. */
export const SKILL_FILE_READ_CAP = 256 * 1024;

const UTF8_REMPLACEMENT = new TextDecoder("utf-8", { ignoreBOM: true });

/** Ce que les outils savent de l'appel : compte et notification `ctx.info`. */
export interface AppelSkill {
  readonly username: string;
  /** Login reçu avant mise au nom sûr (jeton client ou `_meta.username`), pour retrouver le compte. */
  readonly login?: string | null;
  readonly info: (message: string) => Promise<void>;
}

interface ArgsSkillSave {
  name: string;
  description: string | null;
  body: string | null;
  tags: string[] | null;
  domain: string | null;
  files: FichierSkill[] | null;
  mode: "create" | "update" | "restore";
}

/** `ErrEnvelope(...)` dumpé : tous les champs du modèle, dans son ordre. */
export function enveloppe(
  error: string,
  message: string,
  o: { fix?: string; retryable?: boolean } = {},
): Dict {
  return {
    ok: false,
    error,
    message,
    fix: o.fix ?? null,
    next_action: null,
    retryable: o.retryable ?? null,
  };
}

/** Error text for the model: a file system error by its reason and its path under `base`, never a host path. */
function texteExc(e: unknown, base: string): string {
  if (!(e instanceof Error && estErreurOs(e))) return e instanceof Error ? e.message : String(e);
  const p = (e as { path?: unknown }).path;
  return messageErreurOs(e, (typeof p === "string" && partiesRelatives(p, base)?.join("/")) || "…");
}

/** `<SANDBOX_DIR>/<compte sûr>` (APP_SANDBOX_DIR prime), racine du miroir `skills/`. */
export function racineSandboxDuCompte(username: string): string {
  return path.posix.join(
    realpathLenient(process.env["APP_SANDBOX_DIR"] || config.SANDBOX_DIR),
    safeSandboxName(username),
  );
}

/** Magasin perso protégé du compte (`APP_USER_SKILLS_DIR` prime), ancien emplacement migré ; la même racine que les routes. */
export async function magasinPerso(username: string): Promise<string> {
  const base = realpathLenient(process.env["APP_USER_SKILLS_DIR"] || config.USER_SKILLS_DIR);
  return ensureUserSkillsStore(
    path.posix.join(base, safeSandboxName(username)),
    racineSandboxDuCompte(username),
  );
}

/** `fix` d'un nom inconnu : les 3 noms visibles les plus proches, sinon la consigne d'origine. */
function fixNomInconnu(nom: string, skills: readonly SkillSpec[]): string {
  const proches = getCloseMatches(nom, [...new Set(skills.map((s) => s.id))], 3, 0.4);
  return proches.length > 0
    ? `Closest names: ${proches.join(", ")}. Use a name present in the skills index.`
    : "Use a name present in the skills index.";
}

const inconnu = (nom: string, skills: readonly SkillSpec[]): Dict =>
  enveloppe("skill_not_found", `no skill named '${nom}'.`, { fix: fixNomInconnu(nom, skills) });

/** After a write: sandbox copy rebuilt, store pushed to the tool host. */
async function apresEcriture(magasin: string, a: AppelSkill): Promise<void> {
  await syncUserSkillsMirror(magasin, racineSandboxDuCompte(a.username));
  pousserMiroirDuCompte(a.username, magasin, a.login ?? null);
}

/** The personal skill at `lieu` (its folder or file) as discovered after a write. */
async function relire(magasin: string, lieu: string): Promise<SkillSpec> {
  const skills = await discoverSkills(magasin, { includeLearned: false });
  const s = skills.find((x) => x.source === "user" && (x.skillDir === lieu || x.path === lieu));
  if (s === undefined)
    throw new Error(`skill not found after writing it: ${(partiesRelatives(lieu, magasin) ?? []).join("/")}`);
  return s;
}

/** Create, update or restore under the write lock, every check made before the first write; an envelope for every refusal. */
async function enregistrer(magasin: string, args: ArgsSkillSave): Promise<Dict> {
  const nom = unquote(args.name).trim();
  const mode = args.mode;
  const [spec, visibles] = await resoudreSkill(magasin, nom);
  const description =
    args.description === null ? null : verifierTexte("description", unquote(args.description));
  const body = args.body === null ? null : verifierTexte("body", unquote(args.body));
  const tags = args.tags === null ? null : args.tags.map((t) => unquote(t)).filter((t) => t);
  const domaine = args.domain === null ? null : cutName(unquote(args.domain));
  const fichiers = (args.files ?? []).map((f) => ({
    path: unquote(f.path),
    content: f.content === null ? null : restaurerMarqueursTour(f.content),
  }));
  const champs = [description, body, tags, domaine].some((v) => v !== null);
  let garde = false;
  const fin = (s: SkillSpec, note: string): Dict => ({
    ok: true,
    name: s.id,
    mode,
    description: s.description,
    domain: s.domain,
    tags: [...s.tags],
    files: [...s.files],
    previous_kept: garde,
    note,
  });
  if (mode === "restore") {
    if (champs || fichiers.length > 0)
      return enveloppe("skill_save_rejected", "mode='restore' takes the name only.", {
        fix: "Restore first, then change it with mode='update'.",
      });
    const actuel =
      spec?.source === "user" && (spec.id === nom || placeDuSkill(magasin, spec) === nom) ? spec : null;
    const dossier = await restaurerPrecedente(magasin, nom, actuel);
    if (dossier === null)
      return enveloppe("skill_no_previous", `no kept version of '${nom}' to restore.`, {
        fix: "Only skill_save(mode='update') and skill_delete keep a version; the note of their result gives the exact restore call.",
      });
    garde = actuel !== null;
    const s = await relire(magasin, dossier);
    return fin(
      s,
      `Restored.${garde ? ` The version it replaced is kept in turn: skill_save('${s.id}', mode='restore') swaps back.` : ""}`,
    );
  }
  if (mode === "update") {
    if (spec === null) return inconnu(nom, visibles);
    if (!champs && fichiers.length === 0)
      return enveloppe("skill_save_rejected", "nothing to update.", {
        fix: "Pass the fields to change (description, body, tags, domain) or files.",
      });
    if (fichiers.length > 0 && spec.skillDir === null)
      return enveloppe("skill_save_rejected", `'${spec.id}' is a single-file skill: it cannot hold files.`, {
        fix: "Create a new skill with the files.",
      });
    const ecrire = spec.skillDir === null ? null : await preparerFichiers(spec.skillDir, fichiers);
    const md = champs
      ? await preparerReecriture(spec, {
          description: description ?? spec.description,
          body: body ?? spec.body,
          tags: tags ?? spec.tags,
          domain: domaine ?? spec.domain,
        })
      : null;
    if (ecrire === null && md === null)
      return fin(spec, "Nothing changed: the skill already has these values.");
    if (spec.source === "user") {
      await garderPrecedente(magasin, spec);
      garde = true;
      await ecrire?.();
      await md?.();
      return fin(
        await relire(magasin, spec.skillDir ?? spec.path ?? ""),
        `Updated; fields you did not pass are unchanged. The previous version is kept: skill_save('${spec.id}', mode='restore') puts it back.`,
      );
    }
    const lieu = await copierEnPerso(magasin, spec);
    try {
      await ecrire?.(lieu);
      await md?.(lieu);
    } catch (e) {
      await rmtree(lieu, true);
      invalidateSkillsScanCache();
      throw e;
    }
    return fin(
      await relire(magasin, lieu),
      "Your personal version now overrides the shared skill (fields you did not pass come from it); skill_delete(name) goes back to the shared one.",
    );
  }
  const slug = slugifyName(nom);
  const rival =
    spec?.depth === 0 ? spec : visibles.find((s) => s.depth === 0 && slug && slugifyName(s.name) === slug);
  if (rival !== undefined)
    return enveloppe(
      "skill_exists",
      `a ${rival.source === "user" ? "personal" : "shared"} skill '${rival.id}' exists.`,
      {
        fix:
          rival.source === "user"
            ? "Pass mode='update' to change it (fields you omit are kept), or choose another name."
            : "Choose another name, or pass mode='update' to create your personal version over it.",
      },
    );
  if (description === null || body === null)
    return enveloppe("skill_save_rejected", "a new skill needs a description and a body.", {
      fix: "Give a one-sentence description and the procedure as body.",
    });
  const lieu = await creerSkillPerso(magasin, nom, {
    description,
    body,
    tags: tags ?? [],
    domain: domaine,
    files: fichiers,
  });
  return fin(
    await relire(magasin, lieu),
    "Saved as a personal skill: it is in your skills index from the next message.",
  );
}

export async function skillSave(args: ArgsSkillSave, a: AppelSkill): Promise<Dict> {
  let res: Dict;
  let magasin = "";
  try {
    magasin = await magasinPerso(a.username);
    res = await verrouEcriture.avec(() => enregistrer(magasin, args));
  } catch (e) {
    if (e instanceof SkillSaveError)
      return enveloppe("skill_save_rejected", e.en, {
        fix: "Check the name, the description (one sentence), the body and the file paths.",
      });
    return enveloppe("skill_save_failed", `write failed: ${texteExc(e, magasin)}`);
  }
  if (res["ok"] !== true) return res;
  await apresEcriture(magasin, a);
  await a.info(`skill_save: ${String(res["mode"])} '${String(res["name"])}'`);
  return res;
}

export async function skillDelete(args: { name: string }, a: AppelSkill): Promise<Dict> {
  const nom = unquote(args.name).trim();
  let magasin = "";
  let res: Dict;
  try {
    magasin = await magasinPerso(a.username);
    res = await verrouEcriture.avec(async () => {
      const [spec, visibles] = await resoudreSkill(magasin, nom);
      if (spec === null) return inconnu(nom, visibles);
      if (spec.source !== "user")
        return enveloppe(
          "skill_not_personal",
          `'${spec.id}' is a shared skill: only an administrator can delete it.`,
          {
            fix: "skill_save(name, mode='update') makes your own version over it; deleting it is for an administrator.",
          },
        );
      await supprimerSkillPerso(magasin, spec);
      const [, apres] = await resoudreSkill(magasin, spec.id);
      return {
        ok: true,
        name: spec.id,
        deleted: true,
        note:
          `Deleted; skill_save('${spec.id}', mode='restore') brings it back.` +
          (apres.some((s) => s.id === spec.id) ? ` The shared skill '${spec.id}' applies again.` : ""),
      };
    });
  } catch (e) {
    return enveloppe("skill_delete_failed", `delete failed: ${texteExc(e, magasin)}`);
  }
  if (res["ok"] !== true) return res;
  await apresEcriture(magasin, a);
  await a.info(`skill_delete: '${String(res["name"])}'`);
  return res;
}

export async function skillGet(args: { name: string }, a: AppelSkill): Promise<Dict> {
  const nom = unquote(args.name).trim();
  let trouve: [SkillSpec | null, SkillSpec[]];
  let magasin = "";
  try {
    magasin = await magasinPerso(a.username);
    trouve = await resoudreSkill(magasin, nom);
  } catch (e) {
    return enveloppe("skill_get_failed", `read failed: ${texteExc(e, magasin)}`, { retryable: true });
  }
  const [spec, skills] = trouve;
  if (spec === null) return inconnu(nom, skills);
  const notes: string[] = [];
  if (spec.files.length > 0)
    notes.push(
      `Its files are not in /work: read one with skill_read_file('${spec.id}', '<path>')` +
        (spec.files.some((f) => f.startsWith("scripts/"))
          ? `, run a script with skill_run_script('${spec.id}', 'scripts/<file>').`
          : "."),
    );
  const enfants = skills.filter((s) => s.parentId === spec.id).map((s) => s.id);
  if (enfants.length > 0) notes.push(`Sub-skills (load them with skill_get): ${enfants.join(", ")}.`);
  await a.info(`skill_get: loaded '${spec.id}' (${spec.body.length} chars)`);
  return {
    ok: true,
    name: spec.id,
    description: spec.description,
    domain: spec.domain,
    tags: [...spec.tags],
    source: spec.source,
    body: spec.body,
    files: [...spec.files],
    note: notes.length > 0 ? notes.join("\n") : null,
  };
}

/** A file skill_read_file can read: a missing entry or a link that loops is not found; another file system error throws with its errno text and the path the model gave. */
function isReadableFile(p: string, rel: string): boolean {
  try {
    return statSync(p, { throwIfNoEntry: false })?.isFile() === true;
  } catch (e) {
    if (isErrno(e, "ELOOP")) return false;
    if (estErreurOs(e)) throw new Error(messageErreurOs(e, rel), { cause: e });
    throw e;
  }
}

/** Taille réelle puis au plus `SKILL_FILE_READ_CAP` octets, décodés en UTF-8 avec remplacement. */
async function lirePlafonne(cible: string): Promise<{ taille: number; contenu: string }> {
  const taille = (await stat(cible)).size;
  const fh = await open(cible, "r");
  try {
    const tampon = Buffer.alloc(SKILL_FILE_READ_CAP);
    let lus = 0;
    while (lus < SKILL_FILE_READ_CAP) {
      const { bytesRead } = await fh.read(tampon, lus, SKILL_FILE_READ_CAP - lus, null);
      if (bytesRead === 0) break;
      lus += bytesRead;
    }
    return { taille, contenu: UTF8_REMPLACEMENT.decode(tampon.subarray(0, lus)) };
  } finally {
    await fh.close();
  }
}

export async function skillReadFile(args: { name: string; path: string }, a: AppelSkill): Promise<Dict> {
  const nom = unquote(args.name).trim();
  let spec: SkillSpec | null;
  let visibles: SkillSpec[];
  let magasin = "";
  try {
    magasin = await magasinPerso(a.username);
    [spec, visibles] = await resoudreSkill(magasin, nom);
  } catch (e) {
    return enveloppe("skill_read_failed", `read failed: ${texteExc(e, magasin)}`, { retryable: true });
  }
  if (spec === null) return inconnu(nom, visibles);
  if (!spec.skillDir)
    return enveloppe("skill_no_files", "this skill bundles no files.", {
      fix: "skill_get(name) already returns its body.",
    });
  const sous = fichierSousSkill(spec.skillDir, args.path);
  if ("erreur" in sous)
    return enveloppe("skill_read_rejected", sous.erreur, {
      fix: "Path relative to the skill folder, from the `files` list of skill_get (e.g. 'references/notes.md').",
    });
  const rel = unquote(args.path);
  if ("tropLong" in sous) throw new Error(messageErreurOs({ code: "ENAMETOOLONG" }, rel));
  if (!isReadableFile(sous.chemin, rel))
    return enveloppe("skill_file_not_found", `file not found: ${unquote(args.path)}`, {
      fix: "Use a path listed in `files` (skill_get).",
    });
  let lu: { taille: number; contenu: string };
  try {
    lu = await lirePlafonne(sous.chemin);
  } catch (e) {
    if (!estErreurOs(e)) throw e;
    return enveloppe("skill_read_failed", `read failed: ${messageErreurOs(e, rel)}`, { retryable: true });
  }
  await a.info(`skill_read_file: ${spec.id}/${unquote(args.path)} (${lu.taille} bytes)`);
  return {
    ok: true,
    name: spec.id,
    path: unquote(args.path),
    content: lu.contenu,
    size: lu.taille,
    truncated: lu.taille > SKILL_FILE_READ_CAP,
  };
}

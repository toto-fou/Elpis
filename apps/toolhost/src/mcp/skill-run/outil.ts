// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/skill-run/outil.ts — `skill_run` family served by the host: a script bundled with a skill, run in the account's container through the shell's bridge with the output budget of `execute_shell`, definition frozen by the golden file. */
import path from "node:path";

import { racineTravail } from "@elpis/sandbox";
import type { PortProfilRappel } from "@elpis/sandbox";
import {
  estDict,
  messageErreurOs,
  realpathLenient,
  statIfPresent,
  warnThrottled,
  safeSlice,
} from "@elpis/common";
import type { Dict, Journal } from "@elpis/common";
import { config, safeSandboxName } from "@elpis/config";
import { asList, asStr, getUsername, readMetaField, typedToolFromGolden } from "@elpis/mcp-tools";
import type { ContexteAppel, Golden, ToolDefinition } from "@elpis/mcp-tools";
import { skillRunScriptArgumentsSchema } from "./skill-run-arguments-schema";
import goldenSkillRun from "./skill-run.golden.json" with { type: "json" };
import { fichierSousSkill, resoudreSkill, suffixeDe } from "@elpis/skills";
import type { SkillSpec } from "@elpis/skills";
import { userIdFor } from "@elpis/security";
import type { z } from "zod";

import { strErreurAnglais } from "../anglais";
import { uidFor, WorkChanges } from "../changements";
import { brancherRappelProfil } from "../espace";
import { noteSavedOutput, plancherDebord, spillFile, spillOptions } from "../shell/budget";
import { enveloppeAnnulee, PontExec } from "../shell/pont";
import type { OptionsShell } from "../shell/pont";
import { MAX_COMMANDE } from "../shell/jobs/outil";
import { purgerAuBesoin } from "../shell/outil";
import type { ReleveCommande } from "../shell/outil";
import { archiverDossier, ErreurArchive, tailleDossier } from "./archive";
import { redactedCause } from "../../redacted-cause";

const SKILL_RUN_MAX_BYTES = 8 * 1024 * 1024;
const SKILL_RUN_DEFAULT_TIMEOUT = 60;
const SKILL_RUN_MAX_TIMEOUT = 300;
const SKILL_RUN_MAX_ENV = 16;
const SKILL_ENV_VAL_CAP = 4096;
/** Interprètes présents dans l'image du bac (pas de ruby). */
const SKILL_INTERP: Readonly<Record<string, string>> = {
  ".py": "python3",
  ".sh": "bash",
  ".bash": "bash",
  ".js": "node",
  ".mjs": "node",
  ".pl": "perl",
};
const SKILL_ENV_KEY_RE = /^[A-Z][A-Z0-9_]{0,63}$/u;
const SKILL_ENV_DENYLIST: ReadonlySet<string> = new Set([
  "PATH",
  "HOME",
  "IFS",
  "ENV",
  "BASH_ENV",
  "SHELL",
  "SKILL_DIR",
]);
/** Keys of the bridge result about a binary or saved output, carried as they are; its `hint` only with a saved file (alone, it repeats the timeout of `note`). */
const OUTPUT_KEYS = [
  "stdout_binary",
  "stdout_bytes",
  "stdout_preview_hex",
  "stderr_binary",
  "stderr_bytes",
  "stderr_preview_hex",
  "saved_to",
  "saved_bytes",
  "save_error",
] as const;
/** `$1` = interprète, `$2` = script relatif ; archive du skill sur l'entrée standard, extraite hors de /work, script lancé depuis /work, dossier retiré même après `timeout`. */
export const RUNNER =
  'i="$1"; r="$2"; shift 2; ' +
  "d=$(mktemp -d /tmp/.skill-run.XXXXXX) || exit 96; " +
  "trap 'cd /; rm -rf \"$d\"' EXIT; " +
  'tar -xf - -C "$d" || exit 95; ' +
  "cd /work || exit 94; " +
  'SKILL_DIR="$d" "$i" "$d/$r" "$@" </dev/null; rc=$?; ' +
  'cd /; rm -rf "$d"; trap - EXIT; exit $rc';

/** Validated arguments of `skill_run_script`: `args` and `env` in the form received (`1.0`, long integer), each value taken as text by `skillRunScript`. */
export type ArgsSkillRun = Omit<z.output<typeof skillRunScriptArgumentsSchema>, "args" | "env"> & {
  readonly args: unknown[] | null;
  readonly env: Dict | null;
};

/** Tool anchors (replaced by test doubles). */
export interface AppuisSkillRun {
  /** Dossier des skills perso du compte : magasin protégé, sinon miroir poussé par main. */
  dossierPerso(username: string): string;
  racine(username: string): Promise<string>;
  userIdFor(username: string): Promise<number>;
  uidFor(username: string): Promise<number | null>;
  releve(uid: number | null, username: string, racine: string): ReleveCommande;
  executer(o: OptionsShell): Promise<Dict>;
  plancherDebord(): number;
  /** Purge of the tool logs in the sandbox, shared with `execute_shell`; absent: none. */
  purger?(uid: number, username: string): Promise<void>;
}

/** `ErrEnvelope(...)` dumpé : tous les champs du modèle, dans son ordre. */
function enveloppe(error: string, message: string, o: { fix?: string; retryable?: boolean } = {}): Dict {
  return { ok: false, error, message, fix: o.fix ?? null, next_action: null, retryable: o.retryable ?? null };
}

/** User skills directory on the host side: the protected store if it exists (local host), otherwise the `<account>/skills` mirror that main pushes, read in place. */
export function dossierPersoDuCompte(username: string): string {
  const nom = safeSandboxName(username);
  const magasin = path.posix.join(
    realpathLenient(process.env["APP_USER_SKILLS_DIR"] || config.USER_SKILLS_DIR),
    nom,
  );
  try {
    if (statIfPresent(magasin) !== undefined) return magasin;
    const miroir = path.posix.join(realpathLenient(path.posix.join(config.SANDBOX_DIR, nom)), "skills");
    return statIfPresent(miroir)?.isDirectory() === true ? miroir : magasin;
  } catch (e) {
    warnThrottled("skill-run: resolving the account skills directory", redactedCause(e));
    return magasin;
  }
}

/** Environnement du script : `null` et l'enveloppe de refus, ou les variables retenues (valeurs coupées à 4 096 caractères). */
function environnement(env: Dict | null): [Dict | null, Record<string, string>] {
  const retenu = Object.create(null) as Record<string, string>;
  if (env === null) return [null, retenu];
  const cles = Object.keys(env);
  if (cles.length > SKILL_RUN_MAX_ENV)
    return [
      enveloppe("skill_run_rejected", `too many env vars (${cles.length} > ${SKILL_RUN_MAX_ENV}).`, {
        fix: "Pass only the knobs documented by the skill.",
      }),
      retenu,
    ];
  for (const k of cles) {
    const cle = asStr(k);
    if (!SKILL_ENV_KEY_RE.test(cle) || SKILL_ENV_DENYLIST.has(cle) || cle.startsWith("LD_"))
      return [
        enveloppe("skill_run_rejected", `env var rejected: '${cle}'`, {
          fix: "UPPER_SNAKE_CASE only; PATH/HOME/IFS/ENV/BASH_ENV/SHELL/LD_* cannot be overridden.",
        }),
        retenu,
      ];
    retenu[cle] = safeSlice(asStr(env[k]), 0, SKILL_ENV_VAL_CAP);
  }
  return [null, retenu];
}

/** The requested skill and its script, checked on the host: `[spec, relative path, interpreter]` or the refusal envelope. */
async function scriptDuSkill(
  args: ArgsSkillRun,
  username: string,
  a: AppuisSkillRun,
): Promise<Dict | [SkillSpec, string, string]> {
  let spec: SkillSpec | null;
  try {
    [spec] = await resoudreSkill(a.dossierPerso(username), args.name);
  } catch (e) {
    return enveloppe("skill_run_failed", `resolution failed: ${strErreurAnglais(e)}`, { retryable: true });
  }
  if (spec === null)
    return enveloppe("skill_not_found", `no skill named '${asStr(args.name)}'.`, {
      fix: "Use a name present in the skills index.",
    });
  if (!spec.skillDir || statIfPresent(spec.skillDir)?.isDirectory() !== true)
    return enveloppe("skill_no_files", "this skill bundles no executable scripts.", {
      fix: "Follow the skill's procedure instead: skill_get(name) returns its body (SKILL.md).",
    });
  const rel = asStr(args.script).trim().replace(/^\/+/u, "");
  const sous = fichierSousSkill(spec.skillDir, rel);
  if ("erreur" in sous)
    return enveloppe("skill_run_rejected", sous.erreur, {
      fix: "Give the script path relative to the skill folder, e.g. 'scripts/run.py'.",
    });
  if ("tropLong" in sous) throw new Error(messageErreurOs({ code: "ENAMETOOLONG" }, sous.tropLong));
  if (statIfPresent(sous.chemin)?.isFile() !== true)
    return enveloppe("skill_script_not_found", `script not found: ${rel}`, {
      fix: "Use a path from `files` (skill_get) ending in .py/.sh/.js…",
    });
  const suffixe = suffixeDe(sous.chemin);
  const interp = SKILL_INTERP[suffixe.toLowerCase()];
  if (interp === undefined)
    return enveloppe("skill_run_unsupported", `unsupported script type: ${suffixe || "(no extension)"}`, {
      fix: "Supported extensions: .py .sh .bash .js .pl.",
    });
  return [spec, rel, interp];
}

/** The whole skill folder archived for the container, or the failure envelope (too large, OS error). */
async function archiveDuSkill(dossier: string): Promise<Dict | Buffer> {
  let total: number;
  let archive: Buffer;
  try {
    total = await tailleDossier(dossier);
    if (total > SKILL_RUN_MAX_BYTES)
      return enveloppe("skill_run_too_large", `skill folder too large to stage (${total} bytes).`, {
        fix: `Shrink the bundled files (limit ~${SKILL_RUN_MAX_BYTES} bytes).`,
      });
    archive = await archiverDossier(dossier);
  } catch (e) {
    const texte = e instanceof ErreurArchive ? e.message : strErreurAnglais(e);
    return enveloppe("skill_run_failed", `staging failed: ${texte}`, { retryable: true });
  }
  return archive;
}

/** Note on an exit code of the runner. */
function noteDuCode(rc: number, delai: number): string | null {
  if (rc === 124)
    return `Timed out: the script was killed after ${delai}s (timeout_sec, ${SKILL_RUN_MAX_TIMEOUT} at most).`;
  if (rc === 95 || rc === 96) return "Skill staging into the container failed (retry).";
  if (rc === 94) return "/work unavailable in the container (sandbox to recreate?).";
  return null;
}

/** `skill_run_script`: the skill folder (account store or mirror, or global library) archived and extracted outside /work in the account's container, the script run from /work by its interpreter, a long output saved under /work/.tool-output/. */
export async function skillRunScript(
  args: ArgsSkillRun,
  ctx: ContexteAppel,
  a: AppuisSkillRun,
): Promise<Dict> {
  const username = getUsername(ctx);
  const argList = Array.isArray(args.args) ? asList(args.args).map((x) => asStr(x)) : [];
  const longueur = argList.reduce((n, x) => n + x.length + 1, 0);
  if (longueur > MAX_COMMANDE)
    return enveloppe("skill_run_rejected", `args too long (${longueur} characters, max ${MAX_COMMANDE}).`, {
      fix: "Pass large inputs in a file under /work and give its path.",
    });
  const trouve = await scriptDuSkill(args, username, a);
  if (!Array.isArray(trouve)) return trouve;
  const [spec, rel, interp] = trouve;
  const archive = await archiveDuSkill(spec.skillDir ?? "");
  if (!Buffer.isBuffer(archive)) return archive;
  const [refus, env] = environnement(args.env);
  if (refus !== null) return refus;
  const delai = Math.max(
    1,
    Math.min(args.timeout_sec ? args.timeout_sec : SKILL_RUN_DEFAULT_TIMEOUT, SKILL_RUN_MAX_TIMEOUT),
  );
  const tokens = ["bash", "-c", RUNNER, "skill_run", interp, rel, ...argList];
  const racine = await a.racine(username);
  const live = readMetaField(ctx, "live_shell") === "1";
  const spill = spillFile("skill");
  const wc = a.releve(await a.uidFor(username), username, racine);
  await wc.debut();
  let res: Dict;
  try {
    const userId = await a.userIdFor(username);
    void purgerAuBesoin(a, userId, username);
    res = await a.executer({
      tokens,
      sandboxRoot: racine,
      envExtra: env,
      timeoutS: delai,
      stdin: archive,
      userId,
      username,
      auditKind: "tools.skill_run",
      ctx,
      streamLive: live,
      ...spillOptions(spill, a.plancherDebord()),
      signal: ctx.signal,
    });
  } catch (e) {
    if (ctx.signal?.aborted) return enveloppeAnnulee("skill_run_script");
    return enveloppe("skill_run_failed", `execution failed: ${strErreurAnglais(e)}`, { retryable: true });
  } finally {
    await wc.fin();
  }
  noteSavedOutput(res, spill, null, "skill");
  const rc = typeof res["returncode"] === "number" ? res["returncode"] : -1;
  await ctx.info(`skill_run_script: ${spec.id}/${rel} rc=${rc}`);
  const resultat: Dict = {
    ok: rc === 0,
    name: spec.id,
    script: rel,
    returncode: rc,
    stdout: typeof res["stdout"] === "string" ? res["stdout"] : "",
    stderr: typeof res["stderr"] === "string" ? res["stderr"] : "",
    truncated: res["truncated"] === true,
    note: noteDuCode(rc, delai),
  };
  for (const k of OUTPUT_KEYS) if (Object.hasOwn(res, k)) resultat[k] = res[k];
  if (Object.hasOwn(res, "saved_to")) resultat["hint"] = res["hint"];
  return wc.attacher(resultat);
}

/** Real anchors: the account's store or mirror, the sandbox's `/work`, identity from the envelope, readout by the agent, the shell's bridge with its output budget and purge. */
function appuisParDefaut(pont: PontExec): AppuisSkillRun {
  return {
    dossierPerso: dossierPersoDuCompte,
    racine: racineTravail,
    userIdFor,
    uidFor,
    releve: (uid, username) => {
      const wc = new WorkChanges(uid, username, "shell");
      return {
        debut: async () => void (await wc.entrer()),
        fin: () => wc.sortir(),
        attacher: (r) => wc.attach(r),
      };
    },
    executer: (o) => pont.runShell(o),
    plancherDebord,
    purger: (uid, username) => pont.purger(uid, username),
  };
}

/** The `skill_run` tool on its supports; `args` and `env` are read in the form received (`1.0`, long integer). */
function outilsSkillRun(a: AppuisSkillRun): ToolDefinition[] {
  return [
    typedToolFromGolden(goldenSkillRun as Golden, "skill_run_script", {
      arguments: skillRunScriptArgumentsSchema,
      traiter: (args, ctx, raw) =>
        skillRunScript(
          {
            ...args,
            args: Array.isArray(raw["args"]) ? raw["args"] : args.args,
            env: estDict(raw["env"]) ? raw["env"] : args.env,
          },
          ctx,
          a,
        ),
    }),
  ];
}

/** Famille `skill_run` de l'hôte (forme `FabriqueNative`) : même pont et même bac que le shell (profil effectif par rappel au core). */
export function familleSkillRun(o: {
  readonly rappel?: PortProfilRappel | null;
  readonly journal?: Pick<Journal, "info" | "warn"> | null;
}): { famille: string; outils: readonly ToolDefinition[] } {
  if (o.rappel) brancherRappelProfil(o.rappel);
  const pont = new PontExec({ rappel: o.rappel ?? null, journal: o.journal ?? null });
  return { famille: "skill_run", outils: outilsSkillRun(appuisParDefaut(pont)) };
}

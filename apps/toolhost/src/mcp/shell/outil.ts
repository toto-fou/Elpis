// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/outil.ts — `shell` family served by the host: `execute_shell` and `shell_job` in the account's container. */
import { estErreurAgent, networkInPlace, racineTravail } from "@elpis/sandbox";
import { safeSlice, textOf, trimChars, trimEndChars, warnThrottled } from "@elpis/common";
import type { Dict, Journal } from "@elpis/common";
import { AgentError } from "../../files";
import { err, getUsername, readMetaField, servedTool } from "@elpis/mcp-tools";
import type { ContexteAppel, ToolDefinition } from "@elpis/mcp-tools";
import {
  envShellSousAgent,
  SandboxPathError,
  FIX_SOUS_AGENT,
  lexicalRel,
  lireSousAgent,
  masquerCommandeShell,
  REFUS_FOND_SOUS_AGENT,
  SHELL_SOUS_AGENT_DELAI_MAX_S,
  toContainer,
  userIdFor,
} from "@elpis/security";

import { alerteRemplissage, refusRemplissage } from "../../files/quota";
import {
  DEFAULT_MAX_OUTPUT,
  logStamp,
  noteSavedOutput,
  plancherDebord,
  spillFile,
  spillOptions,
} from "./budget";
import { failureText } from "../agent-errors";
import { executerDetache } from "./jobs/detache";
import { MAX_COMMANDE, shellJob } from "./jobs/outil";
import type { AppuisJobs, PortRappelJobs } from "./jobs/outil";
import { veilleurJobs } from "./jobs/veilleur";
import type { ExecuteShellArguments } from "./shell-arguments-schema";
import { executeShellTool, shellJobTool } from "./shell-tools";
import { enveloppeAnnulee, PontExec, reglagesPont } from "./pont";
import type { OptionsShell } from "./pont";
import { ATTENTE_DISQUE_MS, auPlus, rappelQuota, refusDisque, sousGardeDisque } from "../disque";
import type { GardeDisque } from "../disque";
import { Space } from "../space";
import { WorkChanges } from "../changes";
import { redactedCause } from "../../redacted-cause";

const DEFAULT_TIMEOUT_S = 120;
const MAX_TIMEOUT_S = 600;
/** Command as a positional argument (`$1`), never re-interpolated; `;` and `setsid`: `$!` is the PID of the command. */
export const WRAPPER_FOND =
  'mkdir -p "$(dirname "$2")"; nohup setsid bash -c "$1" >"$2" 2>&1 </dev/null & echo "$!"';
/** bash options of `strict=true`. */
const BASH_STRICT: readonly string[] = ["-euo", "pipefail"];
const CLE_ENV = /^[A-Z_][A-Z0-9_]*$/u;
const PYTHON_NU = /(?:^|[^\p{L}\p{N}_.])python(?:$|[^\p{L}\p{N}_3])/u;
const REDEMARRER =
  "Container may be down. Try restarting it via the sandbox panel (POST /api/sandbox/me/restart).";

/** Readout of a command (`WorkChanges`): `debut()` before, `fin()` after, then `attacher(result)`; never throws. */
export interface ReleveCommande {
  debut(): Promise<void>;
  fin(): Promise<void>;
  attacher(result: Dict): Dict;
}

const B64_STRICT = /^([A-Za-z0-9+/]*)(={0,2})$/u;

/** `base64.b64decode(s, validate=True)` (strict a2b_base64): `null` outside the alphabet or if the padding does not complete exactly the last quadruplet. */
export function b64Valide(s: string): Buffer | null {
  const m = B64_STRICT.exec(s);
  if (m === null) return null;
  const reste = (m[1] ?? "").length % 4;
  const remplissage = (m[2] ?? "").length;
  if (remplissage === 0 ? reste !== 0 : reste < 2 || reste + remplissage !== 4) return null;
  return Buffer.from(s, "base64");
}

/** Tool anchors: sandbox, agent, identity, readout and bridge (replaced by test doubles). */
export interface AppuisShell {
  racine(username: string): Promise<string>;
  stats(username: string, racine: string, rels: readonly string[]): Promise<Dict[]>;
  userIdFor(username: string): Promise<number>;
  releve(uid: number | null, username: string, racine: string): ReleveCommande;
  executer(o: OptionsShell): Promise<Dict>;
  plancherDebord(): number;
  /** Purge of the tool logs in the sandbox (harness SH-12); absent: no purge. */
  purger?(uid: number, username: string): Promise<void>;
  /** Anchors of `shell_job` (callback to the core included); absent: `not_available_here` refusal. */
  jobs?: AppuisJobs;
  /** False when the container lacks the network its profile gives; absent: nothing is said of it. */
  networkInPlace?(uid: number): Promise<boolean>;
  /** Disk usage alert of the sandbox (harness N-08), `null` below the threshold; absent: none. */
  alerteDisque?(uid: number, racine: string): Promise<string | null>;
  /** Reason for refusing a job launch, sandbox almost full (harness N-08), `null` below the threshold; absent: no refusal. */
  refusDisque?(uid: number, racine: string): Promise<string | null>;
}

/** Bounded wait for the alert after the command: beyond it, nothing this time (the measurement finishes and fills the cache). */
export const ATTENTE_ALERTE_MS = ATTENTE_DISQUE_MS;

const dernieresPurges = new Map<string, number>();

/** Purge of the tool logs started without waiting, at most once per interval and per account (shell and skill scripts); a failure is logged. */
export function purgerAuBesoin(
  a: Pick<AppuisShell, "purger">,
  uid: number,
  username: string,
): Promise<void> | null {
  const maintenant = Date.now();
  const avant = dernieresPurges.get(username);
  if (!a.purger || (avant !== undefined && maintenant - avant < reglagesPont.purgeIntervalleMs)) return null;
  dernieresPurges.set(username, maintenant);
  return a.purger(uid, username).catch((e: unknown) => warnThrottled("shell: disk purge", redactedCause(e)));
}

/** Forgets the dates of the last purges (tests). */
export function oublierPurges(): void {
  dernieresPurges.clear();
}

class ValeurRefusee extends Error {}

/** Head of a message (before `:`, ` —`, ` (`, a quote or the end of a sentence): where its data begins. */
const FIN_DE_TETE = /:|\s[—–]|\s\(|['"`«]|\.(?:\s|$)/u;

/** Stable code without data: head of the message in `[a-z0-9_]`, 40 at most. */
export function codeErreur(message: string): string {
  if (/codec can't encode|not encodable as UTF-8/u.test(message)) return "invalid_text";
  const head = (message.split(FIN_DE_TETE, 1)[0] ?? "").toLowerCase().replace(/[^a-z0-9]+/gu, "_");
  const code = trimEndChars(trimChars(head, "_").slice(0, 40), "_");
  return code || "shell_error";
}

/** `_err(msg, hint, **kw)` of shell_tools. */
export function errShell(message: string, hint = "", kw: Dict = {}): Dict {
  return err(codeErreur(message), message, { fix: hint || null, ...kw });
}

/** `_clip_marked`: bounded diagnostic field WITH a marker. */
export function clipMarked(s: unknown, cap = 2000): string {
  const t = typeof s === "string" ? s : "";
  if (t.length <= cap) return t;
  const gardee = safeSlice(t, 0, cap);
  return `${gardee}… [+${t.length - gardee.length} chars omitted]`;
}

/** `str.encode("utf-8")`: a text with a lone surrogate is refused, with the index (in UTF-16 units) of the first one. */
export function encoderStdin(s: string): Buffer {
  if (!s.isWellFormed())
    throw new Error(`stdin holds a lone surrogate at index ${s.search(/[\ud800-\udfff]/u)}`);
  return Buffer.from(s, "utf8");
}

/** `_rel_sandbox`: path relative to `/work`, without reading the disk. */
function relBac(chemin: string, racine: string, quoi = "path"): string {
  if (!chemin) throw new ValeurRefusee(`${quoi} required`);
  try {
    return lexicalRel(racine, chemin);
  } catch (e) {
    if (e instanceof SandboxPathError) throw new ValeurRefusee(`${quoi} outside sandbox`);
    throw e;
  }
}

/** `Espace.stat`: one entry; `kind: error` raised as `AgentError`. */
async function statUne(a: AppuisShell, username: string, racine: string, rel: string): Promise<Dict> {
  const e = (await a.stats(username, racine, [rel]))[0];
  if (e === undefined) throw new Error("list index out of range");
  if (e["kind"] === "error") throw new AgentError(textOf(e["error"]) || "io_error", textOf(e["message"]));
  return e;
}

/** `_resolve_cwd`: working directory relative to `/work`, checked by the agent. */
async function resoudreCwd(
  a: AppuisShell,
  cwd: string | null,
  racine: string,
  username: string,
): Promise<string> {
  if (!cwd) return "";
  const rel = relBac(cwd, racine, "cwd");
  let e: Dict;
  try {
    e = await statUne(a, username, racine, rel);
  } catch (ex) {
    if (estErreurAgent(ex) && ex.code === "outside_root") throw new ValeurRefusee("cwd outside sandbox");
    throw ex;
  }
  if (e["outside"] === true) throw new ValeurRefusee("cwd outside sandbox");
  if (e["kind"] !== "dir") throw new ValeurRefusee(`cwd not a directory: ${toContainer(rel)}`);
  return rel;
}

/** `execute_shell`: command passed as is to `bash -c` in the account's container; errors returned as an envelope, never thrown. */
export async function executeShell(
  args: ExecuteShellArguments,
  ctx: ContexteAppel,
  a: AppuisShell,
): Promise<Dict> {
  const username = getUsername(ctx);
  const sousAgent = lireSousAgent(ctx.meta?.["subagent"]);
  if (sousAgent !== null && args.background)
    return err(REFUS_FOND_SOUS_AGENT.code, REFUS_FOND_SOUS_AGENT.message, { fix: REFUS_FOND_SOUS_AGENT.fix });
  try {
    const sb = await a.racine(username);
    if (typeof args.command !== "string" || !args.command.trim())
      return errShell("empty_command", "Provide a command to run.");
    const cmdEcho = args.command.toWellFormed(); // lone surrogates would make the result unencodable
    if (args.command.length > MAX_COMMANDE)
      return errShell(
        `command too long (${args.command.length} characters, max ${MAX_COMMANDE})`,
        "Write the script to a file under /work, then run it (bash /work/script.sh).",
      );
    let workdir: string;
    try {
      workdir = await resoudreCwd(a, args.cwd, sb, username);
    } catch (e) {
      if (e instanceof ValeurRefusee) return errShell(e.message, "cwd must be inside your sandbox.");
      throw e;
    }
    let saveRel: string | null = null;
    if (args.save_stdout) {
      try {
        saveRel = relBac(args.save_stdout, sb);
      } catch (e) {
        if (e instanceof ValeurRefusee) return errShell(`bad save_stdout: ${e.message}`);
        throw e;
      }
    }
    const autoSpill = !args.save_stdout && !args.background ? spillFile("shell") : null;
    if (args.stdin && args.stdin_b64)
      return errShell("stdin_conflict", "Use either stdin (text) or stdin_b64 (bytes), not both.");
    let stdin: Buffer | null = null;
    if (args.stdin_b64) {
      stdin = b64Valide(args.stdin_b64);
      if (stdin === null) return errShell("stdin_b64_invalid", "stdin_b64 must be valid base64.");
    } else if (args.stdin) stdin = encoderStdin(args.stdin);
    const envExtra = Object.create(null) as Record<string, string>;
    envExtra["GIT_TERMINAL_PROMPT"] = "0";
    for (const [k, v] of Object.entries(args.env)) {
      if (k.length > 64 || v.length > 4000) return errShell("env_invalid", "Key<64 chars, value<4000 chars.");
      if (!CLE_ENV.test(k)) return errShell("env_key_invalid", `Key '${k}' must match [A-Z_][A-Z0-9_]*`);
      envExtra[k] = v;
    }
    for (const [k, v] of Object.entries(envShellSousAgent(sousAgent))) if (!(k in envExtra)) envExtra[k] = v;
    const plafond = sousAgent ? SHELL_SOUS_AGENT_DELAI_MAX_S : MAX_TIMEOUT_S;
    const timeout = Math.max(1, Math.min(args.timeout_sec || DEFAULT_TIMEOUT_S, plafond));
    let tokens: string[];
    let delai: number;
    let journalFond = "";
    if (args.background) {
      journalFond = `/work/.bg/bg-${logStamp()}.log`;
      const fond = args.strict
        ? WRAPPER_FOND.replace('bash -c "$1"', `bash ${BASH_STRICT.join(" ")} -c "$1"`)
        : WRAPPER_FOND;
      tokens = ["bash", "-c", fond, "bash", args.command, journalFond];
      delai = 15;
    } else {
      tokens = ["bash", ...(args.strict ? BASH_STRICT : []), "-c", args.command];
      delai = timeout;
    }
    const detache = args.on_timeout === "detach_and_wake" && !args.background && sousAgent === null;
    const live = readMetaField(ctx, "live_shell") === "1" && !args.background;
    const uid = await a.userIdFor(username);
    void purgerAuBesoin(a, uid, username);
    if (args.background && a.refusDisque) {
      const plein = await auPlus(a.refusDisque(uid, sb), ATTENTE_ALERTE_MS);
      if (plein) return refusDisque(plein);
    }
    const disque = !a.alerteDisque
      ? null
      : a.alerteDisque(uid, sb).catch((e: unknown) => {
          warnThrottled("shell: disk usage alert probe", redactedCause(e));
          return null;
        });
    const wc = args.background ? null : a.releve(uid || null, username, sb);
    await wc?.debut();
    let repli: string | null =
      sousAgent !== null && args.on_timeout === "detach_and_wake" && !args.background
        ? "not_available_here: a sub-agent cannot be woken, the command ran with on_timeout=kill."
        : null;
    if (detache) {
      const refusLocal =
        args.stdin || args.stdin_b64
          ? "stdin is not supported by jobs"
          : saveRel !== null
            ? "save_stdout is not supported by jobs"
            : null;
      const plein =
        refusLocal === null && a.jobs && a.refusDisque
          ? await auPlus(a.refusDisque(uid, sb), ATTENTE_ALERTE_MS)
          : null;
      if (plein) {
        await wc?.fin();
        return refusDisque(plein);
      }
      const issue =
        refusLocal !== null
          ? { repli: `invalid_argument: ${refusLocal}` }
          : a.jobs
            ? await executerDetache(
                {
                  command: args.command,
                  cwd: workdir,
                  env: envExtra,
                  strict: args.strict === true,
                  timeoutS: timeout,
                  maxOutput: DEFAULT_MAX_OUTPUT,
                },
                ctx,
                a.jobs,
              ).catch((e: unknown) => ({ repli: `sandbox_unavailable: ${failureText(e)}` }))
            : { repli: "not_available_here: shell_job is not available on this server (no job registry)." };
      if ("repli" in issue) repli = issue.repli;
      else {
        await wc?.fin();
        if (issue.termine) wc?.attacher(issue.resultat);
        const alerte = disque !== null ? await auPlus(disque, ATTENTE_ALERTE_MS) : null;
        if (alerte) issue.resultat["disk_warning"] = alerte;
        return issue.resultat;
      }
    }
    let result: Dict;
    try {
      result = await a.executer({
        tokens,
        workdirRel: workdir,
        sandboxRoot: sb,
        envExtra,
        timeoutS: delai,
        stdin,
        userId: uid,
        username,
        ctx,
        streamLive: live,
        saveStdoutRel: saveRel,
        ...spillOptions(autoSpill, a.plancherDebord()),
        ...(args.background ? {} : { signal: ctx.signal }),
      });
    } catch (e) {
      await wc?.fin();
      if (ctx.signal?.aborted) return { ...enveloppeAnnulee("execute_shell"), cmd: cmdEcho };
      return errShell(`executor unavailable: ${failureText(e)}`, REDEMARRER, { cmd: cmdEcho });
    }
    if (args.background) {
      const lignes = textOf(result["stdout"])
        .trim()
        .split(/\r\n|\r|\n/u);
      const pidLine = lignes.reverse().find((l) => /^[0-9]+$/u.test(l.trim()));
      const pid = pidLine === undefined ? null : Number(pidLine.trim());
      if (result["ok"] !== true || pid === null)
        return errShell("background_launch_failed", "Detached launch failed — read stderr.", {
          stderr: clipMarked(result["stderr"]),
          stdout: clipMarked(result["stdout"]),
        });
      const alerteFond = disque !== null ? await auPlus(disque, ATTENTE_ALERTE_MS) : null;
      const lance: Dict = {
        ok: true,
        background: true,
        pid,
        cmd: cmdEcho,
        log: journalFond,
        hint:
          `Detached process (pid ${pid}). Its output goes to ${journalFond}: read it with ` +
          `\`tail -n 50 ${journalFond}\`; stop it with \`kill ${pid}\`. ` +
          'Nothing wakes you when it ends: to be woken (exit, log line, port), use shell_job(action="start") ' +
          'or execute_shell(on_timeout="detach_and_wake") (no background=true).',
      };
      if (alerteFond) lance["disk_warning"] = alerteFond;
      return lance;
    }
    if (wc !== null) {
      await wc.fin();
      wc.attacher(result);
    }
    result["cmd"] = cmdEcho;
    noteSavedOutput(result, autoSpill, saveRel);
    const rc = result["returncode"];
    if (rc === 127 && !Object.hasOwn(result, "fix")) {
      result["fix"] = PYTHON_NU.test(args.command)
        ? "`python` does not exist in the container: use `python3` (or `pip3`)."
        : "Command not found (127). Check the name, or install it (`pip install --user …` / `npm install -g …`).";
    } else if (result["error"] === "timeout" && sousAgent !== null) {
      result["fix"] = `${textOf(result["hint"])} Killed after ${timeout}s. ${FIX_SOUS_AGENT}`.trim();
    } else if (result["error"] === "timeout") {
      result["fix"] = (
        textOf(result["hint"]) +
        ' For a server or a long-running process, use shell_job(action="start") instead (immediate return, ' +
        'woken when it ends, no polling), or retry with on_timeout="detach_and_wake": the command then ' +
        "keeps running past the timeout and wakes you when it exits."
      ).trim();
    }
    if (repli !== null) result["on_timeout_fallback"] = repli;
    if ((await a.networkInPlace?.(uid)) === false)
      result["network_warning"] = "The sandbox network is unavailable: ask the administrator.";
    const alerte = disque !== null ? await auPlus(disque, ATTENTE_ALERTE_MS) : null;
    if (alerte) result["disk_warning"] = alerte;
    return result;
  } catch (e) {
    return errShell(failureText(e));
  }
}

/** Callback to the core that carries the job routes (`CallbackClient`), otherwise `null`. */
function rappelJobs(rappel: unknown): PortRappelJobs | null {
  const r = rappel as Partial<PortRappelJobs> | null | undefined;
  const enabled = (rappel as { enabled?: unknown } | null | undefined)?.enabled !== false;
  return enabled &&
    r &&
    typeof r.registerJob === "function" &&
    typeof r.reportJobState === "function" &&
    typeof r.accountJobs === "function"
    ? (r as PortRappelJobs)
    : null;
}

/** Real anchors: the account's `/work`, space and readout by the agent (`Space.forUser`, `WorkChanges`), identity from the envelope, execution bridge, disk usage alert; `shell_job` if `rappel` reaches the core. */
export function appuisParDefaut(
  pont: PontExec,
  racine: (username: string) => Promise<string> = racineTravail,
  rappel: unknown = null,
): AppuisShell {
  const stats = async (username: string, _racine: string, rels: readonly string[]): Promise<Dict[]> =>
    (await Space.forUser(username)).stats(rels);
  const core = rappelJobs(rappel);
  return {
    racine,
    stats,
    userIdFor,
    ...(core
      ? {
          jobs: {
            racine,
            stats,
            userIdFor,
            bac: (uid, username) => pont.bac(uid, username),
            rappel: core,
            veilleur: veilleurJobs,
            auditer: (o) =>
              pont.auditer({
                userId: o.userId,
                username: o.username,
                kind: "tools.shell_job",
                code: masquerCommandeShell(o.command),
                executor: o.executor,
                extra: { job_id: o.jobId },
              }),
          },
        }
      : {}),
    releve: (uid, username) => {
      const wc = new WorkChanges(uid, username, "shell");
      return {
        debut: async () => void (await wc.enter()),
        fin: () => wc.leave(),
        attacher: (r) => wc.attach(r),
      };
    },
    executer: (o) => pont.runShell(o),
    plancherDebord,
    purger: (uid, username) => pont.purger(uid, username),
    networkInPlace,
    alerteDisque: (uid, rac) => alerteRemplissage(rappelQuota(rappel), uid, rac),
    refusDisque: (uid, rac) => refusRemplissage(rappelQuota(rappel), uid, rac),
  };
}

/** `shell_job` without a callback to the core (host with no `app_url` or token): stable refusal, launching nothing. */
async function shellJobIndisponible(): Promise<Dict> {
  return err("not_available_here", "shell_job is not available on this server (no job registry).", {
    fix: "Use execute_shell instead.",
  });
}

/** Disk usage guard of `shell_job(start)` on the sandbox of the jobs; without a measurement: none. */
function gardeJobs(a: AppuisShell, j: AppuisJobs): GardeDisque | null {
  if (!a.alerteDisque && !a.refusDisque) return null;
  return {
    lieu: async (username) => [await j.userIdFor(username), await j.racine(username)],
    alerte: async (uid, rac) => (a.alerteDisque ? a.alerteDisque(uid, rac) : null),
    refus: async (uid, rac) => (a.refusDisque ? a.refusDisque(uid, rac) : null),
  };
}

/** Tools of the `shell` family on their anchors. */
export function outilsShell(a: AppuisShell): ToolDefinition[] {
  const garde = a.jobs ? gardeJobs(a, a.jobs) : null;
  return [
    servedTool(executeShellTool, (v, ctx) => executeShell(v, ctx, a)),
    servedTool(shellJobTool, (v, ctx) => {
      const j = a.jobs;
      if (!j) return shellJobIndisponible();
      return sousGardeDisque(garde, ctx, v.action === "start" ? true : null, () => shellJob(v, ctx, j));
    }),
  ];
}

/** `shell` family of the host (`FabriqueNative` shape): bridge and spaces on the account's sandbox, callback to the core for the quota and the background jobs, host log. */
export function familleShell(o: {
  readonly rappel?: unknown;
  readonly journal?: Pick<Journal, "info" | "warn"> | null;
}): { famille: string; outils: readonly ToolDefinition[] } {
  const pont = new PontExec({ journal: o.journal ?? null });
  return { famille: "shell", outils: outilsShell(appuisParDefaut(pont, racineTravail, o.rappel ?? null)) };
}

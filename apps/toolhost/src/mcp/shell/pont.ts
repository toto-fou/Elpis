// SPDX-License-Identifier: MIT
/** apps/toolhost/src/mcp/shell/pont.ts — bridge from the tools to the account's container (llm_core/tools/_exec_bridge.py): sandbox and network profile of the account, execution, live output, full output saved in the sandbox, formatted result. */
import { closeSync, mkdtempSync, openSync, readSync, rmSync, unlinkSync, writeSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { bacDuCompte, erreurAgent, estErreurAgent } from "@elpis/sandbox";
import type { AgentBac, DonneesEnvoi, ExecResult, ExecOptions } from "@elpis/sandbox";
import { decoderRemplace, ACCOUNT_PATH, NPM_PREFIX } from "@elpis/sandbox";
import { fixedText, journalDe, safeSlice, UTF8, warnThrottled, within } from "@elpis/common";
import type { Dict, Journal } from "@elpis/common";
import {
  err,
  LIVE_KIND_SHELL,
  LIVE_LOGGER_SHELL,
  Heartbeat,
  liveNotify,
  readMetaField,
} from "@elpis/mcp-tools";
import type { ContexteAppel } from "@elpis/mcp-tools";
import { auditCodeExec, masquerArgv, toContainer } from "@elpis/security";

import type { AgentClient } from "../../files";
import { failureText } from "../agent-errors";
import { redactedCause } from "../../redacted-cause";

/** Bridge settings (changeable by the tests). */
export const reglagesPont = {
  fluxSeuil: 2048,
  fluxDelaiMs: 150,
  fluxPlafond: 65_536,
  fluxFermetureMs: 2_000,
  /** `SpooledTemporaryFile(max_size=4 << 20)`: beyond this, copy on the host's disk. */
  tamponMemoire: 4 << 20,
  /** Beyond this (per stream), the full copy is dropped: nothing is saved. */
  tamponMax: 256 << 20,
  /** Purge of `.tool-output/` and `.bg/`: age, volume, protected freshness, interval per account. */
  purgeAgeJours: 7,
  purgeMaxOctets: 200 * 1024 * 1024,
  purgeRecentS: 3600,
  purgeIntervalleMs: 3_600_000,
};

/** Purge script (sh of the container, in /work): the tool logs only (shell and skill outputs, detached runs), never a file a process holds open; `$1` days, `$2` bytes, `$3` seconds. */
export const SCRIPT_PURGE =
  'age=$(($1 * 86400)); max="$2"; recent="$3"; now=$(date +%s); base=$(pwd -P); ' +
  'ouverts=$(for f in /proc/[0-9]*/fd/*; do readlink "$f"; done 2>/dev/null | sort -u); ' +
  "liste=$(find .tool-output .bg -maxdepth 1 -type f -regextype posix-extended " +
  "-regex '[.](tool-output/(shell|skill)|bg/bg)-[0-9]+-[0-9a-f]{6}[.]log' -printf '%T@ %s %p\\n' 2>/dev/null | sort -n); " +
  "total=$(printf '%s\\n' \"$liste\" | awk 'NF == 3 { t += $2 } END { print t + 0 }'); " +
  'printf \'%s\\n\' "$liste" | while read -r t taille p; do [ -n "$p" ] || continue; t=${t%.*}; ' +
  'if [ $((now - t)) -gt "$age" ] || { [ "$total" -gt "$max" ] && [ $((now - t)) -gt "$recent" ]; }; then ' +
  'printf \'%s\\n\' "$ouverts" | grep -Fqx -- "$base/$p" && continue; ' +
  'rm -f -- "$p" && total=$((total - taille)); fi; done';

const MARQUE_STDERR = Buffer.from("\n--- STDERR ---\n");
/** Base environment of the tool's commands (`execute_shell`, background jobs). */
export const ENV_BASE: Readonly<Record<string, string>> = {
  PATH: ACCOUNT_PATH,
  HOME: "/work",
  LANG: "C.UTF-8",
  LC_ALL: "C.UTF-8",
  TZ: "UTC",
  PYTHONUSERBASE: "/work/.python-user",
  NPM_CONFIG_PREFIX: NPM_PREFIX,
  PIP_DISABLE_PIP_VERSION_CHECK: "1",
  PIP_BREAK_SYSTEM_PACKAGES: "1",
};

/** What the bridge asks of an account's sandbox (`UserSandbox`). */
export interface BacShell {
  readonly containerName: string;
  /** `P/work` mounted on `/work` (names only, never opened by the host). */
  readonly sandboxPath: string;
  readonly agent: AgentBac;
  exec(cmd: readonly string[], options?: ExecOptions): Promise<ExecResult>;
}

/** What the outputs saved in the container need of its agent. */
type AgentWriter = Pick<AgentClient, "write">;

/** Agent of the sandbox as the tools use it; `agent_unavailable` when the factory set up is not one. */
function agentWriter(bac: BacShell): AgentWriter {
  const a = bac.agent as unknown as Partial<AgentClient>;
  if (typeof a.stat !== "function" || typeof a.write !== "function" || typeof a.changesBegin !== "function")
    throw erreurAgent("agent_unavailable", "sandbox agent client without the tool calls");
  return a as AgentWriter;
}

/** Sandbox of a call: `bacDuCompte` of @elpis/sandbox, shared by the host's families; replaced by test doubles. */
type FabriqueBacShell = (uid: number, username: string) => Promise<BacShell>;

interface DependancesPont {
  readonly journal?: Pick<Journal, "info" | "warn"> | null;
  readonly bac?: FabriqueBacShell;
  readonly audit?: typeof auditCodeExec;
}

/** Output of an execution (`ExecResult`), as the formatting reads it. */
export type ResultatExec = Pick<
  ExecResult,
  "returncode" | "stdout" | "stderr" | "duration_s" | "timed_out" | "executor_tag"
>;

export interface OptionsShell {
  readonly tokens: readonly string[];
  /** `P/work` as the tool sees it (the sandbox computes it again: `racineTravail`). */
  readonly sandboxRoot: string;
  readonly workdirRel?: string;
  readonly envExtra: Readonly<Record<string, string>>;
  readonly timeoutS: number;
  readonly maxOutput: number;
  readonly stdin: Buffer | null;
  readonly userId: number;
  readonly username: string;
  readonly auditKind?: string;
  readonly ctx?: ContexteAppel | null;
  readonly saveStdoutRel?: string | null;
  readonly autoSpillRel?: string | null;
  readonly spillOverChars?: number | null;
  readonly streamLive?: boolean;
  /** Non-text stream replaced by a summary and always saved (`execute_shell`, harness N-18). */
  readonly resumerBinaire?: boolean;
  /** Abandoned call (Stop, cancellation or sub-agent timeout): the command is killed in the container; never set for a background launch, whose process must survive. */
  readonly signal?: AbortSignal;
}

/** Result of a command interrupted because its call was abandoned: the command may have acted before being killed. */
export function enveloppeAnnulee(outil: string): Dict {
  return err(
    "cancelled",
    `${outil} was canceled: its request was abandoned (turn stopped, sub-agent canceled or timed out) and the command was killed in the container. It may have acted partly before that.`,
    {
      fix: "Check the sandbox state (git status, the files it touches) before retrying; never assume the command did not run.",
    },
  );
}

/** Message of an error (`AgentError`: `code: message`). */
export function strErreur(e: unknown): string {
  if (estErreurAgent(e)) return e.message ? `${e.code}: ${e.message}` : e.code;
  return e instanceof Error ? e.message : String(e);
}

function sansAttente(p: Promise<unknown> | null | undefined): void {
  p?.catch((e: unknown) => warnThrottled("shell: unawaited call", redactedCause(e)));
}

/** `_ShellStreamBatcher`: output of an exec as `shell_output` notifications (2 KiB or 150 ms, 64 KiB in all), `done` always sent. */
export class FluxShell {
  private readonly ctx: ContexteAppel;
  private readonly callId: string | null;
  private readonly logToken: string | null;
  private enAttente: [string, string][] = [];
  private enAttenteChars = 0;
  private envoyes = 0;
  private seq = 0;
  private tronque = false;
  private minuterie: NodeJS.Timeout | null = null;
  private readonly envois: Promise<void>[] = [];
  private readonly decodeurs = {
    stdout: new TextDecoder("utf-8", { ignoreBOM: true }),
    stderr: new TextDecoder("utf-8", { ignoreBOM: true }),
  };

  constructor(ctx: ContexteAppel) {
    this.ctx = ctx;
    this.callId = readMetaField(ctx, "call_id");
    this.logToken = readMetaField(ctx, "log_token");
  }

  ajouter(flux: "stdout" | "stderr", data: Uint8Array): void {
    // A cut that rounded down by one unit leaves one unit of room: nothing may be glued after it.
    if (this.tronque) return;
    if (this.envoyes >= reglagesPont.fluxPlafond) {
      this.tronque = true;
      return;
    }
    let texte = this.decodeurs[flux].decode(data, { stream: true });
    if (!texte) return;
    const place = reglagesPont.fluxPlafond - this.envoyes - this.enAttenteChars;
    if (place <= 0) {
      this.tronque = true;
      return;
    }
    if (texte.length > place) {
      texte = safeSlice(texte, 0, place);
      this.tronque = true;
      if (!texte) return;
    }
    const n = texte.length;
    const der = this.enAttente.at(-1);
    if (der !== undefined && der[0] === flux) der[1] += texte;
    else this.enAttente.push([flux, texte]);
    this.enAttenteChars += n;
    if (this.enAttenteChars >= reglagesPont.fluxSeuil) this.vider();
    else if (this.minuterie === null)
      this.minuterie = setTimeout(() => this.vider(), reglagesPont.fluxDelaiMs);
  }

  private vider(): void {
    if (this.minuterie !== null) clearTimeout(this.minuterie);
    this.minuterie = null;
    if (this.enAttente.length === 0) return;
    const lot = this.enAttente;
    this.enAttente = [];
    this.enAttenteChars = 0;
    for (const [flux, texte] of lot) {
      this.seq++;
      this.envoyes += texte.length;
      this.notifier({ stream: flux, chunk: texte, seq: this.seq, done: false });
    }
  }

  private notifier(charge: Dict): void {
    const p: Dict = { ...charge };
    if (this.callId && !Object.hasOwn(p, "call_id")) p["call_id"] = this.callId;
    if (this.logToken && !Object.hasOwn(p, "log_token")) p["log_token"] = this.logToken;
    const envoi = liveNotify(this.ctx, LIVE_KIND_SHELL, p, { loggerName: LIVE_LOGGER_SHELL });
    if (envoi !== null)
      this.envois.push(
        envoi.catch((e: unknown) => warnThrottled("shell: live output notification", redactedCause(e))),
      );
  }

  /** Last batch then `done`; waits (2 s at most) for everything to be written before the tool result. */
  async fermer(o: { returncode: number; durationMs: number; timedOut: boolean }): Promise<void> {
    this.vider();
    this.seq++;
    this.notifier({
      done: true,
      seq: this.seq,
      returncode: o.returncode,
      duration_ms: o.durationMs,
      timed_out: o.timedOut,
      bytes_total: this.envoyes,
      live_truncated: this.tronque,
    });
    await within(Promise.all(this.envois), { ms: reglagesPont.fluxFermetureMs, late: () => undefined });
    this.envois.length = 0;
  }
}

/** Anonymous 0600 file of the host (`TemporaryFile`): its name is removed as soon as it is opened, nothing is left if the process dies. */
function fichierAnonyme(): number {
  const dossier = mkdtempSync(path.join(tmpdir(), "elpis-shell-"));
  try {
    const chemin = path.join(dossier, "sortie");
    const fd = openSync(chemin, "w+", 0o600);
    unlinkSync(chemin);
    return fd;
  } finally {
    rmSync(dossier, { recursive: true, force: true });
  }
}

function ecrireTout(fd: number, b: Buffer): void {
  for (let fait = 0; fait < b.length;) fait += writeSync(fd, b, fait, b.length - fait);
}

async function* lireFd(fd: number, taille: number): AsyncGenerator<Uint8Array> {
  const bloc = Buffer.alloc(1 << 20);
  for (let pos = 0; pos < taille;) {
    const n = readSync(fd, bloc, 0, Math.min(bloc.length, taille - pos), pos);
    if (n <= 0) return;
    pos += n;
    yield Buffer.from(bloc.subarray(0, n));
  }
}

/** `SpooledTemporaryFile`: bytes in memory, then in an anonymous file of the host; `echec` says why the copy was dropped. */
export class Tampon {
  private morceaux: Buffer[] = [];
  private fd: number | null = null;
  octets = 0;
  echec: string | null = null;

  /** Descriptor of the host's file (`null` as long as everything fits in memory). */
  get descripteur(): number | null {
    return this.fd;
  }

  ecrire(data: Uint8Array): void {
    if (this.echec !== null) return;
    const b = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
    if (this.octets + b.length > reglagesPont.tamponMax) {
      this.abandonner(`output larger than ${reglagesPont.tamponMax} bytes: not saved`);
      return;
    }
    try {
      if (this.fd === null && this.octets + b.length > reglagesPont.tamponMemoire) {
        this.fd = fichierAnonyme();
        for (const m of this.morceaux) ecrireTout(this.fd, m);
        this.morceaux = [];
      }
      if (this.fd !== null) ecrireTout(this.fd, b);
      else this.morceaux.push(Buffer.from(b));
      this.octets += b.length;
    } catch (e) {
      this.abandonner(`host spool: ${strErreur(e)}`);
    }
  }

  private abandonner(raison: string): void {
    this.fermer();
    this.echec = raison;
  }

  /** Appends the content of another buffer. */
  recopier(autre: Tampon): void {
    if (autre.echec !== null) {
      this.abandonner(autre.echec);
      return;
    }
    if (autre.fd === null) {
      for (const m of autre.morceaux) this.ecrire(m);
      return;
    }
    const bloc = Buffer.alloc(1 << 20);
    for (let pos = 0; pos < autre.octets;) {
      const n = readSync(autre.fd, bloc, 0, bloc.length, pos);
      if (n <= 0) break;
      this.ecrire(bloc.subarray(0, n));
      pos += n;
    }
  }

  /** Body to send to the agent: the bytes, or the anonymous file read in blocks (known size). */
  envoi(): DonneesEnvoi {
    if (this.fd !== null) return { flux: lireFd(this.fd, this.octets), taille: this.octets };
    return Buffer.concat(this.morceaux);
  }

  fermer(): void {
    if (this.fd !== null) closeSync(this.fd);
    this.fd = null;
    this.morceaux = [];
  }
}

/** `_format_result`: decoded outputs, TAIL kept beyond `maxOutput` (UTF-16 units), small fields first. */
export function formatResult(r: ResultatExec, cmd: unknown, maxOutput: number, cwd: string): Dict {
  let stdout = decoderRemplace(r.stdout);
  let stderr = decoderRemplace(r.stderr);
  let truncated = false;
  const couper = (s: string): string => {
    if (s.length <= maxOutput) return s;
    truncated = true;
    const queue = safeSlice(s, -maxOutput);
    return `...[TRUNCATED — ${s.length - queue.length} chars omitted, showing the tail]\n` + queue;
  };
  stdout = couper(stdout);
  stderr = couper(stderr);
  if (r.timed_out)
    return {
      ok: false,
      error: "timeout",
      hint: `Exceeded ${fixedText(r.duration_s, 1)}s.`,
      cmd,
      cwd,
      returncode: 124,
      duration_ms: Math.trunc(r.duration_s * 1000),
      executor: r.executor_tag,
      stdout,
      stderr,
    };
  return {
    ok: r.returncode === 0,
    cmd,
    cwd,
    returncode: r.returncode,
    truncated,
    duration_ms: Math.trunc(r.duration_s * 1000),
    executor: r.executor_tag,
    stdout,
    stderr,
  };
}

/** Saved output: head and tail injected, about 4 KB in all. */
export const APERCU_SAUVE = { tete: 1500, queue: 2500 };

/** Head and tail of `s` joined by the line "… N chars omitted …"; `null` if `s` fits in the budget. */
export function apercu(s: string, tete: number, queue: number): string | null {
  if (s.length <= tete + queue) return null;
  const debut = safeSlice(s, 0, tete);
  const fin = safeSlice(s, -queue);
  return `${debut}\n… ${s.length - debut.length - fin.length} chars omitted …\n${fin}`;
}

/** Saved streams replaced by their preview when it is shorter (stderr, if saved, has at least a quarter of the budget and what stdout does not use); true if one of them was. */
function apercuSauve(formatted: Dict, r: ResultatExec, stdoutSeul: boolean): boolean {
  const total = APERCU_SAUVE.tete + APERCU_SAUVE.queue;
  const out = decoderRemplace(r.stdout);
  const err = stdoutSeul ? "" : decoderRemplace(r.stderr);
  const partOut = Math.min(out.length, total - Math.min(err.length, Math.floor(total / 4)));
  const partErr = stdoutSeul ? 0 : total - partOut;
  const budgets: [string, string, number][] = [["stdout", out, stdoutSeul ? total : partOut]];
  if (!stdoutSeul) budgets.push(["stderr", err, partErr]);
  let fait = false;
  for (const [flux, texte, budget] of budgets) {
    const tete = Math.floor((budget * APERCU_SAUVE.tete) / total);
    const court = apercu(texte, tete, budget - tete);
    if (court === null || court.length >= String(formatted[flux] ?? "").length) continue;
    formatted[flux] = court;
    fait = true;
  }
  if (fait) formatted["truncated"] = true;
  return fait;
}

/** Bytes of a binary output shown in hexadecimal (like `read_file`). */
const APERCU_BINAIRE = 512;
const ECHANTILLON_BINAIRE = 8192;
/** Control characters allowed in a text: bell, backspace, tabs, line endings, form feed, ESC (ANSI colors). */
const CONTROLES_TEXTE = new Set([7, 8, 9, 10, 11, 12, 13, 27]);

/** Share of suspicious characters (NUL and other non-text controls, DEL, invalid UTF-8 bytes) in `octets`. */
export function partNonTexte(octets: Uint8Array): number {
  let n = 0;
  let suspects = 0;
  for (const c of UTF8.lenient.decode(octets)) {
    const u = c.codePointAt(0) ?? 0;
    n++;
    if (u === 0xfffd || u === 127 || (u < 32 && !CONTROLES_TEXTE.has(u))) suspects++;
  }
  return n ? suspects / n : 0;
}

/** Non-text output: at least 30% of suspicious characters in its first 8 or its last 8 KiB. */
export function sortieBinaire(octets: Uint8Array): boolean {
  if (!octets.length) return false;
  const parts =
    octets.length <= 2 * ECHANTILLON_BINAIRE
      ? [octets]
      : [octets.subarray(0, ECHANTILLON_BINAIRE), octets.subarray(octets.length - ECHANTILLON_BINAIRE)];
  return parts.some((p) => partNonTexte(p) >= 0.3);
}

interface FluxBinaire {
  readonly flux: "stdout" | "stderr";
  readonly octets: number;
  readonly tete: Uint8Array;
}

/** Full size of a stream: its copy by the tool if it is complete, otherwise its capture. */
function tailleFlux(t: Tampon | null, capture: Buffer): number {
  const c = copieUtile(t, capture);
  return c !== null && c.echec === null ? c.octets : capture.length;
}

/** Non-text streams of an execution, with their full size. */
function fluxBinaires(r: ResultatExec, copies: { out: Tampon | null; err: Tampon | null }): FluxBinaire[] {
  const vus: FluxBinaire[] = [];
  for (const [flux, capture, copie] of [
    ["stdout", r.stdout, copies.out],
    ["stderr", r.stderr, copies.err],
  ] as const)
    if (sortieBinaire(capture))
      vus.push({ flux, octets: tailleFlux(copie, capture), tete: capture.subarray(0, APERCU_BINAIRE) });
  return vus;
}

/** Binary streams replaced by a summary (size, hexdump of the head) and a `hint` to the saved file or `save_stdout`. */
function resumerBinaires(
  formatted: Dict,
  binaires: readonly FluxBinaire[],
  sauve: { stdout: string | null; stderr: string | null; offsetStderr: number },
): void {
  const phrases: string[] = [];
  for (const b of binaires) {
    formatted[b.flux] = `[binary output: ${b.octets} bytes, not shown]`;
    formatted[`${b.flux}_binary`] = true;
    formatted[`${b.flux}_bytes`] = b.octets;
    formatted[`${b.flux}_preview_hex`] = Buffer.from(b.tete).toString("hex");
    const ou = sauve[b.flux];
    const offset = b.flux === "stderr" ? sauve.offsetStderr : 0;
    phrases.push(
      `${b.flux} is binary (${b.octets} bytes): not shown, ${b.flux}_preview_hex is a hexdump of its first ` +
        `${b.tete.length} bytes.` +
        (ou !== null
          ? ` It was saved to ${ou}${offset ? ` from byte ${offset}` : ""}: read a byte range there (xxd, od, base64).`
          : ` To get the bytes, re-run with ${b.flux === "stdout" ? 'save_stdout="out.bin" (or > out.bin)' : "2> err.bin"} ` +
            "and read a byte range there, or pipe them through xxd, od or base64."),
    );
  }
  const avant = typeof formatted["hint"] === "string" ? `${formatted["hint"]} ` : "";
  formatted["hint"] = avant + phrases.join(" ");
  formatted["truncated"] = true;
}

/** `_got`: the full copy, unless the executor copied nothing while its capture is not empty. */
function copieUtile(t: Tampon | null, capture: Buffer): Tampon | null {
  return t !== null && (t.octets > 0 || capture.length === 0) ? t : null;
}

/** `_save_outputs`: `save_stdout` or automatic spill (stdout, then stderr after a marker) from the full copies; true if a file was requested. */
export async function saveOutputs(
  formatted: Dict,
  r: ResultatExec,
  agent: () => AgentWriter,
  o: { saveStdoutRel: string | null; autoSpillRel: string | null; spillOverChars: number | null },
  copies: { out: Tampon | null; err: Tampon | null },
): Promise<boolean> {
  const out = copieUtile(copies.out, r.stdout);
  const err = out !== null ? copieUtile(copies.err, r.stderr) : null;
  const ecrire = (rel: string, data: DonneesEnvoi): Promise<Dict> =>
    agent().write(rel, data, { parents: true });
  if (o.saveStdoutRel !== null) {
    if (out?.echec) {
      formatted["save_error"] = safeSlice(out.echec, 0, 200);
      return true;
    }
    try {
      const n = out !== null ? out.octets : r.stdout.length;
      await ecrire(o.saveStdoutRel, out !== null ? out.envoi() : r.stdout);
      formatted["saved_bytes"] = n;
    } catch (e) {
      formatted["save_error"] = safeSlice(failureText(e), 0, 200);
    }
    return true;
  }
  const nOut = out !== null ? out.octets : r.stdout.length;
  const nErr = err !== null ? err.octets : r.stderr.length;
  if (
    o.autoSpillRel !== null &&
    (formatted["truncated"] === true || (o.spillOverChars !== null && nOut + nErr > o.spillOverChars))
  ) {
    const abandon = out?.echec ?? err?.echec ?? null;
    if (abandon !== null) {
      formatted["save_error"] = safeSlice(abandon, 0, 200);
      return true;
    }
    try {
      let n: number;
      if (out !== null) {
        if (nErr) {
          out.ecrire(MARQUE_STDERR);
          if (err !== null) out.recopier(err);
          else out.ecrire(r.stderr);
        }
        n = out.octets;
        await ecrire(o.autoSpillRel, out.envoi());
      } else {
        const complet = r.stderr.length ? Buffer.concat([r.stdout, MARQUE_STDERR, r.stderr]) : r.stdout;
        n = complet.length;
        await ecrire(o.autoSpillRel, complet);
      }
      formatted["saved_bytes"] = n;
      formatted["auto_saved"] = true;
    } catch (e) {
      formatted["save_error"] = safeSlice(failureText(e), 0, 200);
    }
    return true;
  }
  return false;
}

/** Bridge of the sandbox families (shell, skill_run): one per host, ports set by the composition. */
export class PontExec {
  private readonly journal: Pick<Journal, "info" | "warn">;
  private readonly fabrique: FabriqueBacShell;
  private readonly audit: typeof auditCodeExec;

  constructor(dep: DependancesPont = {}) {
    this.journal = dep.journal ?? journalDe("uvicorn.error");
    this.fabrique = dep.bac ?? bacDuCompte;
    this.audit = dep.audit ?? auditCodeExec;
  }

  /** Best-effort purge of the tool logs in the account's container (`SCRIPT_PURGE`); a failure throws. */
  async purger(uid: number, username: string): Promise<void> {
    const sb = await this.bac(uid, username);
    await sb.exec(
      [
        "sh",
        "-c",
        SCRIPT_PURGE,
        "purge",
        String(reglagesPont.purgeAgeJours),
        String(reglagesPont.purgeMaxOctets),
        String(reglagesPont.purgeRecentS),
      ],
      { workdirInContainer: "/work", timeoutS: 30 },
    );
  }

  /** The same sandbox as the space of the other families. */
  bac(uid: number, username: string): Promise<BacShell> {
    return this.fabrique(uid, username);
  }

  /** Execution put on record (`auditCodeExec`): category `kind`, command already masked, container. */
  auditer(o: {
    userId: number;
    username: string;
    kind: string;
    code: string;
    executor: string;
    extra?: Record<string, unknown>;
  }): void {
    this.audit({
      userId: o.userId,
      username: o.username,
      kind: o.kind,
      code: o.code,
      pipelineId: null,
      runId: `tool-${o.username}`,
      nodeId: o.kind,
      executor: o.executor,
      extra: o.extra ?? null,
    });
  }

  /** `run_shell_via_executor`: execution in the container (always through Docker), live output if requested, full output saved, formatted result; an infrastructure failure throws. */
  async runShell(o: OptionsShell): Promise<Dict> {
    const ctx = o.ctx ?? null;
    const sb = await this.bac(o.userId, o.username);
    const apercu = o.tokens.slice(0, 4).join(" ");
    // Log and audit never keep a secret typed on the command line, nor its fingerprint (guessable offline).
    const argv = masquerArgv(o.tokens);
    this.journal.info(
      `[bridge] execute_shell user=${JSON.stringify(o.username)} user_id=${o.userId} tokens=${JSON.stringify(argv.slice(0, 3))} ` +
        `→ docker exec ${sb.containerName}`,
    );
    sansAttente(ctx?.info(`shell → ${sb.containerName}: ${apercu}`));
    sansAttente(ctx?.reportProgress(0.0, 1.0, `running: ${apercu}`));
    const env = Object.assign(Object.create(null) as Record<string, string>, ENV_BASE);
    for (const [k, v] of Object.entries(o.envExtra)) if (v !== null && v !== undefined) env[k] = String(v);
    this.auditer({
      userId: o.userId,
      username: o.username,
      kind: o.auditKind ?? "tools.shell",
      code: argv.join(" "),
      executor: sb.containerName,
      extra: { cmd_argv: argv },
    });
    const flux = o.streamLive && ctx !== null ? new FluxShell(ctx) : null;
    const saveRel = o.saveStdoutRel ?? null;
    const spillRel = o.autoSpillRel ?? null;
    const copieOut = saveRel !== null || spillRel !== null ? new Tampon() : null;
    const copieErr = copieOut !== null && saveRel === null ? new Tampon() : null;
    const surMorceau = (nom: "stdout" | "stderr", data: Buffer): void => {
      flux?.ajouter(nom, data);
      if (nom === "stdout") copieOut?.ecrire(data);
      else copieErr?.ecrire(data);
    };
    try {
      return await this.executer(sb, o, env, flux, surMorceau, { out: copieOut, err: copieErr });
    } finally {
      copieOut?.fermer();
      copieErr?.fermer();
    }
  }

  /** Execution, end of the live stream and of the notifications, formatting then saving of the outputs. */
  private async executer(
    sb: BacShell,
    o: OptionsShell,
    env: Readonly<Record<string, string>>,
    flux: FluxShell | null,
    surMorceau: (nom: "stdout" | "stderr", data: Buffer) => void,
    copies: { out: Tampon | null; err: Tampon | null },
  ): Promise<Dict> {
    const ctx = o.ctx ?? null;
    const t0 = performance.now();
    const battement = ctx !== null ? new Heartbeat(ctx).start() : null;
    let r: ExecResult;
    try {
      r = await sb.exec(o.tokens, {
        workdirInContainer: toContainer(o.workdirRel ?? ""),
        env,
        ...(o.stdin !== null ? { stdin: o.stdin } : {}),
        timeoutS: o.timeoutS,
        ...(flux !== null || copies.out !== null ? { onChunk: surMorceau } : {}),
        ...(o.signal !== undefined ? { signal: o.signal } : {}),
      });
    } catch (e) {
      battement?.stop();
      if (flux !== null)
        await flux.fermer({
          returncode: -1,
          durationMs: Math.trunc(performance.now() - t0),
          timedOut: false,
        });
      throw e;
    }
    battement?.stop();
    const ecoule = Math.trunc(performance.now() - t0);
    if (flux !== null)
      await flux.fermer({ returncode: r.returncode, durationMs: ecoule, timedOut: r.timed_out });
    sansAttente(ctx?.reportProgress(1.0, 1.0, `done in ${ecoule} ms (rc=${r.returncode})`));
    if (r.returncode !== 0) sansAttente(ctx?.warning(`shell exited rc=${r.returncode} after ${ecoule} ms`));
    const formatted = formatResult(r, [...o.tokens], o.maxOutput, toContainer(o.workdirRel ?? ""));
    const binaires = o.resumerBinaire ? fluxBinaires(r, copies) : [];
    const nOut = tailleFlux(copies.out, r.stdout);
    const saveRel = o.saveStdoutRel ?? null;
    const spillRel = o.autoSpillRel ?? null;
    await saveOutputs(
      formatted,
      r,
      () => agentWriter(sb),
      {
        saveStdoutRel: saveRel,
        autoSpillRel: spillRel,
        spillOverChars: binaires.length ? 0 : (o.spillOverChars ?? null),
      },
      copies,
    );
    const sauve = formatted["saved_bytes"] !== undefined && formatted["save_error"] === undefined;
    if (binaires.length) {
      const spill = sauve && saveRel === null && spillRel !== null ? toContainer(spillRel) : null;
      resumerBinaires(formatted, binaires, {
        stdout: sauve && saveRel !== null ? toContainer(saveRel) : spill,
        stderr: spill,
        offsetStderr: nOut + MARQUE_STDERR.length,
      });
    }
    if (sauve && apercuSauve(formatted, r, saveRel !== null)) formatted["apercu"] = true;
    return formatted;
  }
}

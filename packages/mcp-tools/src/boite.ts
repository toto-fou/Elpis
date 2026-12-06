// SPDX-License-Identifier: MIT
/** packages/mcp-tools/src/boite.ts — boîte à outils commune des familles (llm_core/tools/_toolkit.py) : enveloppes, coupes, tolérance d'entrée, identité, battement. */
import {
  fixedText,
  casefoldPy,
  estDict,
  matchesWildcard,
  parseStoredJson,
  safeSlice,
  trimChars,
  warnThrottled,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import { envFloat, envInt, safeSandboxName } from "@elpis/config";
import { metaText } from "@elpis/mcp";

import { getAccessToken } from "./contexte";
import type { ContexteAppel } from "./contexte";
import { jsonText } from "./json-text";

/** `TOOL_TEXT_BUDGET`: characters a tool text keeps (at least 1; unset or unreadable: 6000, with a warning when unreadable). */
const TEXT_BUDGET = Math.max(1, envInt(process.env, "TOOL_TEXT_BUDGET") ?? 6000);

export function ok(champs: Dict = {}): Dict {
  return { ok: true, ...champs };
}

export interface OptionsErr {
  fix?: string | null;
  next_action?: string | null;
  retryable?: boolean;
  [contexte: string]: unknown;
}

let surchargesErreurs: ((code: string) => unknown) | null = null;

/** Labels `errors.<code>` of context_config.json (message and fix), as the shared schema reads them. */
export function brancherSurchargesErreurs(f: ((code: string) => unknown) | null): void {
  surchargesErreurs = f;
}

/** Échec qui dit au modèle comment se rattraper : code stable, message, correctif, suite, contexte structuré. */
export function err(code: string, message: string, options: OptionsErr = {}): Dict {
  const { fix, next_action: suite, retryable, ...contexte } = options;
  const e: Dict = { ok: false, error: code, message };
  if (fix) e["fix"] = fix;
  if (suite) e["next_action"] = suite;
  if (retryable) e["retryable"] = true;
  for (const [k, v] of Object.entries(contexte)) e[k] = v;
  try {
    const ov = surchargesErreurs?.(code);
    if (estDict(ov)) {
      for (const champ of ["message", "fix"] as const) {
        const v = ov[champ];
        if (typeof v === "string") {
          if (v !== "") e[champ] = v;
        } else if (v !== undefined && v !== null)
          warnThrottled(
            `[mcp] error text override ${code}.${champ} is not text, original text kept`,
            new Error(champ),
          );
      }
    }
  } catch (e) {
    warnThrottled("[mcp] error text override failed, original text kept", e);
  }
  return e;
}

/** Cuts a text in UTF-16 units, never inside a surrogate pair, and says how much was left out. */
export function clipText(
  full: string,
  maxChars: number | null = null,
  options: { label?: string } = {},
): string {
  const limite = maxChars ?? TEXT_BUDGET;
  if (full.length <= limite) return full;
  const kept = safeSlice(full, 0, limite);
  return (
    kept +
    `\n…[${options.label ?? "content"} truncated: ${full.length - kept.length} characters omitted out of ` +
    `${full.length} — narrow the query (range, filter) to see the rest]`
  );
}

const PAIRES_GUILLEMETS: readonly (readonly [string, string])[] = [
  ['"', '"'],
  ["'", "'"],
  ["“", "”"],
  ["‘", "’"],
];

/** Text of a tool value without the quotes a model adds (nested and typographic layers too): a number, long integer or boolean in its JS spelling, a list or an object as JSON. */
export function unquote(s: unknown): string {
  if (s === null || s === undefined) return "";
  let t = (typeof s === "string" ? s : typeof s === "object" ? jsonText(s) : String(s)).trim();
  let change = true;
  while (change && t.length >= 2) {
    change = false;
    for (const [a, b] of PAIRES_GUILLEMETS) {
      if (t.startsWith(a) && t.endsWith(b)) {
        t = t.slice(a.length, t.length - b.length).trim();
        change = true;
        break;
      }
    }
  }
  return t;
}

export function asStr(v: unknown, defaut = ""): string {
  return v === null || v === undefined ? defaut : unquote(v);
}

/** Liste réelle telle quelle, liste JSON en texte décodée, scalaire enveloppé. */
export function asList(v: unknown): unknown[] {
  if (v === null || v === undefined) return [];
  if (Array.isArray(v)) return v;
  if (typeof v === "string") {
    const s = v.trim();
    if (s.startsWith("[") && s.endsWith("]")) {
      try {
        const lu: unknown = parseStoredJson(s);
        if (Array.isArray(lu)) return lu;
      } catch (e) {
        if (!(e instanceof SyntaxError)) throw e;
      }
    }
    return s ? [v] : [];
  }
  return [v];
}

export function safeUsername(username: string | null | undefined): string {
  return safeSandboxName(username);
}

function safeChatId(chatId: string): string {
  return chatId.replace(/[^A-Za-z0-9_-]/gu, "") || "default";
}

/** `ctx.request_context.meta[field]` as text, `null` when missing or empty. */
export function readMetaField(
  ctx: Pick<ContexteAppel, "meta"> | null | undefined,
  champ: string,
): string | null {
  return metaText(ctx?.meta, champ);
}

/** Account bound to the Bearer token of an external client; `null` without authentication and for the service token. */
export function tokenIdentity(): string | null {
  const jeton = getAccessToken();
  if (jeton === null) return null;
  if (jeton.claims.trusted_meta === true) return null;
  const u =
    jeton.claims.username !== undefined && jeton.claims.username !== ""
      ? jeton.claims.username
      : jeton.client_id;
  return u === "" ? null : u;
}

/** Jeton client, puis `_meta.username` (client de confiance), puis l'argument hérité, puis `guest`. */
export function getUsername(ctx: Pick<ContexteAppel, "meta"> | null | undefined, repli = "guest"): string {
  const tid = tokenIdentity();
  if (tid) return safeUsername(tid);
  const v = readMetaField(ctx, "username");
  return safeUsername(v ?? repli);
}

export function getChatId(ctx: Pick<ContexteAppel, "meta"> | null | undefined, repli = "default"): string {
  return safeChatId(readMetaField(ctx, "chat_id") ?? repli);
}

export const LIVE_LOGGER_SHELL = "elpis.shell";
export const LIVE_LOGGER_HEARTBEAT = "elpis.heartbeat";
export const LIVE_KIND_SHELL = "shell_output";
export const LIVE_KIND_HEARTBEAT = "heartbeat";

/** `ELPIS_TOOL_HEARTBEAT_S`: seconds between beats; set to the empty text it is 0 (no beat); unset or unreadable: 15. */
function battementEnv(): number {
  if (process.env["ELPIS_TOOL_HEARTBEAT_S"] === "") return 0;
  return envFloat(process.env, "ELPIS_TOOL_HEARTBEAT_S") ?? 15;
}

export const HEARTBEAT_S = battementEnv();

/** Notification de journal structurée (`extra.kind`) : la promesse d'envoi, `null` sans contexte. */
export function liveNotify(
  ctx: ContexteAppel | null | undefined,
  kind: string,
  payload: Dict,
  options: { loggerName: string },
): Promise<void> | null {
  if (!ctx) return null;
  return ctx.log(kind, { level: "info", loggerName: options.loggerName, extra: { kind, ...payload } });
}

/** Battement périodique pendant un outil long : garde vivant le flux d'un `tools/call` silencieux. */
export class Heartbeat {
  ticks = 0;
  private readonly ctx: ContexteAppel | null;
  private readonly intervalle: number;
  private readonly t0 = performance.now();
  private readonly callId: string | null;
  private readonly logToken: string | null;
  private minuterie: ReturnType<typeof setInterval> | null = null;

  constructor(ctx: ContexteAppel | null, options: { intervalS?: number | null } = {}) {
    this.ctx = ctx;
    this.intervalle = options.intervalS ?? HEARTBEAT_S;
    this.callId = ctx ? readMetaField(ctx, "call_id") : null;
    this.logToken = ctx ? readMetaField(ctx, "log_token") : null;
  }

  private charge(): Dict {
    const p: Dict = { elapsed_s: Number(fixedText((performance.now() - this.t0) / 1000, 1)) };
    if (this.callId) p["call_id"] = this.callId;
    if (this.logToken) p["log_token"] = this.logToken;
    return p;
  }

  tick(): void {
    const envoi = liveNotify(this.ctx, LIVE_KIND_HEARTBEAT, this.charge(), {
      loggerName: LIVE_LOGGER_HEARTBEAT,
    });
    if (envoi === null) return;
    envoi.catch((e: unknown) => warnThrottled("[mcp] heartbeat notification failed", e));
    this.ticks++;
  }

  start(): this {
    if (this.ctx === null || this.intervalle <= 0 || this.minuterie !== null) return this;
    this.minuterie = setInterval(() => this.tick(), this.intervalle * 1000);
    this.minuterie.unref();
    return this;
  }

  stop(): void {
    if (this.minuterie !== null) clearInterval(this.minuterie);
    this.minuterie = null;
  }

  /** `with Heartbeat(ctx): …` */
  async avec<T>(fn: () => Promise<T>): Promise<T> {
    this.start();
    try {
      return await fn();
    } finally {
      this.stop();
    }
  }
}

/** Glob d'un chemin relatif POSIX : sans `/` sur le nom à toute profondeur, sinon segment par segment avec `**`. */
export function globMatch(rel: string, motif: string): boolean {
  if (!motif) return true;
  let pat = motif.trim();
  while (pat.startsWith("./")) pat = pat.slice(2);
  if (!pat.includes("/"))
    return matchesWildcard(rel.slice(rel.lastIndexOf("/") + 1), pat) || matchesWildcard(rel, pat);
  const psegs = trimChars(pat, "/")
    .split("/")
    .filter((s) => s !== "");
  const rsegs = rel.split("/").filter((s) => s !== "");
  const memo = new Map<string, boolean>();
  const m = (i: number, j: number): boolean => {
    const cle = `${i},${j}`;
    const deja = memo.get(cle);
    if (deja !== undefined) return deja;
    let r: boolean;
    if (i === psegs.length) r = j === rsegs.length;
    else if (psegs[i] === "**") {
      r = false;
      for (let k = j; k <= rsegs.length && !r; k++) r = m(i + 1, k);
    } else r = j < rsegs.length && matchesWildcard(rsegs[j] ?? "", psegs[i] ?? "") && m(i + 1, j + 1);
    memo.set(cle, r);
    return r;
  };
  return m(0, 0);
}

/** Accent- and case-insensitive form of a name: compatibility decomposition, nonspacing marks dropped, full case folding. */
export function foldConfusable(s: string): string {
  return casefoldPy(s.normalize("NFKD").replace(/\p{Mn}/gu, ""));
}

/** Avertissement pour des paires `(existant, nouveau)`, `null` sans paire. */
export function twinMessage(jumeaux: readonly (readonly [string, string])[]): string | null {
  if (jumeaux.length === 0) return null;
  const paires = jumeaux
    .slice(0, 3)
    .map(([ancien, nouveau]) => `'${nouveau}' ≈ existing '${ancien}'`)
    .join("; ");
  return (
    `Probable unicode twin: ${paires} — the names differ only by accents ` +
    `or case. On accent/case-insensitive filesystems they are the SAME ` +
    `path. Double-check you are not creating a duplicate of the ` +
    `existing file/folder.`
  );
}

// SPDX-License-Identifier: MIT
/** apps/core/src/loop/execution-outils.ts — exécution d'un lot d'appels d'outils : série pour les mutants, parallèle borné sinon (appels consécutifs d'un outil à borne propre ensemble, à cette seule borne, hors LLAMA_TOOL_PARALLELISM), progression et journaux, télémétrie, aucun frère orphelin. */
import {
  bestEffort,
  CancelledError,
  estDict,
  estErreurAnnulation,
  parseJsonLongInts,
  warnThrottled,
  safeSlice,
  stringifyExactInts,
} from "@elpis/common";
import type { SousAgent } from "@elpis/security";
import type { Dict } from "@elpis/common";

import { LLAMA_TOOL_PARALLELISM } from "../llm/constantes";
import { journal } from "../journal";
import { isJsonReadError } from "./json-errors";
import type { ContexteParent, ShowImage } from "../tools/catalogue";
import { categorize } from "../tools/categories";
import { flattenExceptionMessage } from "../tools/mcp/clients";
import { toolTraits } from "../tools/traits";
import { emit } from "./evenements";
import type { SurEvenement } from "./evenements";
import type { PreparedCall } from "./prepared-call";
import { executionEnCours, logMetric } from "./ports";
import { watchToolCall } from "./surveillance";

const log = journal("boucle.execution-outils");

const TELEMETRY_WAIT_S = 0.25;

export interface Progression {
  progress: number;
  total?: number | undefined;
  message?: string | undefined;
}

export interface RappelsOutil {
  meta?: Dict | null;
  /** Id de l'appel du modèle : les `task_step` d'un sous-agent le portent. */
  callId?: string | null;
  /** Périmètre du sous-agent qui appelle : son échéance souple borne l'appel. */
  sousAgent?: SousAgent | null;
  /** Conclusion demandée par le parent du sous-agent : elle coupe l'appel comme l'échéance souple. */
  conclure?: AbortSignal | null;
  /** Contexte du run appelant, transmis à l'outil intégré `task` (héritage `inherit`). */
  parent?: (() => ContexteParent) | null;
  onProgress?: ((p: Progression) => void | Promise<void>) | null;
  onLog?: ((params: Dict) => void | Promise<void>) | null;
  /** Un outil intégré y enregistre le résultat à rendre si le tour est annulé pendant l'appel (cf. `AppelIntegre`). */
  rendreSiAnnule?: ((fournir: () => string | null) => void) | null;
  /** Shows an image to the model after the round's results (cf. `AppelIntegre`). */
  show?: ShowImage | null;
  signal?: AbortSignal | undefined;
}

type ExecuteSingle = (toolName: string, finalArgs: Dict, o: RappelsOutil) => Promise<unknown>;

/** UTF-8 bytes of a text (a lone surrogate counts as the three bytes of U+FFFD). */
const octetsUtf8 = (s: string): number => Buffer.byteLength(s, "utf8");

/** A thrown value is an `Error`: anything else is wrapped, its original kept as `cause`. */
function enErreur(e: unknown): Error {
  return e instanceof Error ? e : new Error("non-error value thrown by a tool", { cause: e });
}

/** The todo list of a `todowrite` result, its long integers kept; `null` for a result that holds none or that `parseJsonLongInts` cannot read exactly (the model reads it as written). */
function todoList(r: string): Dict | null {
  let charge: unknown;
  try {
    charge = parseJsonLongInts(r);
  } catch (e) {
    if (!(isJsonReadError(e) || e instanceof RangeError)) throw e;
    return null;
  }
  return estDict(charge) && Array.isArray(charge["todos"]) ? charge : null;
}

function chargerDict(texte: string): Dict | null {
  try {
    const v: unknown = JSON.parse(texte);
    return estDict(v) ? v : null;
  } catch (e) {
    if (!isJsonReadError(e)) throw e;
    return null;
  }
}

/** Statut d'un appel pour `tool_call_metrics` : `blocked`, `timeout`, `error` ou `success`. */
export function callStatus(p: Pick<PreparedCall, "args_error">, result: string, status: string): string {
  if (p.args_error) return "blocked";
  if (status !== "error") return "success";
  if (safeSlice(result, 0, 200).includes('"timeout"')) {
    const d = chargerDict(result);
    if (d !== null && d["error"] === "timeout") return "timeout";
  }
  return "error";
}

/** Code de sortie d'une commande (`returncode` du résultat), sinon `null`. */
export function exitCode(result: string): number | null {
  if (!result.includes('"returncode"')) return null;
  const rc = chargerDict(result)?.["returncode"];
  return typeof rc === "number" && Number.isInteger(rc) ? rc : null;
}

const CLES_SHELL = [
  "stream",
  "seq",
  "done",
  "returncode",
  "duration_ms",
  "timed_out",
  "bytes_total",
  "live_truncated",
];

/** Événement `shell_output` d'une charge de sortie en direct (`call_id` : seul discriminant de deux shells parallèles). */
function evenementShell(nom: string, callId: string, charge: Dict): Dict {
  const ev: Dict = { type: "shell_output", name: nom, call_id: callId };
  for (const k of CLES_SHELL) if (Object.hasOwn(charge, k)) ev[k] = charge[k];
  if (typeof charge["chunk"] === "string") ev["chunk"] = safeSlice(charge["chunk"], 0, 8192);
  return ev;
}

/** Notification de journal MCP : battement tu, sortie de shell en direct, sinon `tool_log`. */
async function relayerJournal(
  onEvent: SurEvenement,
  nom: string,
  callId: string,
  params: Dict,
): Promise<void> {
  const level = typeof params["level"] === "string" && params["level"] ? params["level"] : "info";
  const loggerName = typeof params["logger"] === "string" ? params["logger"] : "";
  let data = params["data"];
  const extra = estDict(data) ? data["extra"] : undefined;
  if (estDict(extra) && extra["kind"] === "heartbeat") return;
  if (estDict(extra) && extra["kind"] === "shell_output") {
    await emit(onEvent, evenementShell(nom, callId, extra));
    return;
  }
  if (estDict(data) && Object.hasOwn(data, "msg")) data = data["msg"];
  if (typeof data === "string" && data.includes("__shell_output__")) {
    let lu: unknown;
    try {
      lu = JSON.parse(data);
    } catch (e) {
      if (!isJsonReadError(e)) throw e;
      lu = null;
    }
    const charge = estDict(lu) ? lu["__shell_output__"] : undefined;
    if (estDict(charge)) {
      await emit(onEvent, evenementShell(nom, callId, charge));
      return;
    }
  }
  let logText = "";
  if (typeof data === "string") logText = data;
  else if (data !== null && data !== undefined)
    logText = bestEffort("[loop] tool log serialization", () => JSON.stringify(data)) ?? String(data);
  const msg = safeSlice(logText, 0, 1000);
  await emit(onEvent, {
    type: "tool_log",
    name: nom,
    call_id: callId,
    level,
    logger: loggerName,
    message: msg,
  });
}

/** Sémaphore d'exécution (`asyncio.Semaphore`) : l'ordre d'arrivée est respecté. */
class Semaphore {
  private libres: number;
  private readonly attente: (() => void)[] = [];

  constructor(n: number) {
    this.libres = n;
  }

  async prendre(): Promise<void> {
    if (this.libres > 0) {
      this.libres--;
      return;
    }
    await new Promise<void>((ok) => this.attente.push(ok));
  }

  rendre(): void {
    const suivant = this.attente.shift();
    if (suivant) suivant();
    else this.libres++;
  }
}

function attendreMs(ms: number): Promise<void> {
  return new Promise((ok) => {
    const t = setTimeout(ok, ms);
    t.unref();
  });
}

/** Résultat d'un appel du lot qui n'a jamais démarré (place du sémaphore, appel suivant d'un lot en série) quand le tour s'arrête : rien n'a été fait. */
export const NON_DEMARRE = JSON.stringify({
  error: "not_started",
  message: "interrupted before starting: the tool was NOT run and nothing changed; run it again if needed",
});

/** A tool's result as the text the model reads: text as returned, any other value as its JSON (a long integer as its digits; a value JSON cannot write throws). */
function resultText(r: unknown): string {
  if (typeof r === "string") return r;
  const texte: string | undefined = stringifyExactInts(r);
  if (texte === undefined) throw new TypeError("tool result is not JSON");
  return texte;
}

interface OptionsLot {
  executeSingle: ExecuteSingle;
  recordMetric: (...args: unknown[]) => unknown;
  isToolFailure: (r: unknown) => boolean;
  onEvent: SurEvenement;
  username: string;
  chatId: string | null;
  onCancelSnapshot: () => Promise<void>;
  iteration: number;
  emitProgressLog?: boolean;
  isCancelled?: (() => boolean) | null;
  signal?: AbortSignal | undefined;
  resultsOut?: Map<number, string>;
  /** Bornes propres par outil : ses appels consécutifs partent ensemble, au plus `n` à la fois (1 : l'un après l'autre), hors LLAMA_TOOL_PARALLELISM. */
  bornes?: ReadonlyMap<string, number>;
  /** Contrôle avant CHAQUE outil, une fois sa place prise : s'il lève, l'outil ne part pas et le reste du lot non plus. */
  avantOutil?: () => Promise<void>;
}

/** Exécute `prepared` (`{call_id, tool_name, final_args, meta, args_error}`) dans l'ordre du modèle ; rend `index → résultat JSON`. */
export async function executeToolBatch(
  prepared: PreparedCall[],
  o: OptionsLot,
): Promise<Map<number, string>> {
  const resultats = o.resultsOut ?? new Map<number, string>();
  const parallelisme = Math.max(1, LLAMA_TOOL_PARALLELISM);
  const sem = new Semaphore(parallelisme);
  const limite = (nom: string): number => Math.max(1, Math.trunc(o.bornes?.get(nom) ?? 1));
  const semPropres = new Map([...(o.bornes?.keys() ?? [])].map((nom) => [nom, new Semaphore(limite(nom))]));
  const emitProgressLog = o.emitProgressLog ?? true;
  const annulationReelle = (signalLot?: AbortSignal): boolean =>
    Boolean((o.isCancelled && o.isCancelled()) || o.signal?.aborted || signalLot?.aborted);
  let instantaneDuLot = false;
  let arretAvantOutil: unknown = null;
  const demarres = new Set<number>();
  /** Instantané d'annulation : les appels jamais démarrés y reçoivent `NON_DEMARRE`, pas la sentinelle d'un appel qui a pu agir. */
  const instantane = async (): Promise<void> => {
    for (let k = 0; k < prepared.length; k++)
      if (!demarres.has(k) && !resultats.has(k)) resultats.set(k, NON_DEMARRE);
    await o.onCancelSnapshot();
  };

  const execOne = async (idx: number, p: PreparedCall, signalLot?: AbortSignal): Promise<void> => {
    const nom = p.tool_name;
    const signal = signalLot ?? o.signal;
    const callId = p.call_id;
    const rappels: RappelsOutil = emitProgressLog
      ? {
          onProgress: async (pr: Progression) => {
            try {
              await emit(o.onEvent, {
                type: "tool_progress",
                name: nom,
                call_id: callId,
                progress: Number(pr.progress),
                total: pr.total !== undefined && pr.total !== null ? Number(pr.total) : null,
                message: pr.message || "",
              });
            } catch (e) {
              if (estErreurAnnulation(e)) throw e;
            }
          },
          onLog: async (params: Dict) => {
            try {
              await relayerJournal(o.onEvent, nom, p.call_id, params);
            } catch (e) {
              if (estErreurAnnulation(e)) throw e;
              log.debug(`[tool_log emit] échec : ${String(e)}`);
            }
          },
        }
      : {};
    let rendu: (() => string | null) | null = null;
    const rappelsOutil: RappelsOutil = {
      ...rappels,
      rendreSiAnnule: (fournir) => {
        rendu = fournir;
      },
    };
    /** Annulation réelle : le résultat que l'outil a promis de rendre part dans le lot partiel, que l'instantané matérialise ; sans lui, la sentinelle. */
    const deposerRendu = (): void => {
      const fournir = rendu;
      if (fournir === null || resultats.has(idx)) return;
      const r = bestEffort("[loop] promised tool result", () => fournir());
      if (typeof r === "string" && r) resultats.set(idx, r);
    };
    const borne = semPropres.get(nom) ?? sem;
    await borne.prendre();
    if (annulationReelle(signalLot)) {
      borne.rendre();
      if (!instantaneDuLot) await instantane();
      throw new CancelledError("User cancelled");
    }
    if (o.avantOutil) {
      try {
        await o.avantOutil();
      } catch (e) {
        arretAvantOutil ??= e;
        borne.rendre();
        if (!instantaneDuLot) await instantane();
        throw e;
      }
    }
    let duree: number;
    const debut = Date.now() / 1000;
    try {
      const t0 = performance.now();
      try {
        demarres.add(idx);
        const r = p.args_error
          ? typeof p.args_error === "string"
            ? { ok: false, error: p.args_error }
            : p.args_error
          : await o.executeSingle(nom, p.final_args, {
              meta: p.meta,
              callId,
              ...rappelsOutil,
              signal,
            });
        resultats.set(idx, resultText(r));
      } catch (e) {
        if (annulationReelle(signalLot)) {
          deposerRendu();
          if (!instantaneDuLot) await instantane();
          throw e;
        }
        resultats.set(
          idx,
          estErreurAnnulation(e)
            ? JSON.stringify({
                error: `tool '${nom}': MCP transport interrupted (cancel-scope) — retry the call`,
              })
            : JSON.stringify({ error: flattenExceptionMessage(e) }),
        );
      }
      duree = Math.trunc(performance.now() - t0);
      p.duration_ms = duree;
    } finally {
      borne.rendre();
    }

    try {
      const r = resultats.get(idx) ?? "";
      const statut = o.isToolFailure(r) ? "error" : "ok";
      const etat = callStatus(p, r, statut);
      bestEffort("[loop] tool call count", () =>
        executionEnCours()?.ajouterAppelOutil(categorize(nom), etat),
      );
      const ecrire = (): void => {
        logMetric("tool_call", 1, { tool: nom, user: o.username, status: statut });
        const argsTxt = stringifyExactInts(p.final_args);
        o.recordMetric(o.username, o.chatId, nom, etat, duree, {
          errorShort: etat !== "success" ? safeSlice(r, 0, 500) : null,
          callId: p.call_id,
          startedAt: debut,
          exitCode: exitCode(r),
          argsBytes: octetsUtf8(argsTxt),
          resultBytes: octetsUtf8(r),
        });
        watchToolCall({
          chatId: o.chatId,
          iteration: o.iteration,
          tool: nom,
          argsChars: argsTxt.length,
          resultChars: r.length,
          durationMs: duree,
          status: statut,
        });
      };
      const tele = Promise.resolve().then(() => bestEffort("[loop] tool call telemetry", ecrire));
      await Promise.race([tele, attendreMs(TELEMETRY_WAIT_S * 1000)]);

      const charge = nom === "todowrite" && statut === "ok" ? todoList(r) : null;
      if (charge !== null) {
        try {
          await emit(o.onEvent, {
            type: "todo_updated",
            todos: charge["todos"],
            remaining: charge["remaining"] ?? null,
          });
          if (Object.hasOwn(charge, "checklist")) {
            const mince = Object.fromEntries(Object.entries(charge).filter(([k]) => k !== "todos"));
            resultats.set(idx, stringifyExactInts(mince));
          }
        } catch (e) {
          if (estErreurAnnulation(e)) throw e;
          warnThrottled("[loop] todo update event", e);
        }
      }
    } catch (e) {
      if (estErreurAnnulation(e) || annulationReelle(signalLot)) {
        if (annulationReelle(signalLot) && !instantaneDuLot) await instantane();
        throw e;
      }
      warnThrottled("[loop] tool post-processing", e);
    }
  };

  /** Lot parallèle : au premier échec (annulation réelle), les frères sont arrêtés ET attendus, puis un seul instantané. */
  const executerEnParallele = async (items: [number, PreparedCall][]): Promise<void> => {
    const arret = new AbortController();
    const signalLot = o.signal ? AbortSignal.any([o.signal, arret.signal]) : arret.signal;
    instantaneDuLot = true;
    try {
      let premier: unknown = undefined;
      const taches = items.map(([k, p]) =>
        execOne(k, p, signalLot).catch((e: unknown) => {
          if (premier === undefined) premier = e;
          arret.abort(new CancelledError("lot interrompu"));
        }),
      );
      await Promise.all(taches);
      if (premier === undefined) return;
      if (annulationReelle() || arretAvantOutil !== null) {
        await instantane();
        throw enErreur(arretAvantOutil ?? new CancelledError("User cancelled"));
      }
      throw enErreur(premier);
    } finally {
      instantaneDuLot = false;
    }
  };

  let i = 0;
  const n = prepared.length;
  while (i < n) {
    const nomI = prepared[i]!.tool_name;
    const meme = (k: number): boolean => prepared[k]!.tool_name === nomI;
    if (semPropres.has(nomI) && limite(nomI) > 1 && i + 1 < n && meme(i + 1)) {
      let j = i;
      while (j < n && meme(j)) j++;
      log.info(
        `[execute_tool_batch] Iter ${o.iteration} : ${j - i} appels ${nomI} en parallèle (au plus ${limite(nomI)} à la fois)`,
      );
      const items: [number, PreparedCall][] = [];
      for (let k = i; k < j; k++) items.push([k, prepared[k]!]);
      await executerEnParallele(items);
      i = j;
      continue;
    }
    if (toolTraits(prepared[i]!.tool_name).serial) {
      await execOne(i, prepared[i]!);
      i++;
      continue;
    }
    let j = i;
    while (j < n && !toolTraits(prepared[j]!.tool_name).serial) j++;
    if (j - i === 1) await execOne(i, prepared[i]!);
    else {
      log.info(
        `[execute_tool_batch] Iter ${o.iteration} : batch parallèle de ${j - i} tools (parallelism=${parallelisme})`,
      );
      const items: [number, PreparedCall][] = [];
      for (let k = i; k < j; k++) items.push([k, prepared[k]!]);
      await executerEnParallele(items);
    }
    i = j;
  }
  return resultats;
}

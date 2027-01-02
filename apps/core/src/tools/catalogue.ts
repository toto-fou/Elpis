// SPDX-License-Identifier: MIT
/** apps/core/src/tools/catalogue.ts — tool catalogue of a turn: tools of all MCP servers and built-in tools, filtered (refusals, categories, read-only, memory). */
import { estDict, warnThrottled } from "@elpis/common";
import { BUILTIN_SENTINEL, builtinClientCfgs, raisonAnnulation, sharedId } from "@elpis/mcp";
import type { McpConfig, PoolMcp } from "@elpis/mcp";
import { outilPermisSousAgent } from "@elpis/security";
import type { SousAgent } from "@elpis/security";
import type { Dict } from "@elpis/common";

import { CTX } from "../context/config-contexte";
import { journal } from "../journal";
import { t } from "../language";
import { categorize, extractConfirm, getHiddenCategories, manifestSource } from "./categories";
import type { Confirmation } from "./categories";
import { friendlyMcpError, maskAddress, mcpToolToOpenai, poolMcp, resolveMcpClient } from "./mcp/clients";
import { withoutUnavailableCharts } from "./office-without-charts";
import { readToolDescriptors } from "./tool-descriptor-schema";
import { toolTraits } from "./traits";

const log = journal("_collect_mcp_tools");

/** Memory tools, governed by a switch of the account (off by default). */
const MEMORY_TOOL_NAMES: ReadonlySet<string> = new Set(["memory", "session_search"]);

/** Core built-in tools that touch none of the user's data: read-only for approvals (ask the user, the chat's todo list, read a subagent). */
const HARMLESS_BUILTINS: ReadonlySet<string> = new Set(["ask_user", "todowrite", "task_status", "task_wait"]);

type Evenement = Dict;
type SurEvenement = ((e: Evenement) => unknown) | null | undefined;

/** The run that calls `task`, read on demand for the duration of the call: what a child inherits (`inherit`) and what the model already has in view. */
export interface ContexteParent {
  /** Last request of the user in this run (text, without the blocks the harness adds to it). */
  demande: string;
  /** Messages sent at the last call of the engine; empty without a call. */
  envoye: readonly Dict[];
  /** Tool calls of the turn and their results, in order. */
  outilsDuTour: readonly Dict[];
}

/** What the loop knows of a call to a built-in tool. */
export interface AppelIntegre {
  callId: string | null;
  /** Context of the calling run, read on demand; the loop passes it to `task` only. */
  parent?: (() => ContexteParent) | null;
  /** The tool registers the result to give if the turn is cancelled during the call: the loop puts it in the partial batch before the snapshot, instead of the sentinel. */
  rendreSiAnnule?: ((fournir: () => string | null) => void) | null;
  /** Raised when the loop gives up on the call (tool timeout or turn stop): the tool stops waiting and takes nothing more. */
  signal?: AbortSignal | null;
  /** Shows a JPEG to the model once the round's results are in; absent when the model does not see images. */
  show?: ShowImage | null;
}

type ShowImage = (caption: string, jpeg: Uint8Array) => void;

/** Built-in tool built for the call (sub-agents…): `tools[]` definition and handler. */
export interface OutilIntegre {
  definition: Dict;
  /** Changes nothing: a read-only sub-agent keeps it. */
  readOnly?: boolean;
  handler: (args: Dict, appel?: AppelIntegre) => unknown;
}

/** The event goes to the stream; a failure of its consumer is logged, never raised. */
async function emettre(surEvenement: SurEvenement, e: Evenement): Promise<void> {
  if (!surEvenement) return;
  try {
    await surEvenement(e);
  } catch (err) {
    warnThrottled("[tools] event consumer failed", err);
  }
}

/** Removes the memory tools without the switch, by name and by category (also without a registry). */
export function applyMemoryGate<T extends { readonly name: string }>(
  outils: readonly T[],
  memoryEnabled: boolean,
  categoriser: (nom: string) => string,
): T[] {
  if (memoryEnabled) return [...outils];
  return outils.filter((t) => !MEMORY_TOOL_NAMES.has(t.name) && categoriser(t.name) !== "memory");
}

/** Built-in tool server (expanded sentinel or the manifest's tool host), never a third-party server. */
function serveurIntegre(cfg: McpConfig): boolean {
  return cfg.command === BUILTIN_SENTINEL || cfg.identity === "meta";
}

/** Name of a server for the messages that name it. */
function serverName(cfg: McpConfig, fallback: string): string {
  return cfg.name ?? fallback;
}

/** Name of the third-party server that gives a tool, `null` when it is built in. */
export const toolServer = (cfg: McpConfig | undefined): string | null =>
  cfg && !serveurIntegre(cfg) ? serverName(cfg, "") || null : null;

/** Its name in a message to the person: the built-in server goes by that of the interface. */
const shownName = (cfg: McpConfig): string =>
  cfg.command === BUILTIN_SENTINEL ? t("routines:form.tools.local") : serverName(cfg, "?");

/** Categories a server may offer (`filter_categories`): null without a filter; a filter that is no list of names is unreadable. */
function allowedCategories(cfg: McpConfig): { declared: number; names: string[] } | null {
  const filtre = cfg.filter_categories;
  if (filtre === null || filtre === undefined) return null;
  if (!Array.isArray(filtre)) throw new TypeError("filter_categories must be a list of category names");
  return { declared: filtre.length, names: filtre.filter((c): c is string => typeof c === "string") };
}

const estSentinelle = (cfg: McpConfig): boolean =>
  (cfg.type ?? "sse") === "stdio" && cfg.command === BUILTIN_SENTINEL;

/** Expands each sentinel into one config per built-in entry of the manifest (deduplicated by entry name). */
export function expandBuiltinConfigs(configs: readonly McpConfig[] | null | undefined): McpConfig[] {
  const out: McpConfig[] = [];
  const vus = new Set<string>();
  for (const cfg of configs ?? []) {
    if (!estSentinelle(cfg)) {
      out.push(cfg);
      continue;
    }
    let developpees: McpConfig[];
    try {
      const filtre = cfg.filter_categories;
      developpees = builtinClientCfgs(Array.isArray(filtre) ? filtre : null);
    } catch (e) {
      warnThrottled("[tools] built-in category expansion failed, keeping the entry as is", e);
      developpees = [cfg];
    }
    const seule = developpees.filter((e) => e.command === BUILTIN_SENTINEL).length === 1;
    for (let e of developpees) {
      const key = [e.manifest, e.command].find((v) => v !== undefined && v !== "") ?? "";
      if (vus.has(key)) continue;
      vus.add(key);
      if (e.command === BUILTIN_SENTINEL) {
        e = { ...cfg, ...e };
        if (seule) e.name = cfg.name !== undefined && cfg.name !== "" ? cfg.name : e.name;
      }
      out.push(e);
    }
  }
  return out;
}

interface OptionsCatalogue {
  allowedToolNames?: ReadonlySet<string> | null;
  memoryEnabled?: boolean;
  denyToolNames?: Iterable<string> | null;
  readOnly?: boolean;
  /** Sub-agent: tools outside its scope removed (same rule as the tool host's guard). */
  sousAgent?: SousAgent | null;
  signal?: AbortSignal | undefined;
  pool?: PoolMcp;
}

const RETIRES_DU_SHELL = ["on_timeout", "background"];

/** Definition offered to a sub-agent: `execute_shell` without `on_timeout` or `background` (nothing must outlive it). */
function pourSousAgent(nom: string, definition: Dict): Dict {
  if (nom !== "execute_shell") return definition;
  const fn = definition["function"];
  const params = estDict(fn) ? fn["parameters"] : undefined;
  const props = estDict(params) ? params["properties"] : undefined;
  if (
    !estDict(fn) ||
    !estDict(params) ||
    !estDict(props) ||
    !RETIRES_DU_SHELL.some((k) => Object.hasOwn(props, k))
  )
    return definition;
  const reste = Object.fromEntries(Object.entries(props).filter(([k]) => !RETIRES_DU_SHELL.includes(k)));
  const requis = Array.isArray(params["required"])
    ? params["required"].filter((r) => !RETIRES_DU_SHELL.includes(r as string))
    : null;
  return {
    ...definition,
    function: {
      ...fn,
      parameters: { ...params, properties: reste, ...(requis ? { required: requis } : {}) },
    },
  };
}

type RegleOutils = Pick<OptionsCatalogue, "readOnly" | "sousAgent">;

/** Rule of the collection: refusal by name, read-only turn, scope of the sub-agent. */
function retenuParRegle(
  nom: string,
  r: RegleOutils,
  refus: ReadonlySet<string>,
  lecture: boolean,
  integre: boolean,
): boolean {
  if (refus.has(nom)) return false;
  if (r.readOnly && !lecture) return false;
  return !r.sousAgent || outilPermisSousAgent(r.sousAgent, nom, lecture, integre);
}

/** Allowed list (`allowedToolNames`): a hidden category always passes. */
function dansListePermise(
  nom: string,
  permis: ReadonlySet<string> | null | undefined,
  cachees: ReadonlySet<string>,
): boolean {
  return permis === null || permis === undefined || permis.has(nom) || cachees.has(categorize(nom));
}

/** Categories of a server: the requested ones, the hidden ones, and memory if its switch is on. */
function ensembleCategories(
  permises: readonly string[],
  cachees: ReadonlySet<string>,
  memoire: boolean,
): Set<string> {
  const ensemble = new Set<string>([...permises, ...cachees]);
  if (memoire) ensemble.add("memory");
  return ensemble;
}

/** Abort of one isolated child (a cancelled parent has already thrown): a failing server, not a Stop. */
function estAbandon(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}

/** Connects each server (in parallel), filters their tools and adds the built-in ones; a server that is down is a warning, not a turn error. */
export async function collectMcpTools(
  configs: readonly McpConfig[] | null | undefined,
  builtinTools: ReadonlyMap<string, OutilIntegre> | Readonly<Record<string, OutilIntegre>> | null | undefined,
  surEvenement: SurEvenement,
  options: OptionsCatalogue = {},
) {
  const refus = new Set(options.denyToolNames ?? []);
  const memoire = options.memoryEnabled ?? true;
  /** Tool → config of the server that runs it. */
  const toolCfgMap = new Map<string, McpConfig>();
  /** Tool → approval it waits for from the user (`_meta.policy.confirm`, `destructiveHint` of a third-party server). */
  const confirmations = new Map<string, Confirmation>();
  /** Tools that change nothing (`readOnlyHint`, or a harmless built-in): step mode runs them without asking. */
  const readOnlyTools = new Set<string>();
  let toolsPayload: Dict[] = [];
  const connectes: string[] = [];
  let switchedOff = 0;

  const cfgs = expandBuiltinConfigs(configs);
  const pool = options.pool ?? poolMcp;
  const connexions =
    cfgs.length > 0
      ? await Promise.allSettled(
          cfgs.map((cfg) => pool.getOrConnect(cfg, resolveMcpClient, { signal: options.signal })),
        )
      : [];
  if (options.signal?.aborted) throw raisonAnnulation(options.signal);

  for (const [i, cfg] of cfgs.entries()) {
    const issue = connexions[i];
    try {
      if (issue === undefined) throw new Error("MCP connection missing");
      if (issue.status === "rejected")
        throw estAbandon(issue.reason) ? new Error("MCP connection canceled") : issue.reason;
      const permises = allowedCategories(cfg);
      let outils = readToolDescriptors(issue.value[1], serverName(cfg, "?"));
      const registreOk = manifestSource() !== "empty";
      const cachees = new Set(getHiddenCategories());
      if (permises !== null && registreOk) {
        const ensemble = ensembleCategories(permises.names, cachees, memoire);
        outils = outils.filter((t) => ensemble.has(categorize(t.name)));
      } else if (permises !== null) {
        log.warn(
          `filter_categories=${JSON.stringify(permises.names)} requested but tool manifest is unavailable — passing all tools through. ` +
            "Restart the MCP server to enable category filtering.",
        );
      }
      outils = applyMemoryGate(outils, memoire, categorize);
      for (const t of outils) {
        const nom = t.name;
        const lecture = toolTraits(nom, t).readOnly;
        if (!retenuParRegle(nom, options, refus, lecture, serveurIntegre(cfg))) continue;
        if (!CTX.toolEnabled(nom)) {
          switchedOff++;
          continue;
        }
        if (!dansListePermise(nom, options.allowedToolNames, cachees)) continue;
        const deja = toolCfgMap.get(nom);
        if (deja !== undefined) {
          log.warn(
            `tool '${nom}' already given by the server '${serverName(deja, "?")}': ` +
              `duplicate of the server '${serverName(cfg, "?")}' ignored`,
          );
          continue;
        }
        toolCfgMap.set(nom, cfg);
        const confirmation = extractConfirm(t, !serveurIntegre(cfg));
        if (confirmation !== null) confirmations.set(nom, confirmation);
        if (lecture || (serveurIntegre(cfg) && HARMLESS_BUILTINS.has(nom))) readOnlyTools.add(nom);
        const def = mcpToolToOpenai(t);
        toolsPayload.push(options.sousAgent ? pourSousAgent(nom, def) : def);
      }
      const extra = permises !== null && permises.declared > 0 ? ` (${permises.names.join(", ")})` : "";
      connectes.push(`${serverName(cfg, "")}${extra}`);
    } catch (e) {
      const nomSrv = serverName(cfg, "?");
      warnThrottled(`[mcp] server '${nomSrv}' unreachable`, e);
      const cause = friendlyMcpError(e);
      await emettre(surEvenement, {
        type: "warning",
        text: t("server:turn.tools_unreachable", {
          name: shownName(cfg),
          cause: sharedId(cfg["id"]) === null ? cause : maskAddress(cause, cfg["url"]),
        }),
      });
    }
  }

  const integres = builtinTools instanceof Map ? [...builtinTools] : Object.entries(builtinTools ?? {});
  if (cfgs.length > 0 && toolCfgMap.size === 0 && integres.length === 0) {
    if (connectes.length > 0) {
      log.info(
        `connected (${connectes.join(", ")}) but NO tool passes the filters` +
          `${options.readOnly ? " (read-only mode)" : ""}: the turn goes on without tools.`,
      );
    } else {
      throw new Error(t("server:turn.mcp_unreachable", { names: cfgs.map(shownName).join(", ") }));
    }
  }

  const builtinHandlers = new Map<string, OutilIntegre["handler"]>();
  for (const [nom, info] of integres) {
    const lecture = info.readOnly ?? toolTraits(nom).readOnly;
    if (!retenuParRegle(nom, { ...options, readOnly: false }, refus, lecture, false)) continue;
    if (!CTX.toolEnabled(nom)) {
      switchedOff++;
      continue;
    }
    const homonyme = toolCfgMap.get(nom);
    if (homonyme !== undefined) {
      log.warn(
        `builtin '${nom}' has the name of a tool of server '${serverName(homonyme, "?")}': the builtin ` +
          "prevails, the MCP schema is removed",
      );
      toolCfgMap.delete(nom);
      confirmations.delete(nom);
      readOnlyTools.delete(nom);
      toolsPayload = toolsPayload.filter((d) => {
        const fn = d["function"];
        return !(estDict(fn) && fn["name"] === nom);
      });
    }
    toolsPayload.push(info.definition);
    builtinHandlers.set(nom, info.handler);
    if (lecture || HARMLESS_BUILTINS.has(nom)) readOnlyTools.add(nom);
  }
  if (switchedOff > 0) log.info(`[tools] ${switchedOff} tool(s) switched off (tools.<name>.enabled)`);
  toolsPayload = withoutUnavailableCharts(toolsPayload);
  return {
    toolCfgMap,
    toolsPayload,
    builtinHandlers,
    connectedServerNames: connectes,
    confirmations,
    readOnlyTools,
  };
}

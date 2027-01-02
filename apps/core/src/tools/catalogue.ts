// SPDX-License-Identifier: MIT
/** apps/core/src/tools/catalogue.ts — catalogue d'outils d'un tour : outils de tous les serveurs MCP et outils intégrés, filtrés (refus, catégories, lecture seule, mémoire). */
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

/** Outils de la mémoire, gouvernés par un interrupteur du compte (désactivé par défaut). */
const MEMORY_TOOL_NAMES: ReadonlySet<string> = new Set(["memory", "session_search"]);

/** Core built-in tools that touch none of the user's data: read-only for approvals (ask the user, the chat's todo list, read a subagent). */
const HARMLESS_BUILTINS: ReadonlySet<string> = new Set(["ask_user", "todowrite", "task_status", "task_wait"]);

type Evenement = Dict;
type SurEvenement = ((e: Evenement) => unknown) | null | undefined;

/** Le run qui appelle `task`, lu à la demande le temps de l'appel : ce qu'un enfant hérite (`inherit`) et ce que le modèle a déjà sous les yeux. */
export interface ContexteParent {
  /** Dernière demande de l'utilisateur dans ce run (texte, sans les blocs que le harnais y ajoute). */
  demande: string;
  /** Messages envoyés au dernier appel du moteur ; vide sans appel. */
  envoye: readonly Dict[];
  /** Appels d'outils du tour et leurs résultats, dans l'ordre. */
  outilsDuTour: readonly Dict[];
}

/** Ce que la boucle sait de l'appel d'un outil intégré. */
export interface AppelIntegre {
  callId: string | null;
  /** Contexte du run appelant, lu à la demande ; la boucle ne le transmet qu'à `task`. */
  parent?: (() => ContexteParent) | null;
  /** L'outil enregistre le résultat à rendre si le tour est annulé pendant l'appel : la boucle le dépose dans le lot partiel avant l'instantané, au lieu de la sentinelle. */
  rendreSiAnnule?: ((fournir: () => string | null) => void) | null;
  /** Levé quand la boucle abandonne l'appel (délai de l'outil ou arrêt du tour) : l'outil cesse d'attendre et ne prend plus rien. */
  signal?: AbortSignal | null;
  /** Shows a JPEG to the model once the round's results are in; absent when the model does not see images. */
  show?: ShowImage | null;
}

type ShowImage = (caption: string, jpeg: Uint8Array) => void;

/** Outil intégré construit pour l'appel (sous-agents…) : définition `tools[]` et gestionnaire. */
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

/** Retire les outils de la mémoire sans l'interrupteur, par nom et par catégorie (registre absent compris). */
export function applyMemoryGate<T extends { readonly name: string }>(
  outils: readonly T[],
  memoryEnabled: boolean,
  categoriser: (nom: string) => string,
): T[] {
  if (memoryEnabled) return [...outils];
  return outils.filter((t) => !MEMORY_TOOL_NAMES.has(t.name) && categoriser(t.name) !== "memory");
}

/** Serveur d'outils intégré (sentinelle développée ou hôte d'outils du manifeste), jamais un serveur tiers. */
function serveurIntegre(cfg: McpConfig): boolean {
  return cfg.command === BUILTIN_SENTINEL || cfg.identity === "meta";
}

/** Name of a server for the messages that name it. */
function serverName(cfg: McpConfig, fallback: string): string {
  return cfg.name ?? fallback;
}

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

/** Développe chaque sentinelle en une config par entrée intégrée du manifeste (dédoublonnées par nom d'entrée). */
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
  /** Sous-agent : outils hors de son périmètre retirés (même règle que la garde de l'hôte d'outils). */
  sousAgent?: SousAgent | null;
  signal?: AbortSignal | undefined;
  pool?: PoolMcp;
}

const RETIRES_DU_SHELL = ["on_timeout", "background"];

/** Définition offerte à un sous-agent : `execute_shell` sans `on_timeout` ni `background` (rien ne doit lui survivre). */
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

/** Règle de la collecte : refus par nom, lecture seule du tour, périmètre du sous-agent. */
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

/** Liste permise (`allowedToolNames`) : une catégorie cachée passe toujours. */
function dansListePermise(
  nom: string,
  permis: ReadonlySet<string> | null | undefined,
  cachees: ReadonlySet<string>,
): boolean {
  return permis === null || permis === undefined || permis.has(nom) || cachees.has(categorize(nom));
}

/** Catégories d'un serveur : celles demandées, les cachées, et la mémoire si son interrupteur est posé. */
function ensembleCategories(
  permises: readonly string[],
  cachees: ReadonlySet<string>,
  memoire: boolean,
): Set<string> {
  const ensemble = new Set<string>([...permises, ...cachees]);
  if (memoire) ensemble.add("memory");
  return ensemble;
}

/** Annulation d'un enfant isolé (le parent annulé a déjà levé) : un serveur défaillant, pas un Stop. */
function estAbandon(e: unknown): boolean {
  return typeof e === "object" && e !== null && (e as { name?: unknown }).name === "AbortError";
}

/** Connecte chaque serveur (en parallèle), filtre leurs outils et ajoute les intégrés ; un serveur en panne est un avertissement, pas une erreur de tour. */
export async function collectMcpTools(
  configs: readonly McpConfig[] | null | undefined,
  builtinTools: ReadonlyMap<string, OutilIntegre> | Readonly<Record<string, OutilIntegre>> | null | undefined,
  surEvenement: SurEvenement,
  options: OptionsCatalogue = {},
) {
  const refus = new Set(options.denyToolNames ?? []);
  const memoire = options.memoryEnabled ?? true;
  /** Outil → config du serveur qui l'exécute. */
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

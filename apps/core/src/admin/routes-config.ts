// SPDX-License-Identifier: MIT
/** apps/core/src/admin/routes-config.ts — console : compression, fichier config.json et écritures champ par champ (admin/config.py). */
import { readFileSync } from "node:fs";

import {
  bestEffort,
  ecrireSecret,
  estDict,
  HttpError,
  messageErreurOs,
  statIfPresent,
  warnThrottled,
  trimEndChars,
} from "@elpis/common";
import type { Dict } from "@elpis/common";
import {
  schemaCorpsCompressionConfig,
  schemaCorpsFichierConfig,
  schemaCorpsModificationConfig,
} from "@elpis/contracts";
import type { ConfigChange } from "@elpis/contracts";
import {
  cheminCopieConfigJson,
  config,
  CONFIG_ILLISIBLE,
  invalidateConfigCache,
  marquerCompressionAJour,
  reloadCompressionConfigFromDisk,
  sousVerrouConfigJson,
  writeConfigJson,
  writeTextAtomic,
} from "@elpis/config";
import { parseBody, parseParams, textParam } from "@elpis/http";
import type { FastifyReply, FastifyRequest } from "fastify";

import { auditer, lireConfigPourEcrire } from "./aides";
import {
  applySectionOwnership,
  cheminsGeresChanges,
  estSecretMasque,
  isAboveProtectedKey,
  PATCH_MAX_CHANGES,
  PATCH_PATH_RE,
  plant,
  refusGereInstallation,
  tropProfond,
  removePath,
  sameValue,
  touchesOwned,
  wholeSectionRefusal,
} from "./config";
import {
  carriesMask,
  isThroughSecretList,
  listItemRefusal,
  masquerSecrets,
  masquerSecretsTexte,
  replacesMaskedValues,
  restoreChangeMasks,
  restoreMasks,
  shownAt,
  shownPath,
  unmatchedMaskRefusal,
} from "./config-secrets";
import type { UnmatchedMask } from "./config-secrets";
import { sectionDict } from "./securite";
import { closeEndpointClient } from "../context/compresseur";
import type { Journal } from "../journal";
import { estErreurOs } from "../ops/erreurs-os";
import { cheminLisible, diffConfig } from "../audit-log/diff-config";
import type { Acces, DefinitionRoute, Famille, Traitement } from "../routes";
import type { CoreModule } from "../core-module";

export interface DependancesAdminConfig {
  readonly journal: Journal;
  /** `close_endpoint_client` du compresseur (client HTTP recréé avec la nouvelle adresse). */
  readonly fermerClientCompression?: () => Promise<void>;
}

const MESSAGE_TROP_PROFOND = "Le contenu est trop imbriqué.";
const UNREADABLE_FILE_MASK_REFUSAL =
  "config.json est illisible : corrigez-le avant d'enregistrer, ou saisissez chaque secret masqué.";
const MORTES = ["trigger_after_turns", "compress_every", "pct_of_ctx", "cooldown_iters", "min_growth_tokens"];

function route(
  methode: "GET" | "POST" | "PATCH",
  chemin: string,
  acces: Acces,
  traiter: Traitement,
): DefinitionRoute {
  return { methode, chemin, processus: ["admin"], acces, traiter };
}

/** A number field clamped to `[low, high]`; absent, `null` or cleared keeps `current`. */
function bounded(v: number | "" | null | undefined, low: number, high: number, current: number): number {
  return v == null || v === "" ? current : Math.max(low, Math.min(high, v));
}

function champsCompression(c: typeof config = config): Dict {
  return {
    enabled: c.COMPRESSION_ENABLED,
    keep_recent_turns: c.COMPRESSION_KEEP_RECENT,
    keep_bridge_turns: c.COMPRESSION_KEEP_BRIDGE,
    external_model: c.COMPRESSION_EXTERNAL_MODEL,
    endpoint_url: c.COMPRESSION_ENDPOINT_URL,
    endpoint_model: c.COMPRESSION_ENDPOINT_MODEL,
    endpoint_timeout_sec: c.COMPRESSION_ENDPOINT_TIMEOUT_SEC,
    max_per_chat: c.COMPRESSION_MAX_PER_CHAT,
    buffer_tokens: c.COMPACTION_BUFFER_TOKENS,
    partial_target_ratio: c.COMPACTION_PARTIAL_TARGET_RATIO,
    threshold_pct: c.COMPACTION_THRESHOLD_PCT,
    threshold_tokens: c.COMPACTION_THRESHOLD_TOKENS,
  };
}

/** config.json is read as strict UTF-8 with a leading BOM kept, so a file starting with one does not parse. */
const STRICT_UTF8 = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** config.json.bak : copie de config.json au propriétaire seul (0600), nouveau fichier renommé sans suivre de lien. */
function copierConfigJson(chemin: string): void {
  if (statIfPresent(chemin) !== undefined)
    ecrireSecret(cheminCopieConfigJson(chemin), readFileSync(chemin), 0o600);
}

function messageDe(e: unknown, chemin: string): string {
  return estErreurOs(e) ? messageErreurOs(e, chemin) : e instanceof Error ? e.message : String(e);
}

/** Text of the file page: as written when nothing in it is masked, else the masked view written as the console writes, or, for a file that is not a JSON object, the text masked from its key names. */
export function shownFileText(contenu: string): string {
  let cfg: unknown;
  try {
    cfg = JSON.parse(contenu);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    warnThrottled("[admin] config.json is not valid JSON, masking as text", e);
    return masquerSecretsTexte(contenu);
  }
  if (!estDict(cfg)) return masquerSecretsTexte(contenu);
  const [masque, change] = masquerSecrets(cfg);
  return change || masquerSecretsTexte(contenu) !== contenu
    ? `${JSON.stringify(masque, null, 2)}\n`
    : contenu;
}

/** Refusal of masks without a stored value, with their paths. */
const unmatchedReply = (unmatched: readonly UnmatchedMask[]): Dict => ({
  detail: unmatchedMaskRefusal(unmatched, cheminLisible),
  paths: unmatched.map((u) => cheminLisible(u.path)),
});

/** Outcome of a PATCH under the lock: unreadable file, conflicts, installation-managed keys, masks without a stored value, items of a list holding a secret, or the number of fields written. */
type IssuePatch =
  | ["illisible"]
  | ["conflit", Dict[]]
  | ["gere", string[]]
  | ["unmatched", UnmatchedMask[]]
  | ["item", string[]]
  | ["section", string[]]
  | ["ok", number];

export function creerFamilleAdminConfig(dep: DependancesAdminConfig): Famille {
  const fermerClient = dep.fermerClientCompression ?? closeEndpointClient;

  function recharger(contexte: string): void {
    try {
      reloadCompressionConfigFromDisk();
    } catch (e) {
      dep.journal.warn(`[admin] ${contexte} : ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  async function lireCompression(_req: FastifyRequest, rep: FastifyReply): Promise<Dict> {
    recharger("reload_compression_config_from_disk échoué");
    void rep.headers({ "Cache-Control": "no-cache" });
    return champsCompression();
  }

  async function ecrireCompression(req: FastifyRequest): Promise<Dict> {
    const corps = parseBody(req, schemaCorpsCompressionConfig);
    recharger("reload avant POST échoué");
    const c = { ...config };
    const avant = champsCompression();
    c.COMPRESSION_ENABLED = corps.enabled ?? c.COMPRESSION_ENABLED;
    c.COMPRESSION_KEEP_RECENT = bounded(corps.keep_recent_turns, 2, 50, c.COMPRESSION_KEEP_RECENT);
    c.COMPRESSION_KEEP_BRIDGE = bounded(corps.keep_bridge_turns, 0, 20, c.COMPRESSION_KEEP_BRIDGE);
    c.COMPRESSION_EXTERNAL_MODEL = (corps.external_model ?? "").trim();
    let url = (corps.endpoint_url ?? "").trim();
    if (url) {
      const bas = url.toLowerCase();
      if (!bas.includes("/v1/chat/completions") && !bas.includes("/chat/completions"))
        url = `${trimEndChars(url, "/")}/v1/chat/completions`;
    }
    c.COMPRESSION_ENDPOINT_URL = url;
    c.COMPRESSION_ENDPOINT_MODEL = (corps.endpoint_model ?? "").trim();
    c.COMPRESSION_ENDPOINT_TIMEOUT_SEC = bounded(
      corps.endpoint_timeout_sec,
      10,
      600,
      c.COMPRESSION_ENDPOINT_TIMEOUT_SEC,
    );
    c.COMPRESSION_MAX_PER_CHAT = bounded(corps.max_per_chat, 0, 10, c.COMPRESSION_MAX_PER_CHAT);
    c.COMPACTION_BUFFER_TOKENS = Math.max(
      0,
      bounded(corps.buffer_tokens, 0, 1_000_000, c.COMPACTION_BUFFER_TOKENS),
    );
    c.COMPACTION_PARTIAL_TARGET_RATIO = bounded(
      corps.partial_target_ratio,
      0.2,
      0.9,
      c.COMPACTION_PARTIAL_TARGET_RATIO,
    );
    if (corps.threshold_pct !== undefined) {
      const v = bounded(corps.threshold_pct, 0, 100, c.COMPACTION_THRESHOLD_PCT);
      c.COMPACTION_THRESHOLD_PCT = v <= 0 ? 0 : Math.max(30, v);
    }
    if (corps.threshold_tokens !== undefined) {
      const v = bounded(corps.threshold_tokens, 0, 4_000_000, c.COMPACTION_THRESHOLD_TOKENS);
      c.COMPACTION_THRESHOLD_TOKENS = v <= 0 ? 0 : Math.max(2_048, v);
    }
    await bestEffort("[admin] LLM client close", fermerClient);
    try {
      await sousVerrouConfigJson(() => {
        const cfg = lireConfigPourEcrire();
        const llm = sectionDict(cfg, "llm");
        const comp = sectionDict(llm, "compression");
        const champs = champsCompression(c);
        for (const cle of [
          "enabled",
          "keep_recent_turns",
          "keep_bridge_turns",
          "external_model",
          "endpoint_url",
          "endpoint_model",
          "endpoint_timeout_sec",
          "max_per_chat",
        ])
          comp[cle] = champs[cle];
        for (const morte of MORTES) delete comp[morte];
        const compaction = sectionDict(llm, "compaction");
        for (const cle of ["buffer_tokens", "partial_target_ratio", "threshold_pct", "threshold_tokens"])
          compaction[cle] = champs[cle];
        writeConfigJson(cfg);
      });
      marquerCompressionAJour();
    } catch (e) {
      if (e instanceof HttpError) throw e;
      dep.journal.warn(
        `[admin] persist compression_config échoué : ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    for (const k of Object.keys(c))
      if (k.startsWith("COMPRESSION_") || k.startsWith("COMPACTION_")) (config as Dict)[k] = (c as Dict)[k];
    auditer(req, "admin.config.compression", { ...diffConfig(avant, champsCompression()) });
    return champsCompression();
  }

  async function lireFichier(req: FastifyRequest): Promise<Dict> {
    const { type } = parseParams(req, { query: { type: textParam() } }).query;
    if (type !== "main") throw new HttpError(400, "Unknown config type");
    const chemin = config.CONFIG_JSON_PATH;
    if (statIfPresent(chemin) === undefined) return { content: "{}" };
    let contenu: string;
    try {
      contenu = STRICT_UTF8.decode(readFileSync(chemin));
    } catch (e) {
      throw new HttpError(500, `Error reading file: ${messageDe(e, chemin)}`);
    }
    return { content: shownFileText(contenu) };
  }

  async function ecrireFichier(req: FastifyRequest): Promise<Dict> {
    const { content: contenu } = parseBody(req, schemaCorpsFichierConfig);
    let entrant: unknown;
    try {
      entrant = JSON.parse(contenu);
    } catch (e) {
      if (e instanceof SyntaxError) throw new HttpError(400, "Syntaxe JSON invalide.");
      throw e;
    }
    if (!estDict(entrant)) throw new HttpError(400, "Le contenu doit être un objet JSON.");
    if (tropProfond(entrant)) throw new HttpError(400, MESSAGE_TROP_PROFOND);
    const chemin = config.CONFIG_JSON_PATH;
    let avantDisque: Dict = {};
    let ecrit: unknown = {};
    await sousVerrouConfigJson(() => {
      let disque: unknown = {};
      if (statIfPresent(chemin) !== undefined) {
        try {
          disque = JSON.parse(STRICT_UTF8.decode(readFileSync(chemin)));
        } catch (e) {
          if (!(e instanceof SyntaxError)) throw e;
          warnThrottled("[admin] save config-file: config.json is not valid JSON", e);
          disque = null;
        }
      }
      const disqueLu = estDict(disque);
      // A mask keeps the stored value; over a file that cannot be read there is none to keep.
      if (!disqueLu && carriesMask(entrant)) {
        dep.journal.warn(
          "[admin] save config-file: config.json cannot be read, a save carrying masked values is refused",
        );
        throw new HttpError(409, UNREADABLE_FILE_MASK_REFUSAL);
      }
      if (!disqueLu) disque = {};
      avantDisque = disque as Dict;
      const unmatched = restoreMasks(entrant, disque);
      if (unmatched.length) throw new HttpError(400, unmatchedMaskRefusal(unmatched, cheminLisible));
      let texte: string;
      try {
        if (Object.hasOwn(entrant, "llm") && !estDict(entrant["llm"])) entrant["llm"] = {};
        const restaures = applySectionOwnership(entrant, disque as Dict, disqueLu);
        if (restaures.length)
          dep.journal.info(
            `[admin] save config-file : ${restaures.length} section(s) restaurée(s) depuis le disque (le formulaire en portait une copie périmée) : ${restaures.join(", ")}`,
          );
        const llm = entrant["llm"];
        if (estDict(llm) && Object.keys(llm).length === 0) delete entrant["llm"];
        texte = `${JSON.stringify(entrant, null, 2)}\n`;
      } catch (e) {
        dep.journal.warn(
          `[admin] save config-file : fusion échouée, rien n'est écrit (${(e instanceof Error ? e.message : String(e)).slice(0, 200)})`,
        );
        throw new HttpError(500, "Enregistrement impossible : le fichier n'a pas été modifié.");
      }
      const geres = cheminsGeresChanges(entrant, avantDisque);
      if (geres.length) throw new HttpError(400, refusGereInstallation(geres));
      try {
        copierConfigJson(chemin);
        writeTextAtomic(chemin, texte);
      } catch (e) {
        throw new HttpError(500, `Error writing file: ${messageDe(e, chemin)}`);
      }
      ecrit = entrant;
    });
    invalidateConfigCache();
    auditer(req, "admin.config.file_save", { ...diffConfig(avantDisque, estDict(ecrit) ? ecrit : {}) });
    return { ok: true };
  }

  async function modifierChamps(req: FastifyRequest, rep: FastifyReply): Promise<FastifyReply | Dict> {
    const corps = parseBody(req, schemaCorpsModificationConfig);
    const changements = corps.changes;
    const force = corps.force === true;
    if (!changements.length) throw new HttpError(400, "Aucune modification à enregistrer.");
    if (changements.length > PATCH_MAX_CHANGES)
      throw new HttpError(400, "Trop de modifications en une fois.");
    const lus: [string[], ConfigChange][] = [];
    for (const c of changements) {
      if (!PATCH_PATH_RE.test(c.path))
        throw new HttpError(400, `Chemin de réglage invalide : ${JSON.stringify(c.path)}`);
      if (!Object.hasOwn(c, "to") && c.delete !== true)
        throw new HttpError(400, `Valeur manquante pour ${c.path}.`);
      if (tropProfond(c.to)) throw new HttpError(400, MESSAGE_TROP_PROFOND);
      lus.push([c.path.split("."), c]);
    }
    const possedes = lus.filter(([p]) => touchesOwned(p)).map(([p]) => p.join("."));
    if (possedes.length)
      return rep.code(400).send({
        detail: `Réglé par un autre écran : ${possedes.join(", ")}.`,
        paths: possedes,
      });
    const sections = lus.filter(([p]) => isAboveProtectedKey(p)).map(([p]) => p.join("."));
    if (sections.length)
      return rep.code(400).send({ detail: wholeSectionRefusal(sections), paths: sections });
    const chemin = config.CONFIG_JSON_PATH;
    let ecrits: ReturnType<typeof diffConfig> = { changes: [] };
    const issue = await sousVerrouConfigJson((): IssuePatch => {
      let disque: unknown = {};
      let texte = "{}";
      if (statIfPresent(chemin) !== undefined) {
        try {
          texte = STRICT_UTF8.decode(readFileSync(chemin)) || "{}";
          disque = JSON.parse(texte);
        } catch (e) {
          if (e instanceof SyntaxError) return ["illisible"];
          throw e;
        }
        if (!estDict(disque)) disque = {};
      }
      const d = disque as Dict;
      const items = lus.filter(([p]) => isThroughSecretList(d, p)).map(([p]) => p.join("."));
      if (items.length) return ["item", items];
      const sections = lus.filter(([p]) => replacesMaskedValues(d, p)).map(([p]) => p.join("."));
      if (sections.length) return ["section", sections];
      if (!force) {
        // Starting values are those of the masked view the console reads; a conflict answers from that view too.
        const [shown] = masquerSecrets(d);
        const conflits: Dict[] = [];
        for (const [parties, c] of lus) {
          if (estSecretMasque(parties)) continue;
          const [trouve, actuel] = shownPath(shown, d, parties);
          if (c.from_absent === true) {
            if (trouve) conflits.push({ path: parties.join("."), current: actuel });
          } else if (Object.hasOwn(c, "from")) {
            if (!trouve || !sameValue(actuel, shownAt(c.from, parties)))
              conflits.push({ path: parties.join("."), current: trouve ? actuel : null, absent: !trouve });
          }
        }
        if (conflits.length) return ["conflit", conflits];
      }
      const vise: Dict = {};
      const unmatched: UnmatchedMask[] = [];
      const values = lus.map(([parties, c]): unknown => {
        if (c.delete === true) return undefined;
        const [value, missing] = restoreChangeMasks(c.to, d, parties);
        unmatched.push(...missing);
        plant(vise, parties, value);
        return value;
      });
      if (unmatched.length) return ["unmatched", unmatched];
      const geres = cheminsGeresChanges(vise, d);
      if (geres.length) return ["gere", geres];
      // Copie relue avant modification : le journal compare les deux configs entières, secrets masqués à toute profondeur.
      const relu: unknown = JSON.parse(texte);
      const avant = estDict(relu) ? relu : {};
      lus.forEach(([parties, c], i) => {
        if (c.delete === true) removePath(d, parties);
        else plant(d, parties, values[i]);
      });
      ecrits = diffConfig(avant, d);
      copierConfigJson(chemin);
      writeTextAtomic(chemin, `${JSON.stringify(d, null, 2)}\n`);
      return ["ok", lus.length];
    });
    if (issue[0] === "illisible") throw new HttpError(500, CONFIG_ILLISIBLE);
    if (issue[0] === "gere")
      return rep.code(400).send({ detail: refusGereInstallation(issue[1]), paths: issue[1] });
    if (issue[0] === "item")
      return rep.code(400).send({ detail: listItemRefusal(issue[1]), paths: issue[1] });
    if (issue[0] === "section")
      return rep.code(400).send({ detail: wholeSectionRefusal(issue[1]), paths: issue[1] });
    if (issue[0] === "unmatched") return rep.code(400).send(unmatchedReply(issue[1]));
    if (issue[0] === "conflit")
      return rep.code(409).send({ detail: "Modifié ailleurs entre-temps.", conflicts: issue[1] });
    invalidateConfigCache();
    auditer(req, "admin.config.patch", { force, ...ecrits });
    dep.journal.info(
      `[admin] config PATCH${force ? " (forcé)" : ""} : ${issue[1]} champ(s) — ${lus
        .map(([p]) => cheminLisible(p))
        .join(", ")
        .slice(0, 400)}`,
    );
    return { ok: true, applied: issue[1] };
  }

  return {
    nom: "admin-config",
    routes: [
      route("GET", "/api/admin/compression-config", "staff", lireCompression),
      route("POST", "/api/admin/compression-config", "admin", ecrireCompression),
      route("GET", "/api/admin/config-file", "admin", lireFichier),
      route("POST", "/api/admin/config-file", "admin", ecrireFichier),
      route("PATCH", "/api/admin/config", "admin", modifierChamps),
    ],
  };
}

export const module: CoreModule = {
  name: "admin-config",
  routes: (ctx) => creerFamilleAdminConfig({ journal: ctx.journal.child({ domaine: "admin" }) }),
};

// SPDX-License-Identifier: MIT
/** apps/core/src/llm/profils.ts — profil de chaque type de moteur déclaré (llama.cpp, vLLM, SGLang, générique) : adresses, capacités, métriques, drapeaux de lancement, dialecte ; aucune détection, le type déclaré fait foi. */
import { typeMoteurLlama } from "@elpis/config";
import { estDict } from "@elpis/common";

export type TypeMoteur = "llamacpp" | "vllm" | "sglang" | "generic";

/** Adresses dérivées de la racine du serveur (sans `/v1`) ; `null` = le moteur ne l'expose pas. */
interface CheminsMoteur {
  readonly chat: string;
  readonly modeles: string;
  readonly sante: string | null;
  readonly version: string | null;
  readonly infos: string | null;
  readonly infosModele: string | null;
  readonly metriques: string | null;
  readonly tokenisation: string | null;
  readonly gabarit: string | null;
  readonly chargement: string | null;
  readonly dechargement: string | null;
  readonly slots: string | null;
  readonly infill: string | null;
}

/** `props` : `/props` de llama.cpp ; `modeles` : `max_model_len` de `/v1/models` ; `aucune` : déclarée ou devinée. */
export type SourceContexte = "props" | "modeles" | "aucune";
/** Corps de `/tokenize` : `{content, add_special}` (llama.cpp) ou `{prompt | messages, add_special_tokens}` (vLLM, SGLang). */
type FormeTokenisation = "llamacpp" | "openai";

export interface CapacitesMoteur {
  /** `/props` (gabarit, échantillonnage, build, slots) : llama.cpp seulement. */
  readonly props: boolean;
  readonly contexte: SourceContexte;
  readonly tokenisation: FormeTokenisation | null;
  /** Le moteur rend le prompt d'une conversation et le compte en un appel (sinon `/apply-template` puis `/tokenize`). */
  readonly tokenisationMessages: boolean;
  /** Charger et décharger un modèle : llama.cpp en mode routeur (rôle lu sur `/props`). */
  readonly chargement: boolean;
  readonly slots: boolean;
  /** Session de flux reprenable, arrêt et fin de réflexion côté moteur (llama.cpp récent). */
  readonly fluxReprenable: boolean;
  /** Un 503 ou un redémarrage s'attend en sondant la santé. */
  readonly attenteSante: boolean;
  /** Le gabarit reçoit le `reasoning_content` des messages assistant (llama.cpp, SGLang) : « Raisonnement conservé » peut lui rendre la réflexion des tours d'outils. */
  readonly reflexionRenvoyee: boolean;
  /** Tout modèle annoncé par `/v1/models` est en mémoire (un seul modèle servi, pas de chargement à la demande). */
  readonly modelesServisCharges: boolean;
  /** `usage.prompt_tokens_details.cached_tokens` : toujours rendu, sur option du serveur, ou jamais connu. */
  readonly jetonsEnCache: "toujours" | "option" | "inconnu";
  /** Aucun `timings` en flux : Elpis mesure le délai du premier jeton et la génération (vLLM, SGLang). */
  readonly timingsMesures: boolean;
}

/** Noms Prometheus normalisés (`:` → `_`) lus par la jauge et l'état du moteur. */
interface MetriquesMoteur {
  readonly enCours: string | null;
  readonly enAttente: string | null;
  /** Occupation du cache KV en fraction (0 à 1). */
  readonly kvRatio: string | null;
  readonly kvUtilises: string | null;
  readonly kvTotal: string | null;
  /** Métrique d'information portant `kv_cache_size_tokens`, sinon `num_gpu_blocks` × `block_size` (vLLM). */
  readonly kvInfo: string | null;
  readonly debit: string | null;
  readonly jetonsGeneres: string | null;
  readonly tauxCache: string | null;
  readonly cacheRequetes: string | null;
  readonly cacheSucces: string | null;
  /** Histogramme du délai du premier jeton : base du nom, `_sum` et `_count` lus. */
  readonly ttft: string | null;
  /** Compteur des jetons de prefill calculés, restreint aux échantillons portant `etiquettesPrefill`. */
  readonly prefillJetons: string | null;
  readonly etiquettesPrefill: Readonly<Record<string, string>> | null;
  /** Étiquette d'une réplique de données (`dp_rank` de SGLang) : sommée entre répliques, maximum dans une réplique (rangs TP en double). */
  readonly etiquetteReplique: string | null;
  /** Statut HTTP de `/metrics` quand le serveur est lancé sans métriques (501 llama.cpp, 404 vLLM et SGLang). */
  readonly statutDesactivees: number | null;
}

/** Conseil de lancement quand une capacité manque (option exacte du moteur) ; `null` = rien à conseiller. */
interface DrapeauxMoteur {
  readonly metriques: string | null;
  readonly jetonsEnCache: string | null;
  readonly reflexion: string | null;
  readonly outils: string | null;
  readonly cle: string | null;
  readonly concurrence: string | null;
}

/** Champs de requête gardés en plus du standard OpenAI : tous dans le `ChatCompletionRequest` de vLLM 0.31 et de SGLang 0.5.21. */
export const CHAMPS_DIALECTE_ETENDU: ReadonlySet<string> = new Set([
  "chat_template_kwargs",
  "reasoning_effort",
  "top_k",
  "min_p",
  "repetition_penalty",
]);

/** Valeurs de `reasoning_effort` acceptées par les deux moteurs (et connues de l'interface). */
export const EFFORTS_DIALECTE_ETENDU: readonly string[] = [
  "none",
  "minimal",
  "low",
  "medium",
  "high",
  "xhigh",
];

/** Champs de réflexion d'une réponse, dans l'ordre lu : `reasoning_content` (llama.cpp, SGLang), puis `reasoning` (vLLM). */
export const CHAMPS_REFLEXION: readonly string[] = ["reasoning_content", "reasoning"];

const AUCUN_CHAMP: ReadonlySet<string> = new Set();

/** Dialecte de requête et de réponse du moteur. */
interface DialecteMoteur {
  /** Tous les champs llama.cpp gardés : `sanitizePayload` n'y touche pas. */
  readonly natif: boolean;
  /** Dialecte OpenAI étendu (vLLM, SGLang) : interrupteur `chat_template_kwargs.enable_thinking`, effort, échantillonnage étendu. */
  readonly etendu: boolean;
  /** Champs gardés en plus du standard OpenAI. */
  readonly champsEtendus: ReadonlySet<string>;
  /** Valeurs de `reasoning_effort` offertes ; `null` = aucune par le dialecte. */
  readonly efforts: readonly string[] | null;
  /** Champs lus pour la réflexion d'une réponse. */
  readonly champsReflexion: readonly string[];
  /** Champ de la limite de réflexion d'une requête (chemin pointé) ; `null` : le moteur n'en a pas. */
  readonly champBudget: string | null;
}

const DIALECTE_STANDARD: DialecteMoteur = {
  natif: false,
  etendu: false,
  champsEtendus: AUCUN_CHAMP,
  efforts: null,
  champsReflexion: CHAMPS_REFLEXION,
  champBudget: null,
};

const DIALECTE_ETENDU: DialecteMoteur = {
  natif: false,
  etendu: true,
  champsEtendus: CHAMPS_DIALECTE_ETENDU,
  efforts: EFFORTS_DIALECTE_ETENDU,
  champsReflexion: CHAMPS_REFLEXION,
  champBudget: null,
};

/** Dialecte étendu qui limite la réflexion par `champ` (premier niveau du corps, ou `parent.clé`). */
function etenduAvecBudget(champ: string): DialecteMoteur {
  const racine = champ.split(".")[0] ?? champ;
  return {
    ...DIALECTE_ETENDU,
    champsEtendus: new Set([...CHAMPS_DIALECTE_ETENDU, racine]),
    champBudget: champ,
  };
}

export interface ProfilMoteur {
  readonly type: TypeMoteur;
  readonly libelle: string;
  readonly portParDefaut: number;
  readonly chemins: CheminsMoteur;
  readonly capacites: CapacitesMoteur;
  readonly metriques: MetriquesMoteur;
  readonly drapeaux: DrapeauxMoteur;
  readonly dialecte: DialecteMoteur;
}

const SANS_METRIQUES: MetriquesMoteur = {
  enCours: null,
  enAttente: null,
  kvRatio: null,
  kvUtilises: null,
  kvTotal: null,
  kvInfo: null,
  debit: null,
  jetonsGeneres: null,
  tauxCache: null,
  cacheRequetes: null,
  cacheSucces: null,
  ttft: null,
  prefillJetons: null,
  etiquettesPrefill: null,
  etiquetteReplique: null,
  statutDesactivees: null,
};

const OPENAI = { chat: "/v1/chat/completions", modeles: "/v1/models" } as const;

function figer<T extends object>(o: T): T {
  for (const v of Object.values(o)) if (v !== null && typeof v === "object") figer(v as object);
  return Object.freeze(o);
}

/** La table unique : une entrée par type déclarable dans `llama.engine` ou un connecteur. */
export const PROFILS: Readonly<Record<TypeMoteur, ProfilMoteur>> = figer({
  llamacpp: {
    type: "llamacpp",
    libelle: "llama.cpp",
    portParDefaut: 8080,
    chemins: {
      ...OPENAI,
      sante: "/health",
      version: "/props",
      infos: "/props",
      infosModele: null,
      metriques: "/metrics",
      tokenisation: "/tokenize",
      gabarit: "/apply-template",
      chargement: "/models/load",
      dechargement: "/models/unload",
      slots: "/slots",
      infill: "/infill",
    },
    capacites: {
      props: true,
      contexte: "props",
      tokenisation: "llamacpp",
      tokenisationMessages: false,
      chargement: true,
      slots: true,
      fluxReprenable: true,
      attenteSante: true,
      reflexionRenvoyee: true,
      modelesServisCharges: false,
      jetonsEnCache: "toujours",
      timingsMesures: false,
    },
    metriques: {
      ...SANS_METRIQUES,
      enCours: "llamacpp_requests_processing",
      enAttente: "llamacpp_requests_deferred",
      kvUtilises: "llamacpp_kv_cache_tokens",
      kvTotal: "llamacpp_n_ctx_total",
      debit: "llamacpp_predicted_tokens_seconds",
      statutDesactivees: 501,
    },
    drapeaux: {
      metriques: "ajoutez --metrics",
      jetonsEnCache: null,
      reflexion: null,
      outils: null,
      cle: "--api-key",
      concurrence: "--parallel",
    },
    dialecte: { ...DIALECTE_STANDARD, natif: true, champBudget: "thinking_budget_tokens" },
  },
  vllm: {
    type: "vllm",
    libelle: "vLLM",
    portParDefaut: 8000,
    chemins: {
      ...OPENAI,
      sante: "/health",
      version: "/version",
      infos: null,
      infosModele: null,
      metriques: "/metrics",
      tokenisation: "/tokenize",
      gabarit: null,
      chargement: null,
      dechargement: null,
      slots: null,
      infill: null,
    },
    capacites: {
      props: false,
      contexte: "modeles",
      tokenisation: "openai",
      tokenisationMessages: true,
      chargement: false,
      slots: false,
      fluxReprenable: false,
      attenteSante: true,
      reflexionRenvoyee: false,
      modelesServisCharges: true,
      jetonsEnCache: "option",
      timingsMesures: true,
    },
    metriques: {
      ...SANS_METRIQUES,
      enCours: "vllm_num_requests_running",
      enAttente: "vllm_num_requests_waiting",
      kvRatio: "vllm_kv_cache_usage_perc",
      kvInfo: "vllm_cache_config_info",
      jetonsGeneres: "vllm_generation_tokens_total",
      cacheRequetes: "vllm_prefix_cache_queries_total",
      cacheSucces: "vllm_prefix_cache_hits_total",
      ttft: "vllm_time_to_first_token_seconds",
      statutDesactivees: 404,
    },
    drapeaux: {
      metriques: "retirez --disable-log-stats",
      jetonsEnCache: "ajoutez --enable-prompt-tokens-details",
      reflexion: "ajoutez --reasoning-parser <nom> (qwen3, deepseek_r1, openai_gptoss…)",
      outils:
        "ajoutez --enable-auto-tool-choice --tool-call-parser <nom> (hermes, llama3_json, qwen3_coder…)",
      cle: "--api-key",
      concurrence: "--max-num-seqs",
    },
    dialecte: etenduAvecBudget("thinking_token_budget"),
  },
  sglang: {
    type: "sglang",
    libelle: "SGLang",
    portParDefaut: 30000,
    chemins: {
      ...OPENAI,
      sante: "/health",
      version: "/server_info",
      infos: "/server_info",
      infosModele: "/model_info",
      metriques: "/metrics",
      tokenisation: "/v1/tokenize",
      gabarit: null,
      chargement: null,
      dechargement: null,
      slots: null,
      infill: null,
    },
    capacites: {
      props: false,
      contexte: "modeles",
      tokenisation: "openai",
      tokenisationMessages: true,
      chargement: false,
      slots: false,
      fluxReprenable: false,
      attenteSante: true,
      reflexionRenvoyee: true,
      modelesServisCharges: true,
      jetonsEnCache: "option",
      timingsMesures: true,
    },
    metriques: {
      ...SANS_METRIQUES,
      enCours: "sglang_num_running_reqs",
      enAttente: "sglang_num_queue_reqs",
      kvRatio: "sglang_token_usage",
      kvUtilises: "sglang_kv_used_tokens",
      kvTotal: "sglang_max_total_num_tokens",
      debit: "sglang_gen_throughput",
      statutDesactivees: 404,
      jetonsGeneres: "sglang_generation_tokens_total",
      tauxCache: "sglang_cache_hit_rate",
      ttft: "sglang_time_to_first_token_seconds",
      prefillJetons: "sglang_realtime_tokens_total",
      etiquettesPrefill: { mode: "prefill_compute" },
      etiquetteReplique: "dp_rank",
    },
    drapeaux: {
      metriques: "ajoutez --enable-metrics",
      jetonsEnCache: "ajoutez --enable-cache-report",
      reflexion: "ajoutez --reasoning-parser <nom> (qwen3, deepseek-r1, gpt-oss…)",
      outils:
        "ajoutez --tool-call-parser <nom> (qwen25 pour Qwen3, qwen3_coder pour Qwen3-Coder, glm45, kimi_k2…)",
      cle: "--api-key",
      concurrence: "--max-running-requests",
    },
    dialecte: etenduAvecBudget("custom_params.thinking_budget"),
  },
  generic: {
    type: "generic",
    libelle: "OpenAI-compatible",
    portParDefaut: 8000,
    chemins: {
      ...OPENAI,
      sante: null,
      version: null,
      infos: null,
      infosModele: null,
      metriques: null,
      tokenisation: null,
      gabarit: null,
      chargement: null,
      dechargement: null,
      slots: null,
      infill: null,
    },
    capacites: {
      props: false,
      contexte: "aucune",
      tokenisation: null,
      tokenisationMessages: false,
      chargement: false,
      slots: false,
      fluxReprenable: false,
      attenteSante: false,
      reflexionRenvoyee: false,
      modelesServisCharges: false,
      jetonsEnCache: "inconnu",
      timingsMesures: false,
    },
    metriques: SANS_METRIQUES,
    drapeaux: {
      metriques: null,
      jetonsEnCache: null,
      reflexion: null,
      outils: null,
      cle: null,
      concurrence: null,
    },
    dialecte: DIALECTE_STANDARD,
  },
});

export const TYPES_MOTEUR: readonly TypeMoteur[] = Object.freeze(["llamacpp", "vllm", "sglang", "generic"]);

/** Profile of an already normalised type (built-in engine, connector): exact match, else generic. */
export function profilDuType(type: string): ProfilMoteur {
  return Object.hasOwn(PROFILS, type) ? PROFILS[type as TypeMoteur] : PROFILS.generic;
}

/** Profil d'un type déclaré (`llama.engine` avec ses alias, ou `provider_type` d'un connecteur) ; un fournisseur cloud ou inconnu est générique. */
export function profilDe(type: string | null | undefined): ProfilMoteur {
  const t = typeMoteurLlama(type || "llamacpp");
  return PROFILS[t as TypeMoteur] ?? PROFILS.generic;
}

/** Dialecte étendu de vLLM et SGLang pour ce type exact (comme `provider_type`) ; tout autre type garde le standard. */
export function aDialecteEtendu(providerType: string | null | undefined): boolean {
  return profilDuType(providerType || "").dialecte.etendu;
}

/** Réflexion d'un delta ou d'un message : premier champ non vide de `CHAMPS_REFLEXION` (un seul quand un serveur envoie les deux). */
export function texteReflexion(d: unknown): string {
  if (!estDict(d)) return "";
  for (const cle of CHAMPS_REFLEXION) {
    const v = Object.hasOwn(d, cle) ? d[cle] : undefined;
    if (typeof v === "string" && v) return v;
  }
  return "";
}

/** What the interface reads of a profile: type, label, on-demand loading, window read on the engine. */
export function vuePubliqueProfil(p: ProfilMoteur): {
  type: TypeMoteur;
  libelle: string;
  chargement: boolean;
  contexte: boolean;
} {
  return {
    type: p.type,
    libelle: p.libelle,
    chargement: p.capacites.chargement,
    contexte: p.capacites.contexte !== "aucune",
  };
}

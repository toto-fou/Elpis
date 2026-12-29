// SPDX-License-Identifier: MIT
/** packages/contracts/src/systeme.ts — événements du flux SSE `/api/system-events` (un objet JSON par trame `data`) et leur décodage. */
import { z } from "zod";

import { schemaOrigineTour, schemaResumeJob, schemaResumeReveil } from "./rest/jobs";

const entier = z.number().int();
const dict = z.record(z.string(), z.unknown());

/** Session expirée ou révoquée : le flux se ferme juste après. */
export const schemaSystemeSessionExpiree = z.object({ type: z.literal("session_expired") });
/** Le worker qui porte le flux s'arrête : se reconnecter sans rien afficher. */
export const schemaSystemeRecyclage = z.object({ type: z.literal("worker_recycling") });
/** Journal en direct refusé (plafond d'abonnés atteint) : le flux se ferme juste après. */
export const schemaSystemeJournalIndisponible = z.object({ type: z.literal("log_unavailable") });
/** Journal en direct fermé par le serveur au profit d'un flux plus récent du même compte : ne se rouvre qu'au retour de visibilité. */
export const schemaSystemeJournalRemplace = z.object({ type: z.literal("log_replaced") });
/** Why the server restarts: the interface says it in its language. */
export const schemaRestartReason = z.enum([
  "https_on",
  "https_off",
  "listen_lan",
  "listen_local",
  "database",
]);
export type RestartReason = z.infer<typeof schemaRestartReason>;
export const schemaSystemeRedemarrage = z.object({
  type: z.literal("restart"),
  reason: schemaRestartReason,
  started_at: z.number(),
});
/** Replies are in progress when main stops: those still running at `at` (epoch seconds) are interrupted. */
export const schemaSystemRestartNotice = z.object({ type: z.literal("restart_notice"), at: z.number() });
/** Relayé de main vers la console ; plus émis par le core TS, gardé pour le front qui le traite comme `restart`. */
export const schemaSystemeRedemarrageApp = z.object({
  type: z.literal("app_restarting"),
  message: z.string().optional(),
  force_logout: z.boolean().optional(),
});
/** Relayé de main vers la console ; plus émis par le core TS. */
export const schemaSystemeModeleChange = z.looseObject({ type: z.literal("model_changed") });
/** Ligne de journal, au staff seulement ; `level`, `category`, `service` et `ts` sont recopiés bruts du journal commun. */
export const schemaSystemeJournal = z.object({
  type: z.literal("log"),
  message: z.string(),
  level: z.unknown(),
  category: z.unknown().optional(),
  service: z.unknown().optional(),
  ts: z.unknown().optional(),
});
export const schemaModeleAvecStatut = z.looseObject({ id: z.string() });
/** Profil du moteur déclaré (`llama.engine` ou type du connecteur) tel que l'interface le lit. */
export const schemaMoteurDeclare = z.object({
  type: z.string(),
  libelle: z.string(),
  chargement: z.boolean(),
  contexte: z.boolean(),
});
const nombreNul = z.number().nullable();
/** Charge lue sur les métriques du moteur ; `null` = non exposée. */
export const schemaChargeMoteur = z.object({
  en_cours: nombreNul,
  en_attente: nombreNul,
  debit_tps: nombreNul,
  cache_prefixe_pct: nombreNul,
  ttft_s: nombreNul.optional(),
  prefill_tps: nombreNul.optional(),
});
export const schemaEtatModeles = z.object({
  models: z.array(z.string()),
  models_with_status: z.array(schemaModeleAvecStatut),
  models_loaded: z.array(z.looseObject({ id: z.string() })),
  kv_cache: dict,
  server_reachable: z.boolean(),
  status: z.string(),
  props: dict,
  moteur: schemaMoteurDeclare.optional(),
  charge: schemaChargeMoteur.optional(),
});
export type EtatModeles = z.infer<typeof schemaEtatModeles>;
export const schemaSystemeEtatModeles = z.object({
  type: z.literal("model_status"),
  data: schemaEtatModeles,
});
export const schemaNotificationDirecte = z.object({
  user_id: entier.positive(),
  id: entier.nullable(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  ref_type: z.string(),
  ref_id: z.union([z.string(), entier]).nullable(),
  unread: entier.nonnegative(),
});
export type NotificationDirecte = z.infer<typeof schemaNotificationDirecte>;
export const schemaSystemeNotification = z.object({
  type: z.literal("notification"),
  data: schemaNotificationDirecte,
});

/** A chat run starts or ends, told to every page of the account; `origin`: the user's message or a wake-up. */
export const schemaChatRunEvent = z.object({
  type: z.literal("chat_run"),
  data: z.object({
    chat_id: z.string(),
    run_id: z.string(),
    origin: schemaOrigineTour,
    status: z.enum(["started", "done", "cancelled", "error"]),
  }),
});

/** Job de fond créé ou changé d'état (puce « Tâches de fond », `/jobs`) ; `active` : de la conversation, `active_total` : du compte. */
export const schemaSystemeJob = z.object({
  type: z.literal("chat_job"),
  data: z.object({
    chat_id: z.string(),
    job: schemaResumeJob,
    active: entier.nonnegative(),
    active_total: entier.nonnegative(),
  }),
});
/** Réveil d'une conversation par ses jobs : en file, tour lancé (`run_id`), fini, ou écarté (`reason`, `stopped` : « Arrêter » de l'utilisateur) ; `queued` : réveils en attente du compte. */
export const schemaSystemeReveil = z.object({
  type: z.literal("chat_wake"),
  data: z.object({
    chat_id: z.string(),
    chat_title: z.string(),
    status: z.enum(["queued", "started", "done", "skipped"]),
    run_id: z.string().nullable(),
    wake: schemaResumeReveil,
    queued: entier.nonnegative(),
    reason: z.enum(["wake_disabled", "max_depth", "quota", "chat_deleted", "stopped"]).optional(),
  }),
});

export const schemaEvenementSysteme = z.discriminatedUnion("type", [
  schemaSystemeSessionExpiree,
  schemaSystemeRecyclage,
  schemaSystemeRedemarrage,
  schemaSystemRestartNotice,
  schemaSystemeRedemarrageApp,
  schemaSystemeModeleChange,
  schemaSystemeJournal,
  schemaSystemeJournalIndisponible,
  schemaSystemeJournalRemplace,
  schemaSystemeEtatModeles,
  schemaSystemeNotification,
  schemaChatRunEvent,
  schemaSystemeJob,
  schemaSystemeReveil,
]);
export type EvenementSysteme = z.infer<typeof schemaEvenementSysteme>;
export type TypeEvenementSysteme = EvenementSysteme["type"];

export const TYPES_EVENEMENTS_SYSTEME: readonly TypeEvenementSysteme[] = [
  "session_expired",
  "worker_recycling",
  "restart",
  "restart_notice",
  "app_restarting",
  "model_changed",
  "log",
  "log_unavailable",
  "log_replaced",
  "model_status",
  "notification",
  "chat_run",
  "chat_job",
  "chat_wake",
];

export type DecodageSysteme =
  | { readonly statut: "ok"; readonly evenement: EvenementSysteme }
  | { readonly statut: "inconnu"; readonly type: string }
  | { readonly statut: "invalide"; readonly erreur: string };

/** Décode le texte d'une trame `data` : type inconnu signalé à part (à journaliser), forme invalide jamais acceptée. */
export function decoderEvenementSysteme(donnees: string): DecodageSysteme {
  let brut: unknown;
  try {
    brut = JSON.parse(donnees);
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return { statut: "invalide", erreur: "unreadable JSON" };
  }
  const type = brut !== null && typeof brut === "object" ? (brut as { type?: unknown }).type : undefined;
  if (typeof type !== "string") return { statut: "invalide", erreur: 'field "type" missing' };
  if (!(TYPES_EVENEMENTS_SYSTEME as readonly string[]).includes(type)) return { statut: "inconnu", type };
  const r = schemaEvenementSysteme.safeParse(brut);
  return r.success ? { statut: "ok", evenement: r.data } : { statut: "invalide", erreur: r.error.message };
}

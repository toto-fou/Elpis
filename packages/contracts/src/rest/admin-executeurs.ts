// SPDX-License-Identifier: MIT
/** packages/contracts/src/rest/admin-executeurs.ts — console: executors (Docker sandboxes per account), containers, tool hosts and placements. */
import { z } from "zod";

import { schemaProfilReseau } from "./admin-comptes";
import { dictionnaire, entier, horodatage } from "./commun";

/** `jobs` section (`shell_job` background tasks): nine bounded integers; defaults served if config.json has none. */
export const schemaReglagesJobs = z.object({
  max_per_chat: entier,
  max_per_user: entier,
  max_depth: entier,
  wakes_per_hour: entier,
  max_runtime_h: entier,
  event_max_bytes: entier,
  wake_max_bytes: entier,
  wake_concurrency: entier,
  retention_days: entier,
});
export type ReglagesJobs = z.infer<typeof schemaReglagesJobs>;
export const DEFAUTS_REGLAGES_JOBS: ReglagesJobs = {
  max_per_chat: 3,
  max_per_user: 5,
  max_depth: 5,
  wakes_per_hour: 12,
  max_runtime_h: 24,
  event_max_bytes: 3072,
  wake_max_bytes: 8192,
  wake_concurrency: 1,
  retention_days: 7,
};

/** `disk` section (harness N-08): warning and refusal thresholds as a percentage of the account quota and of the /work volume. */
export const schemaSeuilsDisque = z.object({ warn_pct: entier, refuse_pct: entier });
export type SeuilsDisque = z.infer<typeof schemaSeuilsDisque>;
export const DEFAUTS_SEUILS_DISQUE: SeuilsDisque = { warn_pct: 85, refuse_pct: 97 };

/** Sites and IPv4 addresses under one name, common to every profile. */
export const networkGroupSchema = z.object({
  id: z.string(),
  name: z.string(),
  addresses: z.array(z.string()),
});
export type NetworkGroup = z.infer<typeof networkGroupSchema>;
/** A network profile as the console edits it: the groups it links, not the addresses they hold. */
const editedProfileSchema = schemaProfilReseau
  .omit({ ips: true, domains: true })
  .extend({ groups: z.array(z.string()) });

export const schemaConfigExecuteurs = z.object({
  limits: dictionnaire,
  force_user_docker: z.boolean(),
  idle_kill_hours: entier,
  network_groups: z.array(networkGroupSchema),
  network_profiles: z.array(editedProfileSchema),
  exec_user: z.string(),
  runtime: z.string(),
  extra_run_args: z.array(z.string()),
  /** `sudo` allowed in the sandboxes; absent: yes. */
  allow_sudo: z.boolean().optional(),
  jobs: schemaReglagesJobs.optional(),
  disk: schemaSeuilsDisque.optional(),
});
export type ConfigExecuteurs = z.infer<typeof schemaConfigExecuteurs>;
export const schemaReponseExecuteurs = z.object({ config: schemaConfigExecuteurs, image: z.string() });
/** An account and the network profile of its sandbox: imposed by its rights (`forced`), its own choice (`chosen`), else the isolated one (`default`); listed there too when its profile no longer exists (`gone`), it then reaches nothing. */
export const schemaCompteProfilReseau = z.object({
  user_id: entier,
  username: z.string(),
  profile_id: z.string(),
  origin: z.enum(["forced", "chosen", "default", "gone"]),
});
export type CompteProfilReseau = z.infer<typeof schemaCompteProfilReseau>;
/** What the "host" protection refuses: IPv4 addresses of the machine, loopback excluded. */
export const schemaMachineReseau = z.object({ addresses: z.array(z.string()) });
/** `GET /api/admin/executors/status`: running containers to recreate, accounts per profile, machine listing (`null` if it fails) and tool hosts declared elsewhere than on this machine (`remote_toolhosts`). */
export const schemaReponseEtatExecuteurs = z.object({
  ok: z.literal(true),
  stale_containers: z.array(z.unknown()),
  accounts: z.array(schemaCompteProfilReseau),
  machine: schemaMachineReseau.nullable(),
  remote_toolhosts: z.boolean(),
});
/** Body of `POST /api/admin/executors/network-test`: a destination (`host[:port]` or URL), the network of a profile being edited and every group. */
export const networkTestBodySchema = z.object({
  destination: z.string().max(2048),
  profile: editedProfileSchema.omit({ id: true, name: true, description: true }),
  groups: z.array(networkGroupSchema).max(40),
});
/** What the host would answer, nothing being joined: the destination as read, the rule of @elpis/sandbox that refuses it (`null`: allowed); `browser`: allowed to the browser of the sandbox; `groups`: those that open it on their own, linked to the profile or not; `addable`: a group that held it would open it. */
export const networkTestReplySchema = z.object({
  host: z.string(),
  port: entier,
  refusal: z
    .enum([
      "none",
      "port",
      "list",
      "unknown",
      "dns",
      "ipv6",
      "never",
      "metadata",
      "lan",
      "host",
      "inside",
      "machine",
    ])
    .nullable(),
  browser: z.boolean(),
  groups: z.array(z.string()),
  addable: z.boolean(),
});
export type NetworkTestReply = z.infer<typeof networkTestReplySchema>;
export const schemaCorpsExecuteurs = z.object({ executors: dictionnaire });
/** `stale_containers`: running containers started with old settings. */
export const schemaReponseExecuteursEcrits = z.object({
  ok: z.literal(true),
  config: dictionnaire,
  warnings: z.array(z.string()),
  stale_containers: z.array(z.unknown()),
});

/** Daemon unreachable: `error` and `hint`; otherwise version, image and its load state. */
export const schemaReponseSanteDocker = z.union([
  z.object({ daemon_ok: z.literal(false), error: z.string(), hint: z.string() }),
  z.object({
    daemon_ok: z.literal(true),
    server_version: z.unknown(),
    image: z.string(),
    image_loaded: z.boolean(),
    archive_available: z.boolean(),
    archive_path: z.string().nullable(),
    image_load_state: z.looseObject({ status: z.string() }),
  }),
]);

export const schemaConteneurBac = z.object({
  id: z.string(),
  name: z.string(),
  image: z.string(),
  state: z.string(),
  status: z.string(),
  created: z.string(),
  user_id: entier.nullable(),
  username: z.string().nullable(),
  /** When it started, or stopped if it does not run; `null`: never. */
  since: horodatage.nullable(),
  /** Memory it takes, without the cache of its files; `null` when it does not run. */
  memory_bytes: entier.nullable(),
});
export const schemaReponseConteneurs = z.object({ containers: z.array(schemaConteneurBac), count: entier });
export const schemaReponseNettoyageBacs = z.object({ ok: z.literal(true), stopped: z.array(z.unknown()) });

export const schemaHoteOutils = z.object({
  id: z.string(),
  url: z.string(),
  has_token: z.boolean(),
  relay: z.unknown(),
  reachable: z.boolean().nullable(),
  health: z.looseObject({ families: z.array(z.string()).optional() }).nullable(),
  error: z.string().optional(),
  accounts: entier,
});
export const schemaPlacement = z.object({
  user_id: entier,
  host_id: z.string(),
  created_at: horodatage,
  updated_at: horodatage,
  username: z.string(),
});
export const schemaReponseHotesOutils = z.object({
  ok: z.literal(true),
  hosts: z.array(schemaHoteOutils),
  placement: dictionnaire,
  placements: z.array(schemaPlacement),
});
export type ReponseHotesOutils = z.infer<typeof schemaReponseHotesOutils>;
export const schemaCorpsPlacement = z.object({ host_id: z.string() });
export const schemaReponsePlacement = z.object({ ok: z.literal(true), user_id: entier, host_id: z.string() });
/** Report of the sandbox migration to the target host (free-form fields). */
export const schemaReponseMigrationPlacement = z.looseObject({ ok: z.literal(true) });

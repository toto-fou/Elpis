// SPDX-License-Identifier: MIT
/** apps/core/test/admin/admin-executeurs.test.ts — `/api/admin` des exécuteurs et des hôtes d'outils rejoué contre le routeur admin Python (vecteurs, faux docker, faux hôtes) sur SQLite et PostgreSQL ; empreintes netcfg, images, verrou de cycle de vie, délais Docker, migration sans affectation. */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import type * as Dns from "node:dns/promises";
import type { ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";

import { parseStoredSettings, signerSession } from "@elpis/auth";
import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import {
  DEFAUTS_DISQUE,
  DOMAIN_RE,
  etiquetteNetcfg,
  netcfgHash,
  plagesRefusees,
  RUN_SPEC,
} from "@elpis/sandbox";
import { adresseIpOuNul, pyJsonDumps, pyJsonLoads } from "@elpis/common";
import type { AdresseIp } from "@elpis/common";
import { DEFAUTS_SEUILS_DISQUE } from "@elpis/contracts";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import type { Base } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { oublierConfigurationAudit } from "@elpis/security";
import type { HoteMachine } from "@elpis/security";
import { avecVerrou } from "@elpis/locks";
import type { FastifyInstance, LightMyRequestResponse } from "fastify";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  conteneursPerimes,
  configAssainie,
  oublierEtatDomaines,
  profilsAssainis,
  vueExecuteurs,
} from "../../src/admin/executeurs";
import { DEFAUTS_JOBS } from "../../src/jobs/reglages";
import { remplacerBase } from "../../src/base";
import { composer } from "../../src/composition";
import { creerFamilleAdminExecuteurs } from "../../src/admin/routes-executeurs";
import { creerAppToolhost } from "../../../toolhost/src/app";
import { delaisDocker, routesConsole } from "../../../toolhost/src/sandbox/console";
import { configParDefaut } from "../../../toolhost/src/config";
import { appTest, journalMuet, lignesAuditRecentes } from "../aides";
import { FauxServeur } from "../llm/faux-serveur";
import type { RequeteRecue } from "../llm/faux-serveur";
import { configuredImage, executorsSection, profilReseauDepuis } from "@elpis/sandbox/test";
import { oublierManifeste } from "@elpis/mcp";

type Dict = Record<string, unknown>;

/** Noms résolus par le test (documentation IPv4) ; les autres passent par le vrai résolveur. */
const noms = vi.hoisted(() => ({ table: {} as Record<string, string[]> }));
vi.mock("node:dns/promises", async (original) => {
  const reel = await original<typeof Dns>();
  return {
    ...reel,
    lookup: (nom: string, ...reste: unknown[]) =>
      nom in noms.table
        ? Promise.resolve(noms.table[nom]?.map((address) => ({ address, family: 4 })))
        : (reel.lookup as (...a: unknown[]) => unknown)(nom, ...reste),
  };
});

/** Écarts propres au TS (tâches de fond `shell_job`, seuils disque du harnais N-08) : la vue GET des exécuteurs porte les sections `jobs` et `disk`, défauts compris. */
function avecSectionJobs(
  methode: string,
  chemin: string,
  attendu: { statut: number; corps: string } | null | undefined,
): unknown {
  // Deviation: a host's `relay` that is not a boolean is left out of the manifest, so the host list shows it unset.
  if (attendu !== null && attendu !== undefined)
    attendu = { ...attendu, corps: attendu.corps.replaceAll('"relay":"oui"', '"relay":null') };
  if (methode !== "GET" || chemin !== "/api/admin/executors" || attendu?.statut !== 200) return attendu;
  return {
    ...attendu,
    corps: attendu.corps.replace(
      '},"image":',
      `,"allow_sudo":true,"jobs":${JSON.stringify(DEFAUTS_JOBS)},"disk":${JSON.stringify(DEFAUTS_DISQUE)}},"image":`,
    ),
  };
}
/** Recorded cases read differently since the executors section goes through the config schema (decisions-4.4.md): what they give now and why. */
/** The recorded 400 messages about a profile quote a value as a Python repr ('a', None); they now quote it as JSON text ("a", null). */
function jsonSpelledProfileError(r: unknown): unknown {
  if (
    r === null ||
    typeof r !== "object" ||
    !("corps" in r) ||
    typeof r.corps !== "string" ||
    !("statut" in r)
  )
    return r;
  const warnings = r.corps.replace(/(Profil )'([^'\\]*)'/gu, '$1\\"$2\\"');
  if (r.statut !== 400 || !/rofil/u.test(r.corps)) return { ...r, corps: warnings };
  return { ...r, corps: r.corps.replace(/'([^'\\]*)'/gu, '\\"$1\\"').replace(/ None\b/gu, " null") };
}

const SCHEMA_DIFFERENCES: {
  readonly hashes: Readonly<Record<string, readonly [hash: string, rule: string]>>;
  readonly images: Readonly<Record<string, readonly [image: string, rule: string]>>;
  readonly steps: Readonly<
    Record<number, readonly [response: { statut: number; corps: string }, rule: string]>
  >;
  /** Calls of the vector the code no longer makes, by their index in the recorded list. */
  readonly skippedDockerCalls: readonly { readonly at: readonly number[]; readonly rule: string }[];
  readonly dockerCalls: readonly {
    readonly at: number;
    readonly calls: readonly string[];
    readonly rule: string;
  }[];
} = {
  hashes: {
    b: ["2c827aa49932", "a port is a safe integer or integer text: 3.9 is not read and is left out"],
  },
  images: {
    "5": ["elpis/sandbox:1.8.0", "an image is text: a number or a boolean takes the shipped image"],
    "1.0": ["elpis/sandbox:1.8.0", "an image is text: a number or a boolean takes the shipped image"],
    True: ["elpis/sandbox:1.8.0", "an image is text: a number or a boolean takes the shipped image"],
  },
  steps: {
    54: [
      { statut: 400, corps: '{"detail":"runtime invalide (lettres, chiffres, . _ - uniquement)"}' },
      "a field of another form (a number, a boolean, a fraction for a port, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion (was: numbers in text fields reach the reader as plain JSON numbers: 1.0 is 1, 1e+16 is 10000000000000000)",
    ],
    53: [
      { statut: 400, corps: '{"detail":"extra_run_args doit être une liste de chaînes"}' },
      "a field of another form (a number, a boolean, a fraction for a port, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion",
    ],
    49: [
      {
        statut: 200,
        corps:
          '{"config":{"limits":{"memory_mb":1024,"cpu_quota_pct":50,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":6,"network_profiles":[{"id":"isolated","name":"Isolé","mode":"none","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]},{"id":"web","name":"Web","mode":"allowlist_ip","ips":["10.0.0.0/8"],"description":"","domains":["pypi.org"],"ports":[443],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]},{"id":"lan","name":"LAN","mode":"bridge","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]}],"exec_user":"1000:1000","runtime":"runsc","extra_run_args":[],"allow_sudo":true,"jobs":{"max_per_chat":3,"max_per_user":5,"max_depth":5,"wakes_per_hour":12,"max_runtime_h":24,"event_max_bytes":3072,"wake_max_bytes":8192,"wake_concurrency":1,"retention_days":7},"disk":{"warn_pct":85,"refuse_pct":97}},"image":"registre.lan:5000/outils/bac:2"}',
      },
      "a field of another form (a number, a boolean, a fraction for a port, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion (was: the stored section was not rewritten by the refused save)",
    ],
    47: [
      {
        statut: 200,
        corps:
          '{"config":{"limits":{"memory_mb":1024,"cpu_quota_pct":50,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":6,"network_profiles":[{"id":"isolated","name":"Isolé","mode":"none","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]},{"id":"web","name":"Web","mode":"allowlist_ip","ips":["10.0.0.0/8"],"description":"","domains":["pypi.org"],"ports":[443],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]},{"id":"lan","name":"LAN","mode":"bridge","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]}],"exec_user":"1000:1000","runtime":"runsc","extra_run_args":[],"allow_sudo":true,"jobs":{"max_per_chat":3,"max_per_user":5,"max_depth":5,"wakes_per_hour":12,"max_runtime_h":24,"event_max_bytes":3072,"wake_max_bytes":8192,"wake_concurrency":1,"retention_days":7},"disk":{"warn_pct":85,"refuse_pct":97}},"image":"registre.lan:5000/outils/bac:2"}',
      },
      "a field of another form (a number, a boolean, a fraction for a port, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion (was: the view shows the typed section: every limit, every key of each profile entry, extra_run_args and exec_user as the sandbox applies them)",
    ],
    46: [
      { statut: 400, corps: '{"detail":"Profil \\"web\\" : port invalide 80.9"}' },
      "a field of another form (a number, a boolean, a fraction for a port, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion (was: extra_run_args holding a number or a blank text is unreadable: a request that does not name it writes it back as stored)",
    ],
    44: [
      { statut: 400, corps: '{"detail":"idle_kill_hours doit être un entier"}' },
      "a field of another form (a number or a boolean for a text, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion",
    ],
    43: [
      { statut: 400, corps: '{"detail":"limits doit être un objet"}' },
      "a field of another form (a number or a boolean for a text, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion",
    ],
    42: [
      { statut: 400, corps: '{"detail":"limits.cpu_quota_pct doit être un entier"}' },
      "a field of another form (a number or a boolean for a text, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion",
    ],
    24: [
      { statut: 400, corps: '{"detail":"Profil \\"a\\" : ips doit être une liste de textes"}' },
      "a field of another form (a number or a boolean for a text, a text for a list) is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion",
    ],
    17: [
      { statut: 400, corps: '{"detail":"network_profiles[0] : id doit être du texte"}' },
      "a malformed field is refused with a 400 naming it, instead of an internal error or a Python-spelled coercion",
    ],
    16: [
      { statut: 400, corps: '{"detail":"network_profiles doit être une liste"}' },
      "a profile list that is not a list is refused (400), not an internal error",
    ],
    89: [
      { statut: 200, corps: '{"ok":true,"stopped":["elpis-sb-carol","elpis-sb-vide"]}' },
      "a container whose account label is not one folder name (here empty) has no work folder to date: idle, stopped",
    ],
    13: [
      { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
      "an unreadable body: the one 400 of the native reader",
    ],
    14: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"type invalide (objet attendu)","input":null}]}',
      },
      "a body that is not an object: a 422 of the contract schema",
    ],
    15: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["body","executors"],"msg":"type invalide (objet attendu)","input":null}]}',
      },
      "`executors` that is not an object: a 422 of the contract schema",
    ],
    80: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["path","user_id"],"msg":"type invalide (entier attendu)","input":null}]}',
      },
      "path id `abc`: a 422 in the native shape",
    ],
    95: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["path","user_id"],"msg":"type invalide (entier attendu)","input":null}]}',
      },
      "path id `abc`: a 422 in the native shape",
    ],
    97: [
      { statut: 400, corps: '{"detail":"Corps JSON invalide."}' },
      "an unreadable body: the one 400 of the native reader",
    ],
    98: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"type invalide (objet attendu)","input":null}]}',
      },
      "a body that is not an object: a 422, not a 500",
    ],
    99: [
      {
        statut: 422,
        corps: '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"champ requis","input":null}]}',
      },
      "an absent body: a 422 `champ requis`",
    ],
    100: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["body"],"msg":"type invalide (objet attendu)","input":null}]}',
      },
      "a null body: a 422, not an unknown empty host",
    ],
    112: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["path","user_id"],"msg":"type invalide (entier attendu)","input":null}]}',
      },
      "path id `x`: a 422 in the native shape",
    ],
    114: [
      {
        statut: 422,
        corps:
          '{"detail":[{"type":"invalid_type","loc":["path","user_id"],"msg":"type invalide (entier attendu)","input":null}]}',
      },
      "path id `abc`: a 422 in the native shape",
    ],
    71: [
      { statut: 200, corps: '{"containers":[],"count":0}' },
      "a docker listing line without a container name is skipped with a trace instead of failing the whole listing (docker always prints the name)",
    ],
    73: [
      { statut: 200, corps: '{"containers":[],"count":0}' },
      "a docker listing line that is not an object is skipped with a trace instead of failing the whole listing",
    ],
    75: [
      { statut: 200, corps: '{"containers":[],"count":0}' },
      "a docker listing line whose name is not text is skipped with a trace instead of failing the whole listing",
    ],
    48: [
      { statut: 400, corps: '{"detail":"extra_run_args doit être une liste de chaînes"}' },
      "the options stored in a form the sandbox cannot read are not emptied by the empty list the screen showed: the save is refused",
    ],
    2: [
      {
        statut: 200,
        corps:
          '{"config":{"limits":{"memory_mb":1024,"cpu_quota_pct":50,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":6,"network_profiles":[{"id":"isolated","name":"Isolé","mode":"none","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]},{"id":"web","name":"Web","mode":"allowlist_ip","ips":["10.0.0.0/8"],"description":"","domains":["pypi.org"],"ports":[443],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]},{"id":"lan","name":"LAN","mode":"bridge","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]}],"exec_user":"1000:1000","runtime":"runsc","extra_run_args":[],"allow_sudo":true,"jobs":{"max_per_chat":3,"max_per_user":5,"max_depth":5,"wakes_per_hour":12,"max_runtime_h":24,"event_max_bytes":3072,"wake_max_bytes":8192,"wake_concurrency":1,"retention_days":7},"disk":{"warn_pct":85,"refuse_pct":97}},"image":"registre.lan:5000/outils/bac:2"}',
      },
      "the view shows the typed section: every limit, every key of each profile entry, extra_run_args and exec_user as the sandbox applies them",
    ],
    51: [
      {
        statut: 200,
        corps:
          '{"config":{"limits":{"memory_mb":2048,"cpu_quota_pct":100,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":24,"network_profiles":[{"id":"isolated","name":"Isolé total","mode":"none","ips":[],"description":"Aucun accès réseau. Sécurité maximale.","domains":[],"ports":[],"dns":[]}],"exec_user":"0:0","runtime":"","extra_run_args":[],"allow_sudo":true,"jobs":{"max_per_chat":3,"max_per_user":5,"max_depth":5,"wakes_per_hour":12,"max_runtime_h":24,"event_max_bytes":3072,"wake_max_bytes":8192,"wake_concurrency":1,"retention_days":7},"disk":{"warn_pct":85,"refuse_pct":97}},"image":"elpis/sandbox:1.8.0"}',
      },
      "the view shows the typed section: a stored extra_run_args that is not a list of texts is shown as the empty list the sandbox applies",
    ],
    52: [
      {
        statut: 200,
        corps:
          '{"ok":true,"config":{"limits":{"memory_mb":2048,"cpu_quota_pct":100,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":24,"exec_user":"0:0","runtime":"","extra_run_args":"pas une liste","allow_sudo":true,"network_profiles":[]},"warnings":[],"stale_containers":[]}',
      },
      "a stored extra_run_args that is not a list is written back as stored when the request does not name it, instead of failing the request",
    ],
    56: [
      {
        statut: 200,
        corps:
          '{"config":{"limits":{"memory_mb":2048,"cpu_quota_pct":100,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":24,"network_profiles":[{"id":"isolated","name":"Isolé total","mode":"none","ips":[],"description":"Aucun accès réseau. Sécurité maximale.","domains":[],"ports":[],"dns":[]}],"exec_user":"10001:10001","runtime":"","extra_run_args":[],"allow_sudo":true,"jobs":{"max_per_chat":3,"max_per_user":5,"max_depth":5,"wakes_per_hour":12,"max_runtime_h":24,"event_max_bytes":3072,"wake_max_bytes":8192,"wake_concurrency":1,"retention_days":7},"disk":{"warn_pct":85,"refuse_pct":97}},"image":"elpis/sandbox:1.8.0"}',
      },
      "an executors section that is not an object reads as the defaults: the view answers instead of failing",
    ],
    58: [
      {
        statut: 200,
        corps:
          '{"daemon_ok":true,"server_version":"27.1.1","image":"elpis/sandbox:1.8.0","image_loaded":true,"archive_available":false,"archive_path":null,"image_load_state":{"status":"not_checked","image":null,"archive_path":null,"progress_msg":""}}',
      },
      "an executors section that is not an object reads as the defaults: the health check answers instead of failing",
    ],
    60: [
      {
        statut: 200,
        corps:
          '{"config":{"limits":{"memory_mb":2048,"cpu_quota_pct":100,"pids_max":512,"timeout_s":600},"force_user_docker":false,"idle_kill_hours":24,"network_profiles":[{"id":"Mauvais","name":"m","mode":"none","ips":[],"description":"","domains":[],"ports":[],"dns":[],"block_metadata":false,"block_lan":false,"block_host":false,"git_access":"all","git_servers":[]}],"exec_user":"10001:10001","runtime":"","extra_run_args":[],"allow_sudo":true,"jobs":{"max_per_chat":3,"max_per_user":5,"max_depth":5,"wakes_per_hour":12,"max_runtime_h":24,"event_max_bytes":3072,"wake_max_bytes":8192,"wake_concurrency":1,"retention_days":7},"disk":{"warn_pct":85,"refuse_pct":97}},"image":"elpis/sandbox:1.8.0"}',
      },
      "the view shows the typed section: limits.memory_mb that is not an integer shows its default",
    ],
    94: [
      {
        statut: 200,
        corps:
          '{"ok":true,"hosts":[{"id":"a","url":"{h}/a","has_token":true,"relay":true,"reachable":true,"health":{"families":["fs","shell"],"tools":12,"uptime_s":12.0,"auth":"token","service":"elpis-tools"},"accounts":1},{"id":"b","url":"{h}/b","has_token":true,"relay":true,"reachable":false,"health":null,"accounts":1},{"id":"l","url":"{h}/l","has_token":false,"relay":true,"reachable":false,"health":null,"error":"the health reply is not an object","accounts":0},{"id":"t","url":"{h}/t","has_token":false,"relay":null,"reachable":false,"health":null,"error":"Unexpected token \'p\', \\"pas du json\\" is not valid JSON","accounts":0},{"id":"mort","url":"http://127.0.0.1:1","has_token":false,"relay":true,"reachable":false,"health":null,"error":"All connection attempts failed","accounts":0},{"id":"vide","url":"","has_token":true,"relay":null,"reachable":null,"health":null,"accounts":0}],"placement":{"strategy":"by_user","host":"a"},"placements":[{"user_id":3,"host_id":"b","created_at":1700000000.5,"updated_at":1700000001.25,"username":"bob"},{"user_id":5,"host_id":"a","created_at":1700000002.0,"updated_at":1700000003.0,"username":"Jean.Dupont"}]}',
      },
      "a health reply that is not an object: the error text is the one of the reader, not of the Python dict; one that is not JSON: the message of the JSON parser of the core",
    ],
    104: [
      {
        statut: 200,
        corps:
          '{"ok":true,"hosts":[{"id":"a","url":"{h}/a","has_token":true,"relay":true,"reachable":true,"health":{"families":["fs","shell"],"tools":12,"uptime_s":12.0,"auth":"token","service":"elpis-tools"},"accounts":3},{"id":"b","url":"{h}/b","has_token":true,"relay":true,"reachable":false,"health":null,"accounts":1},{"id":"l","url":"{h}/l","has_token":false,"relay":true,"reachable":false,"health":null,"error":"the health reply is not an object","accounts":0},{"id":"t","url":"{h}/t","has_token":false,"relay":null,"reachable":false,"health":null,"error":"Unexpected token \'p\', \\"pas du json\\" is not valid JSON","accounts":0},{"id":"mort","url":"http://127.0.0.1:1","has_token":false,"relay":true,"reachable":false,"health":null,"error":"All connection attempts failed","accounts":0},{"id":"vide","url":"","has_token":true,"relay":null,"reachable":null,"health":null,"accounts":0}],"placement":{"strategy":"by_user","host":"a"},"placements":[{"user_id":3,"host_id":"b","created_at":1700000000.5,"updated_at":1700000001.25,"username":"bob"},{"user_id":4,"host_id":"a","created_at":1800001010.5,"updated_at":1800001010.5,"username":"carol"},{"user_id":5,"host_id":"a","created_at":1700000002.0,"updated_at":1700000003.0,"username":"Jean.Dupont"},{"user_id":99,"host_id":"a","created_at":1800001020.5,"updated_at":1800001020.5,"username":""}]}',
      },
      "a health reply that is not an object: the error text is the one of the reader, not of the Python dict; one that is not JSON: the message of the JSON parser of the core",
    ],
    116: [
      {
        statut: 200,
        corps:
          '{"ok":true,"hosts":[{"id":"a","url":"{h}/a","has_token":true,"relay":true,"reachable":true,"health":{"families":["fs","shell"],"tools":12,"uptime_s":12.0,"auth":"token","service":"elpis-tools"},"accounts":2},{"id":"b","url":"{h}/b","has_token":true,"relay":true,"reachable":false,"health":null,"accounts":1},{"id":"l","url":"{h}/l","has_token":false,"relay":true,"reachable":false,"health":null,"error":"the health reply is not an object","accounts":0},{"id":"t","url":"{h}/t","has_token":false,"relay":null,"reachable":false,"health":null,"error":"Unexpected token \'p\', \\"pas du json\\" is not valid JSON","accounts":0},{"id":"mort","url":"http://127.0.0.1:1","has_token":false,"relay":true,"reachable":false,"health":null,"error":"All connection attempts failed","accounts":0},{"id":"vide","url":"","has_token":true,"relay":null,"reachable":null,"health":null,"accounts":0}],"placement":{"strategy":"by_user","host":"a"},"placements":[{"user_id":3,"host_id":"b","created_at":1700000000.5,"updated_at":1700000001.25,"username":"bob"},{"user_id":5,"host_id":"a","created_at":1700000002.0,"updated_at":1700000003.0,"username":"Jean.Dupont"},{"user_id":99,"host_id":"a","created_at":1800001020.5,"updated_at":1800001020.5,"username":""}]}',
      },
      "a health reply that is not an object: the error text is the one of the reader, not of the Python dict; one that is not JSON: the message of the JSON parser of the core",
    ],
    61: [
      {
        statut: 200,
        corps:
          '{"daemon_ok":true,"server_version":"27.1.1","image":"elpis/sandbox:1.8.0","image_loaded":true,"archive_available":false,"archive_path":null,"image_load_state":{"status":"not_checked","image":null,"archive_path":null,"progress_msg":""}}',
      },
      "limits.memory_mb that is not an integer takes its default: the health check answers instead of failing",
    ],
    62: [
      { statut: 200, corps: '{"ok":true}' },
      "the same section no longer fails the request: the container is stopped",
    ],
  },
  skippedDockerCalls: [
    {
      at: [7, 8, 9],
      rule: "the containers listing that follows a save: steps 46, 53 and 54 are refused now (a fraction for a port, a number among the options, a number for the runtime) before the listing",
    },
  ],
  dockerCalls: [
    {
      at: 10,
      calls: [
        "version --format {{.Server.Version}}",
        "image inspect elpis/sandbox:1.8.0",
        "version --format {{.Server.Version}}",
        "image inspect elpis/sandbox:1.8.0",
        "stop -t 5 elpis-sb-bob",
      ],
      rule: "the calls of steps 58 and 61 (health checks that answer) and 62, which now run; the containers listing of step 48 (a save that is now refused) is replaced by the one of step 52 (a save that no longer fails)",
    },
    {
      at: 26,
      calls: ["stop -t 5 elpis-sb-vide"],
      rule: "step 89: a container whose account label is not one folder name (here empty) has no work folder to date: idle, stopped",
    },
  ],
};

/** [compte, méthode (ou CONFIG, DOCKER, MTIME, MCP), chemin, corps, statut TS si écart]. */
type Etape = [string, string, string, unknown, number?];

const TEXTE_V = readFileSync(new URL("../vecteurs/admin-executeurs.json", import.meta.url), "utf-8");
/** Valeurs Python relues sans perte (`1.0` reste un flottant) : entrées des fonctions pures, corps des étapes. */
const SANS_PERTE = pyJsonLoads(TEXTE_V) as { fonctions: { images: [unknown, string][] }; etapes: Etape[] };
const IMAGES = SANS_PERTE.fonctions.images;
const CORPS = SANS_PERTE.etapes.map((e) => e[3]);
const V = JSON.parse(TEXTE_V) as {
  comptes: [string, number][];
  reglages: Record<string, Dict>;
  placements: [number, string, number, number][];
  docker_factice: string;
  config_texte: string;
  hotes: Record<string, [number, string, string, string | null]>;
  etapes: Etape[];
  fonctions: { profils: [Dict, string][]; images: [unknown, string][] };
  ids: Record<string, number>;
  reponses: ({ statut: number; corps: string } | null)[];
  config_finale: string;
  appels_docker: string[];
  placements_finaux: unknown[][];
  requetes_hotes: [string, string, string, boolean][];
};

const MOTEURS = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const T = 1_791_331_200;
const T0 = 1_800_000_000.5;
const ACTEUR = { id: 1, username: "admin" };
const SECRET = "secret-de-test";
const DELAIS_AVANT = { ...delaisDocker };
const ENV = [
  "FAUX_DOCKER",
  "PATH",
  "ELPIS_SANDBOX_IMAGE_TAR",
  "APP_MCP_MANIFEST",
  "ELPIS_AUDIT_DIR",
] as const;
const envAvant = Object.fromEntries(ENV.map((n) => [n, process.env[n]]));

afterAll(() => {
  for (const [nom, valeur] of Object.entries(envAvant)) {
    if (valeur === undefined) delete process.env[nom];
    else process.env[nom] = valeur;
  }
  oublierConfigurationAudit();
});

function cookie(uid: number): string {
  return `mcpwebui_session=${signerSession({ user_id: uid, _login_ts: T - 10 }, SECRET, T)}`;
}

/** A JSON text as `JSON.stringify` writes it (Python wrote a whole float `1.0`), or the text itself when it is not JSON. */
function asJson(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text));
  } catch (e) {
    if (e instanceof SyntaxError) return text;
    throw e;
  }
}

/** A recorded reply with its body compared as a value. */
function withJsonBody<T>(reply: T): T {
  if (reply === null || typeof reply !== "object" || !("corps" in reply) || typeof reply.corps !== "string")
    return reply;
  return { ...reply, corps: asJson(reply.corps) };
}

describe("exécuteurs : fonctions pures (vecteurs)", () => {
  it("netcfg_hash de profils variés (relus par NetworkProfile.from_dict) et configured_image", () => {
    for (const [profil, attendu] of V.fonctions.profils) {
      const id = String(profil["id"]);
      expect(netcfgHash(profilReseauDepuis(profil, () => undefined)), id).toBe(
        SCHEMA_DIFFERENCES.hashes[id]?.[0] ?? attendu,
      );
    }
    for (const [valeur, attendu] of IMAGES)
      expect(configuredImage(valeur), String(valeur)).toBe(
        SCHEMA_DIFFERENCES.images[attendu]?.[0] ?? attendu,
      );
  });

  it("exec_user et domaines : chiffres et lettres ASCII seulement, chaîne entière (676e766, 8f8d5c6)", () => {
    for (const u of ["10001:10001", "0:0", " 1:2 "])
      expect(() => configAssainie({ exec_user: u }, {}, []), u).not.toThrow();
    for (const u of ["\u0661\u0660:\u0661", "\uff11:\uff11", "\u00b2:0", "1:2:3", "1:2 x"])
      expect(() => configAssainie({ exec_user: u }, {}, []), u).toThrow(/UID:GID/u);
    expect(["kelvin.fr", "Exemple.FR"].map((d) => DOMAIN_RE.test(d))).toEqual([true, true]);
    expect(["\u212aelvin.fr", "exemple.fr\n", "\u0131stanbul.tr"].map((d) => DOMAIN_RE.test(d))).toEqual([
      false,
      false,
      false,
    ]);
  });
});

describe("exécuteurs : profils réseau, IPv4 seulement et forme canonique", () => {
  it("un profil enregistré avec 10.0.0.7/24 est stocké 10.0.0.0/24 ; /32 sans préfixe ; résolveur rogné", () => {
    const avertis: string[] = [];
    const [p] = profilsAssainis(
      {
        network_profiles: [
          {
            id: "web",
            name: "Web",
            mode: "allowlist_ip",
            ips: ["10.0.0.7/24", " 1.2.3.4/32 ", "192.168.1.1"],
            dns: [" 9.9.9.9 "],
          },
        ],
      },
      avertis,
    );
    expect([p?.["ips"], p?.["dns"]]).toEqual([["10.0.0.0/24", "1.2.3.4", "192.168.1.1"], ["9.9.9.9"]]);
  });
});

describe("exécuteurs : seuils disque (harnais N-08, propres au TS)", () => {
  it("section disk validée (bornes, alerte sous le refus), gardée quand le POST n'en porte pas, absente sinon", () => {
    expect(DEFAUTS_SEUILS_DISQUE).toEqual(DEFAUTS_DISQUE);
    expect(configAssainie({ disk: { warn_pct: 50, refuse_pct: 60 } }, {}, [])["disk"]).toEqual({
      warn_pct: 50,
      refuse_pct: 60,
    });
    expect(configAssainie({ disk: {} }, {}, [])["disk"]).toEqual(DEFAUTS_DISQUE);
    for (const disk of [{ warn_pct: 9 }, { refuse_pct: 101 }, { warn_pct: 90, refuse_pct: 80 }, "x"])
      expect(() => configAssainie({ disk }, {}, []), JSON.stringify(disk)).toThrow(/disk/u);
    expect(configAssainie({}, { disk: { warn_pct: 70, refuse_pct: 90 } }, [])["disk"]).toEqual({
      warn_pct: 70,
      refuse_pct: 90,
    });
    expect(configAssainie({}, {}, [])).not.toHaveProperty("disk");
  });
});

describe.each(MOTEURS)("famille /api/admin des exécuteurs et hôtes d'outils (%s)", (moteur) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let hotes: FauxServeur;
  /** Hôte d'outils réel du process (routes de la console), seul à lancer le faux docker. */
  let hoteOutils: FastifyInstance;
  let d: string;
  let restaurer: () => void;
  let miroirs: number[];
  /** Relevé de la machine servi à la famille : boucle, adresses de documentation, IPv6 et diffusions. */
  let releve: () => Promise<HoteMachine>;

  async function monter(mode: "main" | "admin"): Promise<FastifyInstance> {
    const dep: DependancesAuth & DependancesJetons = {
      base: t.base,
      config: () => ({}),
      attributsCookie: () => ({
        cookie_name: "mcpwebui_session",
        same_site: "lax",
        https_only: false,
        max_age: 86400,
      }),
      secret: () => SECRET,
      jetonService: () => "",
      revoquerOauth: async () => 0,
      maintenant: () => T,
    };
    const c = await composer(mode, t.base, journalMuet, dep, d);
    const familles = c.familles.map((f) =>
      f.nom === "admin-executeurs"
        ? creerFamilleAdminExecuteurs({
            base: t.base,
            journal: journalMuet,
            synchroniserMiroir: async (uid) => void miroirs.push(uid),
            machine: () => releve(),
          })
        : f,
    );
    return appTest({ ...c, mode, familles });
  }

  function appel(uid: number, method: string, url: string, corps?: unknown): Promise<LightMyRequestResponse> {
    const entetes: Record<string, string> = { cookie: cookie(uid) };
    let payload: Buffer | undefined;
    if (typeof corps === "string" && corps.startsWith("<<"))
      payload = Buffer.from(corps.slice(2, -2), "utf8");
    else if (corps !== undefined && corps !== null)
      payload = Buffer.from(pyJsonDumps(corps, { ensureAscii: false }), "utf8");
    if (payload !== undefined) entetes["content-type"] = "application/json";
    return app.inject({ method: method as "GET", url, headers: entetes, ...(payload ? { payload } : {}) });
  }

  /** Préparations rejouées comme le script Python : config.json, état du faux docker, dates d'activité, manifeste. */
  function preparer(methode: string, corps: unknown): void {
    if (methode === "CONFIG")
      writeFileSync(path.join(d, "config.json"), pyJsonDumps(corps, { ensureAscii: false, indent: 2 }));
    else if (methode === "DOCKER") {
      for (const [fichier, contenu] of Object.entries(corps as Record<string, string | null>)) {
        const p = path.join(d, "docker", fichier);
        if (contenu === null) {
          if (existsSync(p)) unlinkSync(p);
        } else if (contenu.startsWith("hex:")) writeFileSync(p, Buffer.from(contenu.slice(4), "hex"));
        else writeFileSync(p, contenu.replaceAll("{spec}", RUN_SPEC), "utf8");
      }
    } else if (methode === "MTIME") {
      const dates = Object.entries(corps as Record<string, number>);
      for (const [rel] of dates) {
        const p = path.join(d, "sb", rel);
        if (rel.endsWith(".log")) {
          mkdirSync(path.dirname(p), { recursive: true });
          writeFileSync(p, "x");
        } else mkdirSync(p, { recursive: true });
      }
      for (const [rel, date] of [...dates].sort((a, b) => b[0].length - a[0].length))
        utimesSync(path.join(d, "sb", rel), date, date);
    } else if (methode === "MCP")
      writeFileSync(path.join(d, "mcp.json"), JSON.stringify(corps).replaceAll("{h}", hotes.url));
  }

  async function peupler(base: Base): Promise<void> {
    for (const [nom, admin] of V.comptes)
      await base.run(
        "INSERT INTO users(username, pass_salt, pass_hash, created_at, is_admin) VALUES (?, 's', 'h', 0, ?)",
        [nom, admin],
      );
    for (const [nom, reglages] of Object.entries(V.reglages))
      await base.run("UPDATE users SET settings_json=? WHERE id=?", [
        JSON.stringify(reglages),
        V.ids[nom] ?? 0,
      ]);
    for (const ligne of V.placements)
      await base.run(
        "INSERT INTO sandbox_placements(user_id, host_id, created_at, updated_at) VALUES(?,?,?,?)",
        ligne,
      );
  }

  function repondreHote(req: RequeteRecue, rep: ServerResponse): void {
    const [, , , jeton] = V.hotes[`${req.methode} ${req.url.pathname}`] ?? [404, "", "", null];
    let [statut, type, corps] = V.hotes[`${req.methode} ${req.url.pathname}`] ?? [
      404,
      "text/plain",
      "absent",
    ];
    if (jeton && req.entetes["authorization"] !== `Bearer ${jeton}`)
      [statut, type, corps] = [401, "text/plain", "jeton"];
    rep.writeHead(statut, { "content-type": type });
    rep.end(corps);
  }

  beforeEach(async () => {
    d = mkdtempSync(path.join(tmpdir(), "elpis-admin-executeurs-"));
    for (const sous of ["docker", "bin", "sb"]) mkdirSync(path.join(d, sous));
    writeFileSync(path.join(d, "config.json"), V.config_texte);
    writeFileSync(path.join(d, "bin", "docker"), V.docker_factice);
    chmodSync(path.join(d, "bin", "docker"), 0o755);
    writeFileSync(path.join(d, "archive.tar.gz"), "x");
    process.env["FAUX_DOCKER"] = path.join(d, "docker");
    process.env["PATH"] = `${path.join(d, "bin")}${path.delimiter}${envAvant["PATH"] ?? ""}`;
    process.env["ELPIS_SANDBOX_IMAGE_TAR"] = path.join(d, "archive.tar.gz");
    process.env["APP_MCP_MANIFEST"] = path.join(d, "mcp.json");
    process.env["ELPIS_AUDIT_DIR"] = path.join(d, "audit");
    oublierConfigurationAudit();
    oublierManifeste();
    restaurer = surchargerConfig({
      CONFIG_JSON_PATH: path.join(d, "config.json"),
      SANDBOX_DIR: path.join(d, "sb"),
    });
    t = ouvrirBaseDeTest(moteur);
    await initialiserBase(t.base);
    await peupler(t.base);
    remplacerBase(t.base);
    hotes = await FauxServeur.demarrer({ "*": repondreHote });
    hoteOutils = await creerAppToolhost({
      tc: { ...configParDefaut(), token: SECRET },
      familles: [{ nom: "bac", routes: routesConsole() }],
      journal: journalMuet,
    });
    await hoteOutils.listen({ host: "127.0.0.1", port: 0 });
    const portHote = (hoteOutils.server.address() as { port: number }).port;
    writeFileSync(
      path.join(d, "mcp.json"),
      JSON.stringify({ toolHosts: { main: { url: `http://127.0.0.1:${portHote}`, token: SECRET } } }),
    );
    miroirs = [];
    const ip = (texte: string): AdresseIp => {
      const a = adresseIpOuNul(texte);
      if (a === null) throw new Error(texte);
      return a;
    };
    releve = () =>
      Promise.resolve({
        adresses: ["127.0.0.1", "198.51.100.7", "192.0.2.10", "::1"].map(ip),
        reseaux: [],
        diffusions: ["127.255.255.255", "192.0.2.255"].map(ip),
      });
    app = await monter("admin");
  });

  afterEach(async () => {
    vi.useRealTimers();
    Object.assign(delaisDocker, DELAIS_AVANT);
    await app.close();
    await hoteOutils.close();
    restaurer();
    remplacerBase(undefined);
    oublierManifeste();
    await hotes.arreter();
    await t.fermer();
    rmSync(d, { recursive: true, force: true });
  });

  it("inventaire : 11 routes du process admin (plus l'état des exécuteurs, propre au TS) sous la garde admin, rien dans main ; anonyme = 401", async () => {
    const inventaire = JSON.parse(
      readFileSync(new URL("../vecteurs/routes-inventory.json", import.meta.url), "utf-8"),
    ) as { routes: { methodes: string[]; chemin: string; process: string[]; module: string }[] };
    const attendues = inventaire.routes.filter((r) =>
      ["shared_infra/routes/admin/executors.py", "shared_infra/routes/admin/toolhosts.py"].includes(r.module),
    );
    expect(attendues).toHaveLength(11);
    const montees = app.elpis.routes.filter((r) => r.famille === "admin-executeurs");
    expect(montees).toHaveLength(12);
    const etat = montees.find((x) => x.chemin === "/api/admin/executors/status");
    expect([etat?.methodes, etat?.acces]).toEqual([["GET"], "admin"]);
    expect((await app.inject({ method: "GET", url: "/api/admin/executors/status" })).statusCode).toBe(401);
    for (const r of attendues) {
      const chemin = r.chemin.replace("{user_id}", ":user_id");
      const m = montees.find((x) => x.chemin === chemin && x.methodes[0] === r.methodes[0]);
      expect([m?.acces, r.process], `${r.methodes[0]} ${r.chemin}`).toEqual(["admin", ["admin"]]);
      const url = r.chemin.replace("{user_id}", "abc");
      const rep = await app.inject({
        method: r.methodes[0] as "GET",
        url,
        ...(r.methodes[0] === "GET" ? {} : { payload: {} }),
      });
      expect([rep.statusCode, rep.json()], `${r.methodes[0]} ${url}`).toEqual([
        401,
        { detail: "not logged in" },
      ]);
    }
    const main = await monter("main");
    expect(main.elpis.routes.filter((r) => r.famille === "admin-executeurs")).toEqual([]);
    await main.close();
  });

  it("rejoue les étapes et rend les mêmes réponses, au texte près (vecteurs) ; docker, hôtes et base dans le même état", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    for (const [i, [nom, methode, chemin, , statutTs]] of V.etapes.entries()) {
      const corps = CORPS[i];
      vi.setSystemTime(Math.round((T0 + 10 * i) * 1000));
      if (["CONFIG", "DOCKER", "MTIME", "MCP"].includes(methode)) {
        preparer(methode, corps);
        continue;
      }
      const r = await appel(V.ids[nom] ?? 0, methode, chemin, corps);
      if (statutTs !== undefined && statutTs !== null) {
        expect(r.statusCode, `étape ${i} (écart) : ${methode} ${chemin}`).toBe(statutTs);
        continue;
      }
      expect(
        { statut: r.statusCode, corps: asJson(r.body.replaceAll(hotes.url, "{h}").replaceAll(d, "<R>")) },
        `étape ${i} : ${methode} ${chemin}`,
      ).toEqual(
        withJsonBody(
          SCHEMA_DIFFERENCES.steps[i]?.[0] ??
            jsonSpelledProfileError(avecSectionJobs(methode, chemin, V.reponses[i])),
        ),
      );
      for (const jeton of ["jeton-a", "jeton-b"]) expect(r.body).not.toContain(jeton);
    }
    const audit = lignesAuditRecentes({ limit: 200, actionPrefix: "admin." }).map((l) => pyJsonDumps(l));
    vi.useRealTimers();
    expect(readFileSync(path.join(d, "config.json"), "utf-8")).toBe(V.config_finale);
    const appels = readFileSync(path.join(d, "docker", "appels.log"), "utf-8")
      .split("\n")
      .filter((l) => l);
    const skipped = new Set(SCHEMA_DIFFERENCES.skippedDockerCalls.flatMap((d) => d.at));
    const attendus = V.appels_docker.flatMap((appel, i) => [
      ...SCHEMA_DIFFERENCES.dockerCalls.filter((d) => d.at === i).flatMap((d) => d.calls),
      ...(skipped.has(i) ? [] : [appel]),
    ]);
    expect(appels).toEqual(attendus);
    expect(
      await t.base.valeurs(
        "SELECT user_id, host_id, created_at, updated_at FROM sandbox_placements ORDER BY user_id",
      ),
    ).toEqual(V.placements_finaux);
    const recues = hotes.requetes
      .map((q) => [
        q.methode,
        q.url.pathname,
        q.entetes["authorization"] ?? "",
        Boolean(q.entetes["x-elpis-identity"]),
      ])
      .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1));
    expect(recues).toEqual(V.requetes_hotes);
    expect(miroirs).toEqual([4]);
    expect(
      audit.some((l) => l.includes('"admin.sandbox.stop"') && l.includes('"target_username": "Jean.Dupont"')),
    ).toBe(true);
    expect(
      audit.some(
        (l) =>
          l.includes('"admin.toolhosts.migrate"') &&
          l.includes(
            '"details": {"bytes": 9, "files": 7, "from": "a", "moved": true, "to": "b", "user_id": 4}',
          ),
      ),
    ).toBe(true);
    for (const jeton of ["jeton-a", "jeton-b"]) expect(audit.join("\n")).not.toContain(jeton);
  });

  it("migration d'un compte sans affectation : export depuis l'hôte par défaut du placement (pas de bac à sable local en TS)", async () => {
    preparer("MCP", {
      sandboxHosts: {
        b: { url: "{h}/b", token: "jeton-b", relay: true },
        a: { url: "{h}/a", token: "jeton-a", relay: true },
      },
      placement: { strategy: "by_user", host: "a" },
    });
    const r = await appel(1, "POST", "/api/admin/toolhosts/placements/4/migrate", { host_id: "b" });
    expect([r.statusCode, r.json()]).toEqual([
      200,
      { ok: true, moved: true, from: null, to: "b", files: 7, bytes: 9 },
    ]);
    expect(hotes.requetes.map((q) => `${q.methode} ${q.url.pathname}`)).toEqual([
      "GET /a/api/sandbox/export",
      "POST /b/api/sandbox/import",
    ]);
    expect(String(hotes.requetes[1]?.entetes["content-type"])).toMatch(/^multipart\/form-data; boundary=/u);
    expect(hotes.requetes[1]?.corps).toContain('name="archive"; filename="work.tar.gz"');
  });

  it("config.json illisible : enregistrement refusé (500) et fichier intact, au lieu de repartir de {} comme le Python", async () => {
    const chemin = path.join(d, "config.json");
    for (const brut of ['{"executors": {', Buffer.from([0x7b, 0xff, 0x7d])]) {
      writeFileSync(chemin, brut);
      const r = await appel(1, "POST", "/api/admin/executors", { executors: { exec_user: "1000:1000" } });
      expect([r.statusCode, r.json()]).toEqual([
        500,
        { detail: "config.json est illisible : corrigez-le avant d'enregistrer." },
      ]);
      expect(readFileSync(chemin)).toEqual(Buffer.from(brut));
    }
  });

  it("arrêt d'un conteneur : la commande attend le verrou de cycle de vie partagé avec l'hôte d'outils", async () => {
    mkdirSync(path.join(d, "sb", ".lifecycle_locks"), { recursive: true });
    let libere = false;
    const tenu = avecVerrou(path.join(d, "sb", ".lifecycle_locks", "u3.lock"), {}, async () => {
      await new Promise((ok) => setTimeout(ok, 300));
      libere = true;
    });
    await new Promise((ok) => setTimeout(ok, 50));
    const r = await appel(1, "POST", "/api/admin/sandbox/containers/3/stop");
    expect([r.statusCode, libere]).toEqual([200, true]);
    await tenu;
    expect(readFileSync(path.join(d, "docker", "appels.log"), "utf-8")).toBe("stop -t 5 elpis-sb-bob\n");
    expect(existsSync(path.join(d, "sb", ".lifecycle_locks", "u3.lock"))).toBe(false);
  });

  it("compte suspendu : arrêt et destruction de son conteneur passent par l'hôte d'outils (suspension tolérée)", async () => {
    await t.base.run("UPDATE users SET suspended_at=?, suspended_by='admin' WHERE id=?", [T, 3]);
    for (const [methode, url] of [
      ["POST", "/api/admin/sandbox/containers/3/stop"],
      ["DELETE", "/api/admin/sandbox/containers/3"],
    ] as const) {
      const r = await appel(1, methode, url);
      expect([r.statusCode, r.json()], url).toEqual([200, { ok: true }]);
    }
    expect(readFileSync(path.join(d, "docker", "appels.log"), "utf-8")).toBe(
      "stop -t 5 elpis-sb-bob\nrm -fv elpis-sb-bob\n",
    );
  });

  it("hôte d'outils arrêté : santé en démon absent, liste et arrêt en 502 clair, GC vide, jamais de détail interne", async () => {
    await hoteOutils.close();
    const message = "L'hôte d'outils ne répond pas. Vérifiez qu'il est démarré, puis réessayez.";
    const sante = await appel(1, "GET", "/api/admin/executors/healthcheck");
    expect([sante.statusCode, sante.json()]).toEqual([
      200,
      {
        daemon_ok: false,
        error: message,
        hint: "Demandez à votre administrateur de vérifier l'hôte d'outils.",
      },
    ]);
    for (const [methode, url] of [
      ["GET", "/api/admin/sandbox/containers"],
      ["POST", "/api/admin/sandbox/containers/3/stop"],
      ["DELETE", "/api/admin/sandbox/containers/3"],
    ] as const) {
      const r = await appel(1, methode, url);
      expect([r.statusCode, r.json()], url).toEqual([502, { detail: message }]);
    }
    const gc = await appel(1, "POST", "/api/admin/sandbox/gc");
    expect([gc.statusCode, gc.json()]).toEqual([200, { ok: true, stopped: [] }]);
    expect(existsSync(path.join(d, "docker", "appels.log"))).toBe(false);
  });

  it("délais Docker : démon muet = daemon_ok faux et processus tué, `docker ps` muet = 502", async () => {
    Object.assign(delaisDocker, { version: 200, ps: 200 });
    preparer("DOCKER", { "version.dort": "5", "ps-a.dort": "5" });
    const debut = performance.now();
    const sante = await appel(1, "GET", "/api/admin/executors/healthcheck");
    expect([sante.statusCode, sante.json()]).toEqual([
      200,
      {
        daemon_ok: false,
        error: "Timeout — le daemon Docker ne répond pas",
        hint: "Vérifie : sudo systemctl status docker",
      },
    ]);
    const liste = await appel(1, "GET", "/api/admin/sandbox/containers");
    expect([liste.statusCode, liste.json()]).toEqual([502, { detail: "docker ps timeout" }]);
    expect(performance.now() - debut).toBeLessThan(4_000);
  });

  it("allow_sudo : booléen seulement (400 sinon), root refusé quand sudo l'est, valeur enregistrée rendue", async () => {
    for (const valeur of ["false", 0, null, []]) {
      const r = await appel(1, "POST", "/api/admin/executors", { executors: { allow_sudo: valeur } });
      expect([r.statusCode, r.json()], JSON.stringify(valeur)).toEqual([
        400,
        { detail: "allow_sudo doit valoir true ou false" },
      ]);
    }
    const root = await appel(1, "POST", "/api/admin/executors", {
      executors: { allow_sudo: false, exec_user: "0:0" },
    });
    expect([root.statusCode, root.json()]).toEqual([
      400,
      { detail: "exec_user root refusé : sudo n'est pas permis dans les sandboxes" },
    ]);
    const ok = await appel(1, "POST", "/api/admin/executors", { executors: { allow_sudo: false } });
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { config: Dict }).config["allow_sudo"]).toBe(false);
    const lu = await appel(1, "GET", "/api/admin/executors");
    expect(((lu.json() as { config: Dict }).config as Dict)["allow_sudo"]).toBe(false);
    expect(JSON.parse(readFileSync(path.join(d, "config.json"), "utf-8")).executors.allow_sudo).toBe(false);
  });

  it("extra_run_args : options hors liste et montage dont la source manque refusés (400) avec leur motif, sans valeur de variable ; permises enregistrées", async () => {
    const poster = (extra: unknown[]): Promise<LightMyRequestResponse> =>
      appel(1, "POST", "/api/admin/executors", { executors: { extra_run_args: extra } });
    const refus = await poster(["--cap-add=NET_ADMIN", "--env", "LD_PRELOAD=/secret.so", "--shm-size=1g"]);
    expect([refus.statusCode, refus.json()]).toEqual([
      400,
      {
        detail:
          "extra_run_args refusé : --cap-add NET_ADMIN (option non permise), --env LD_PRELOAD (variable réservée ou mal formée)",
      },
    ]);
    expect(refus.body).not.toContain("secret.so");
    const trop = await poster(Array.from({ length: 33 }, () => "--shm-size=1g"));
    expect([trop.statusCode, trop.json()]).toEqual([
      400,
      { detail: "extra_run_args : trop d'arguments (max 32)" },
    ]);
    const montage = await poster(["--volume", "/data/absent-elpis-42:/mnt/x:ro"]);
    expect([montage.statusCode, montage.json()]).toEqual([
      400,
      {
        detail:
          "extra_run_args : montage refusé : /data/absent-elpis-42 → /mnt/x (source absente, illisible ou sans réponse)",
      },
    ]);
    const ok = await poster(["--shm-size", "2g", "-e", "A=1", "--ulimit", "nofile=4096:8192"]);
    expect(ok.statusCode).toBe(200);
    expect((ok.json() as { config: Dict }).config["extra_run_args"]).toEqual([
      "--shm-size",
      "2g",
      "-e",
      "A=1",
      "--ulimit",
      "nofile=4096:8192",
    ]);
  });

  it("règle Git d'un profil : enregistrée, relue ; git_servers qui n'est pas une liste : 400", async () => {
    const poster = (profil: Dict): Promise<LightMyRequestResponse> =>
      appel(1, "POST", "/api/admin/executors", {
        executors: {
          extra_run_args: ["--shm-size", "2g"],
          network_profiles: [{ id: "gitp", name: "G", mode: "none", ...profil }],
        },
      });
    const refus = await poster({ git_access: "servers", git_servers: "git.lan" });
    expect([refus.statusCode, refus.json()]).toEqual([
      400,
      { detail: 'Profil "gitp" : git_servers doit être une liste' },
    ]);
    const ok = await poster({
      git_access: "servers",
      git_servers: ["Git.LAN:3000", "https://github.com/Acme.git"],
    });
    expect(ok.statusCode, ok.body).toBe(200);
    const lu = (await appel(1, "GET", "/api/admin/executors")).json() as {
      config: { network_profiles: Dict[] };
    };
    const p = lu.config.network_profiles.find((x) => x["id"] === "gitp");
    expect([p?.["git_access"], p?.["git_servers"]]).toEqual(["servers", ["git.lan:3000", "github.com/Acme"]]);
  });

  it("executors view: allow_sudo shown as the sandbox reads it (a boolean form as written, null and anything else refused)", () => {
    const vue = (executors: Dict): unknown =>
      (vueExecuteurs(executorsSection(executors), DEFAUTS_JOBS)["config"] as Dict)["allow_sudo"];
    expect(
      [true, false, "true", 1, "oui", "non", null, "", " ", "abc", []].map((v) => vue({ allow_sudo: v })),
    ).toEqual([true, false, true, true, true, false, false, false, false, false, false]);
    expect(vue({})).toBe(true);
  });

  describe("conteneurs périmés selon allow_sudo", () => {
    const profils: Dict[] = [
      { id: "isolated", name: "Isolé", mode: "none" },
      { id: "web", name: "Web", mode: "allowlist_ip", ips: ["192.0.2.0/24"] },
    ];
    const hashWeb = (): string => netcfgHash(profilReseauDepuis(profils[1] as Dict));
    const perimes = async (sudo: boolean, lignes: string[]): Promise<string[]> => {
      preparer("DOCKER", { "ps-netcfg.out": `${lignes.join("\n")}\n` });
      const r = await conteneursPerimes(
        ACTEUR,
        profils.map((p) => profilReseauDepuis(p)),
        async (uid) => parseStoredSettings({ network_profile_id: uid === 2 ? "web" : "isolated" }).settings,
        (reglages) => reglages.network_profile_id,
        sudo,
      );
      return r.map((c) => String(c["container"]));
    };

    it("sudo permis : à jour s'il est non durci (profil sans filtre) ; périmé s'il est durci ou d'une autre version", async () => {
      expect(
        await perimes(true, [
          `elpis-sb-a\t1\ta\t\t${RUN_SPEC}\t0`,
          `elpis-sb-b\t2\tb\t${hashWeb()}\t${RUN_SPEC}\t1`,
          `elpis-sb-c\t1\tc\t\t${RUN_SPEC}\t1`,
          `elpis-sb-d\t1\td\t\t1\t0`,
          `elpis-sb-e\t1\te\t\t${RUN_SPEC}\t`,
        ]),
      ).toEqual(["elpis-sb-c", "elpis-sb-d", "elpis-sb-e"]);
    });

    it("sudo refusé : tout conteneur non durci est périmé, un durci à jour ne l'est pas", async () => {
      expect(
        await perimes(false, [
          `elpis-sb-a\t1\ta\t\t${RUN_SPEC}\t0`,
          `elpis-sb-b\t2\tb\t${hashWeb()}\t${RUN_SPEC}\t1`,
          `elpis-sb-c\t1\tc\t\t${RUN_SPEC}\t1`,
        ]),
      ).toEqual(["elpis-sb-a"]);
    });
  });

  describe("conteneurs périmés selon les protections et les domaines", () => {
    const profils: Dict[] = [
      { id: "isolated", name: "Isolé", mode: "none" },
      { id: "web", name: "Web", mode: "allowlist_ip", ips: ["192.0.2.0/24"], domains: ["a.example"] },
      { id: "garde", name: "Gardé", mode: "bridge", block_metadata: true, block_lan: true },
      { id: "libre", name: "Libre", mode: "bridge" },
    ];
    const profil = (id: string) => profilReseauDepuis(profils.find((p) => p["id"] === id) as Dict);
    const chez: Record<number, string> = { 1: "web", 2: "garde", 3: "libre" };
    const perimesDe = async (
      lignes: string[],
      domaines: Record<string, Record<string, string[] | null>> = {},
      sudo = true,
    ): Promise<string[]> => {
      preparer("DOCKER", { "ps-netcfg.out": `${lignes.join("\n")}\n` });
      const r = await conteneursPerimes(
        ACTEUR,
        profils.map((p) => profilReseauDepuis(p)),
        async (uid) => parseStoredSettings({ network_profile_id: chez[uid] ?? "isolated" }).settings,
        (reglages) => reglages.network_profile_id,
        sudo,
        domaines,
      );
      return r.map((c) => String(c["container"]));
    };
    const protege = async (): Promise<string> =>
      etiquetteNetcfg(profil("garde"), await plagesRefusees(["metadata", "lan"]));
    const web = (resolu: string, durci = "1"): string =>
      `elpis-sb-web\t1\tw\t${netcfgHash(profil("web"))}\t${RUN_SPEC}\t${durci}\t${resolu}`;

    it("profil ouvert protégé : à jour avec l'empreinte du profil suivie de celle de ses plages (la sandbox relit la machine) ; périmé avec l'empreinte seule, sans étiquette ou non durci", async () => {
      expect(
        await perimesDe([
          `elpis-sb-g\t2\tg\t${await protege()}\t${RUN_SPEC}\t1\t`,
          `elpis-sb-autre\t2\tb\t${netcfgHash(profil("garde"))}-000000000000\t${RUN_SPEC}\t1\t`,
        ]),
      ).toEqual([]);
      expect(
        await perimesDe([
          `elpis-sb-ancien\t2\ta\t${netcfgHash(profil("garde"))}\t${RUN_SPEC}\t1\t`,
          `elpis-sb-vide\t2\tc\t\t${RUN_SPEC}\t1\t`,
          `elpis-sb-clair\t2\td\t${await protege()}\t${RUN_SPEC}\t0\t`,
        ]),
      ).toEqual(["elpis-sb-ancien", "elpis-sb-vide", "elpis-sb-clair"]);
    });

    it("profil ouvert sans protection : étiquette absente ou égale à l'empreinte, à jour ; non durci", async () => {
      expect(
        await perimesDe([
          `elpis-sb-l1\t3\tl\t\t${RUN_SPEC}\t0\t`,
          `elpis-sb-l2\t3\tl\t${netcfgHash(profil("libre"))}\t${RUN_SPEC}\t0\t`,
        ]),
      ).toEqual([]);
    });

    it("domaines : à jour si une adresse épinglée est encore rendue, périmé sinon ou si le domaine n'était pas épinglé", async () => {
      const epingle = '{"a.example":["198.51.100.1"]}';
      const cas = async (resolu: string, actuels: string[] | null | undefined): Promise<string[]> =>
        perimesDe([web(resolu)], actuels === undefined ? {} : { web: { "a.example": actuels } });
      expect(await cas(epingle, ["198.51.100.1", "198.51.100.2"])).toEqual([]);
      expect(await cas(epingle, ["198.51.100.9"])).toEqual(["elpis-sb-web"]);
      expect(await cas(epingle, null)).toEqual([]);
      expect(await cas(epingle, [])).toEqual([]);
      expect(await cas(epingle, undefined)).toEqual([]);
      expect(await cas("{}", ["198.51.100.9"])).toEqual(["elpis-sb-web"]);
      expect(await cas("", ["198.51.100.9"])).toEqual(["elpis-sb-web"]);
      expect(await cas("<no value>", ["198.51.100.9"])).toEqual(["elpis-sb-web"]);
      expect(await cas("{}", [])).toEqual([]);
    });

    it("l'état des domaines d'un autre profil, ou d'un profil non filtré, est sans effet", async () => {
      expect(
        await perimesDe([web('{"a.example":["198.51.100.1"]}'), `elpis-sb-l\t3\tl\t\t${RUN_SPEC}\t0\t`], {
          libre: { "a.example": ["198.51.100.9"] },
          autre: { "a.example": ["198.51.100.9"] },
        }),
      ).toEqual([]);
    });
  });

  describe("GET /api/admin/executors/status", () => {
    const etat = async (): Promise<{ statut: number; corps: Dict }> => {
      const r = await appel(1, "GET", "/api/admin/executors/status");
      return { statut: r.statusCode, corps: r.json() as Dict };
    };
    const ecrire = (cfg: unknown): void => {
      writeFileSync(path.join(d, "config.json"), JSON.stringify(cfg));
      invalidateConfigCache();
    };
    const config = (): void =>
      ecrire({
        executors: {
          network_profiles: [
            { id: "isolated", name: "Isolé", mode: "none" },
            { id: "web", name: "Web", mode: "allowlist_ip", ips: ["192.0.2.0/24"], domains: ["web.example"] },
          ],
        },
      });
    const hashWeb = (): string =>
      netcfgHash(
        profilReseauDepuis({
          id: "web",
          name: "Web",
          mode: "allowlist_ip",
          ips: ["192.0.2.0/24"],
          domains: ["web.example"],
        }),
      );

    beforeEach(() => {
      noms.table = { "web.example": ["198.51.100.1"] };
    });
    afterEach(() => {
      noms.table = {};
      oublierEtatDomaines();
    });

    it("adresses du moment des domaines et conteneurs à recréer ; vide sans conteneur", async () => {
      config();
      preparer("DOCKER", { "ps-netcfg.out": "" });
      const r = await etat();
      expect(r.statut).toBe(200);
      expect([r.corps["ok"], r.corps["domains_status"], r.corps["stale_containers"]]).toEqual([
        true,
        { web: { "web.example": ["198.51.100.1"] } },
        [],
      ]);
      expect(Object.keys(r.corps).sort()).toEqual([
        "accounts",
        "domains_status",
        "machine",
        "ok",
        "remote_toolhosts",
        "stale_containers",
      ]);
    });

    it("conteneur dont les adresses épinglées ne sont plus rendues : listé ; encore rendues : absent", async () => {
      config();
      const ligne = (resolu: string): string =>
        `elpis-sb-bob\t3\tbob\t${hashWeb()}\t${RUN_SPEC}\t1\t${resolu}`;
      preparer("DOCKER", { "ps-netcfg.out": `${ligne('{"web.example":["10.9.9.9"]}')}\n` });
      expect((await etat()).corps["stale_containers"]).toEqual([
        { user_id: 3, username: "bob", container: "elpis-sb-bob", profile_id: "web" },
      ]);
      preparer("DOCKER", { "ps-netcfg.out": `${ligne('{"web.example":["198.51.100.1"]}')}\n` });
      expect((await etat()).corps["stale_containers"]).toEqual([]);
    });

    it("sudo refusé dans la config : les conteneurs non durcis sont listés aussi", async () => {
      writeFileSync(
        path.join(d, "config.json"),
        JSON.stringify({
          executors: { allow_sudo: false, network_profiles: [{ id: "isolated", name: "I", mode: "none" }] },
        }),
      );
      preparer("DOCKER", { "ps-netcfg.out": `elpis-sb-bob\t3\tbob\t\t${RUN_SPEC}\t0\t\n` });
      const r = await etat();
      expect(r.corps["domains_status"]).toEqual({});
      expect((r.corps["stale_containers"] as Dict[]).map((c) => c["container"])).toEqual(["elpis-sb-bob"]);
    });

    it("relevé de la machine : IPv4 hors boucle, triées ; relevé en échec : null", async () => {
      config();
      preparer("DOCKER", { "ps-netcfg.out": "" });
      expect((await etat()).corps["machine"]).toEqual({
        addresses: ["192.0.2.10", "198.51.100.7"],
        broadcasts: ["192.0.2.255"],
      });
      releve = () => Promise.reject(new Error("interfaces illisibles"));
      const r = await etat();
      expect([r.statut, r.corps["machine"]]).toEqual([200, null]);
    });

    it("hôtes d'outils : distant s'il n'est ni en boucle locale ni sur une adresse relevée de la machine", async () => {
      config();
      preparer("DOCKER", { "ps-netcfg.out": "" });
      expect((await etat()).corps["remote_toolhosts"]).toBe(false);
      const declarer = (hotesOutils: Dict): void => {
        preparer("MCP", { toolHosts: hotesOutils, mcpServers: {} });
        oublierManifeste();
      };
      declarer({ main: { url: "{h}" }, voisin: { url: "http://192.0.2.10:8765" } });
      expect((await etat()).corps["remote_toolhosts"]).toBe(false);
      declarer({ main: { url: "http://localhost:8765" }, autre: { url: "http://198.51.100.20:8765" } });
      expect((await etat()).corps["remote_toolhosts"]).toBe(true);
    });

    it("réservé à l'administrateur", async () => {
      const r = await appel(2, "GET", "/api/admin/executors/status");
      expect(r.statusCode).toBe(403);
    });
  });
});

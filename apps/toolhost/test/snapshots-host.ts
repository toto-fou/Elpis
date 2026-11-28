// SPDX-License-Identifier: MIT
/** apps/toolhost/test/snapshots-host.ts — the snapshot routes of one account on a fake sandbox agent (a scripted archive and extraction) and a temporary sandbox folder: no container is started, `docker` is the fake of the suite. */
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { definirFabriqueAgent, resetUserSandboxCache } from "@elpis/sandbox";
import type { AgentBac, ArchiveAgent, ArchiveCounts, ExtractReport } from "@elpis/sandbox";
import { creerFauxDocker } from "@elpis/sandbox/test";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { creerIdentite, IDENTITY_HEADER, oublierConfigurationAudit, sign } from "@elpis/security";
import { vi } from "vitest";

import { hoteTest, SVC } from "./aides";
import type { HoteTest } from "./aides";

export interface MetaFile {
  /** Name without extension: the id of the snapshot. */
  id: string;
  /** Content of `<id>.json`: text as is, any other value as JSON; absent: no file. */
  json?: unknown;
  /** Whether `<id>.tar.gz` exists (default true). */
  archive?: boolean;
}

export interface Spec {
  name: string;
  flow: "list" | "create" | "restore" | "delete";
  metas?: MetaFile[];
  /** Value of `app.sandbox_max_snapshots` in config.json; absent: the key is not written. */
  max?: unknown;
  env?: Record<string, string>;
  debut?: ArchiveCounts;
  progress?: (ArchiveCounts & { current: string })[];
  fin?: ArchiveCounts | null;
  /** What the agent answers to an extraction. */
  extraction?: ExtractReport;
  /** The snapshot id of a restore or a delete. */
  restoreId?: string;
  /** Files created under the sandbox folder before the run, by path: what a delete must not reach. */
  plant?: string[];
  /** Body of the request, as sent. */
  body?: string;
  /** Content of the restore marker of the account; absent: no marker. */
  marker?: string;
}

export interface Outcome {
  status: number;
  /** Parsed NDJSON events or the JSON body. */
  body: unknown;
  /** Ids left in the account's folder after the flow, sorted. */
  left: string[];
  /** Options the agent received. */
  agent: unknown;
  /** For each planted file, whether it still exists. */
  planted: Record<string, boolean>;
}

/** An outcome with the reply as sent and the JSON files left in the account's folder, by name. */
export interface Played extends Outcome {
  raw: string;
  files: Record<string, string>;
}

const NEW_ID = /^[0-9a-f]{32}$/u;

/** Runs a spec on a fresh account folder; `host` is built once by the caller. */
export async function play(host: HoteTest, spec: Spec): Promise<Played> {
  const tmp = mkdtempSync(path.join(tmpdir(), "elpis-snap-"));
  const docker = creerFauxDocker(path.join(tmp, "docker"));
  vi.stubEnv("PATH", `${docker.bin}${path.delimiter}${process.env["PATH"] ?? ""}`);
  vi.stubEnv("FAUX_DOCKER", docker.etat);
  vi.stubEnv("ELPIS_AUDIT_DIR", path.join(tmp, "audit"));
  for (const [k, v] of Object.entries(spec.env ?? {})) vi.stubEnv(k, v);
  oublierConfigurationAudit();
  writeFileSync(
    path.join(tmp, "config.json"),
    JSON.stringify(spec.max === undefined ? {} : { app: { sandbox_max_snapshots: spec.max } }),
  );
  const restore = surchargerConfig({
    SANDBOX_DIR: path.join(tmp, "sb"),
    CONFIG_JSON_PATH: path.join(tmp, "config.json"),
  });
  const folder = path.join(tmp, "sb", "_snapshots", "hugo");
  mkdirSync(folder, { recursive: true });
  for (const m of spec.metas ?? []) {
    if (m.json !== undefined)
      writeFileSync(
        path.join(folder, `${m.id}.json`),
        typeof m.json === "string" ? m.json : JSON.stringify(m.json),
      );
    if (m.archive !== false) writeFileSync(path.join(folder, `${m.id}.tar.gz`), "archive");
  }
  if (spec.marker !== undefined) writeFileSync(path.join(folder, ".elpis_restore_incomplete"), spec.marker);
  for (const f of spec.plant ?? []) {
    mkdirSync(path.dirname(path.join(tmp, "sb", f)), { recursive: true });
    writeFileSync(path.join(tmp, "sb", f), "planted");
  }
  const received: Record<string, unknown> = {};
  definirFabriqueAgent((): AgentBac => ({
    hello: async () => ({}),
    archive: async (_paths, o): Promise<ArchiveAgent> => {
      received["archive"] = { maxBytes: o.maxBytes, maxFiles: o.maxFiles };
      const a: ArchiveAgent & { fin: ArchiveCounts | null } = {
        debut: spec.debut ?? { files: 2, bytes: 10 },
        fin: null,
        async fermer() {},
        async *[Symbol.asyncIterator]() {
          for (const p of spec.progress ?? [{ files: 1, bytes: 5, current: "a.txt" }])
            yield { progress: true as const, ...p };
          yield Buffer.from("tgz");
          a.fin = spec.fin === undefined ? { files: 2, bytes: 10 } : spec.fin;
        },
      };
      return a;
    },
    extract: async (_p, d, o) => {
      received["extract"] = { maxBytes: o.maxBytes, maxFile: o.maxFile, maxMembers: o.maxMembers };
      if (typeof d === "object" && "flux" in d) for await (const _ of d.flux) void _;
      return spec.extraction ?? { files: 2, bytes: 10, conflicts: 0, conflict_paths: [] };
    },
  }));
  const identity = creerIdentite({
    user_id: 7,
    username: "hugo",
    network_profile_id: "isolated",
    forced_network_profile_id: "",
  });
  const headers = { authorization: `Bearer ${SVC}`, [IDENTITY_HEADER]: sign(identity, SVC) };
  try {
    const url =
      spec.flow === "list"
        ? "/api/sandbox/snapshots"
        : spec.flow === "create"
          ? "/api/sandbox/snapshots/create"
          : spec.flow === "delete"
            ? `/api/sandbox/snapshots/${spec.restoreId ?? "1".repeat(32)}`
            : `/api/sandbox/snapshots/${spec.restoreId ?? "1".repeat(32)}/restore`;
    const method = spec.flow === "list" ? "GET" : spec.flow === "delete" ? "DELETE" : "POST";
    const r = await host.app.inject({
      method,
      url,
      headers: spec.body === undefined ? headers : { ...headers, "content-type": "application/json" },
      ...(spec.body === undefined ? {} : { payload: spec.body }),
    });
    let body: unknown;
    if (spec.flow === "list" || spec.flow === "delete") body = r.statusCode === 500 ? r.body : r.json();
    else
      body = r.body
        .split("\n")
        .filter((l) => l !== "")
        .map((l) => JSON.parse(l) as Dict);
    const known = new Set((spec.metas ?? []).map((m) => m.id));
    const left = readdirSync(folder)
      .filter((f) => f.endsWith(".tar.gz"))
      .map((f) => f.slice(0, -".tar.gz".length))
      .map((id) => (known.has(id) ? id : NEW_ID.test(id) ? "<new>" : id))
      .sort();
    const planted = Object.fromEntries(
      (spec.plant ?? []).map((f) => [f, existsSync(path.join(tmp, "sb", f))]),
    );
    const files = Object.fromEntries(
      readdirSync(folder)
        .filter((f) => f.endsWith(".json"))
        .map((f) => [f, readFileSync(path.join(folder, f), "utf8")]),
    );
    return { status: r.statusCode, body: mask(body), left, agent: received, planted, raw: r.body, files };
  } finally {
    definirFabriqueAgent(null);
    resetUserSandboxCache();
    oublierConfigurationAudit();
    restore();
    vi.unstubAllEnvs();
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The id, date and duration of a snapshot created by the run differ from run to run. */
function mask(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(mask);
  if (v !== null && typeof v === "object") {
    const out: Dict = {};
    for (const [k, x] of Object.entries(v)) {
      if (k === "ts" && typeof x === "number" && x > 1_700_000_000 && x < 4_000_000_000) out[k] = "<now>";
      else if (k === "id" && typeof x === "string" && NEW_ID.test(x) && !/^(.)\1{31}$/u.test(x))
        out[k] = "<new>";
      else if (k === "duration_sec") out[k] = "<duration>";
      else if (k === "name" && typeof x === "string" && /^Snapshot \d\d\/\d\d\/\d{4} \d\d:\d\d$/u.test(x))
        out[k] = "<default name>";
      else out[k] = mask(x);
    }
    return out;
  }
  return v;
}

export async function snapshotHost(): Promise<HoteTest> {
  return hoteTest();
}

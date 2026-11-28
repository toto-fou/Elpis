// SPDX-License-Identifier: MIT
/** apps/core/test/admin/executors-view.test.ts — GET /api/admin/executors: what the console shows for each form a stored `executors` section can hold, through the route. */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { FastifyReply, FastifyRequest } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { creerFamilleAdminExecuteurs } from "../../src/admin/routes-executeurs";
import { journalMuet } from "../aides";

type Dict = Record<string, unknown>;

let dir: string;
let restore: () => void;
let db: BaseDeTest;
let n = 0;

beforeAll(() => {
  dir = mkdtempSync(path.join(tmpdir(), "elpis-executors-view-"));
  restore = surchargerConfig({ CONFIG_JSON_PATH: path.join(dir, "config.json") });
  db = ouvrirBaseDeTest("sqlite");
});
afterAll(async () => {
  restore();
  await db.fermer();
  rmSync(dir, { recursive: true, force: true });
});

/** The reply of GET /api/admin/executors for a config.json holding `file`, as parsed JSON; a thrown error gives its name. */
function show(file: unknown): Dict | string {
  writeFileSync(path.join(dir, "config.json"), JSON.stringify(file) + " ".repeat(++n));
  invalidateConfigCache();
  const family = creerFamilleAdminExecuteurs({ base: db.base, journal: journalMuet });
  const route = family.routes.find((r) => r.methode === "GET" && r.chemin === "/api/admin/executors");
  let body = "";
  const reply = {
    headers: () => reply,
    type: () => reply,
    send: (text: string) => {
      body = text;
      return reply;
    },
  };
  try {
    void route?.traiter({} as FastifyRequest, reply as unknown as FastifyReply);
  } catch (e) {
    return e instanceof Error ? e.name : "thrown";
  }
  return JSON.parse(body) as Dict;
}
const config = (executors: unknown): Dict => {
  const r = show({ executors });
  return typeof r === "string" ? { thrown: r } : (r["config"] as Dict);
};
/** Key of the view → rows of [stored form, what the view shows]; "throws" is a failed reply. */
const ROWS: Record<string, [unknown, unknown][]> = {
  force_user_docker: [
    [true, true],
    [false, false],
    ["false", false],
    ["off", false],
    ["0", false],
    ["yes", true],
    [1, true],
    [0, false],
    [null, false],
    ["maybe", false],
    [[], false],
    [[1], false],
    ["", false],
    [{}, false],
  ],
  idle_kill_hours: [
    [12, 12],
    ["12", 12],
    [12.7, 12],
    [0, 0],
    [null, 24],
    ["x", 24],
    ["", 24],
    [true, 24],
    [[], 24],
    ["12.5", 24],
  ],
  exec_user: [
    ["1:2", "1:2"],
    [" 5:6 ", "5:6"],
    [5, "10001:10001"],
    [null, "10001:10001"],
    ["", "10001:10001"],
    ["root", "10001:10001"],
    [false, "10001:10001"],
    [["a"], "10001:10001"],
  ],
  runtime: [
    ["runc", "runc"],
    [" kata ", "kata"],
    [5, ""],
    [null, ""],
    ["", ""],
    [true, ""],
    [["a"], ""],
    [0, ""],
  ],
  extra_run_args: [
    [
      ["--shm-size", "2g"],
      ["--shm-size", "2g"],
    ],
    [["--privileged"], []],
    [["a", " ", 1, null], []],
    ["x", []],
    [null, []],
    [[], []],
    [{}, []],
    [5, []],
    [["--shm-size"], []],
    [
      ["-e", "A=1"],
      ["-e", "A=1"],
    ],
    [
      ["--shm-size", "2g", "  "],
      ["--shm-size", "2g"],
    ],
  ],
  allow_sudo: [
    [true, true],
    [false, false],
    ["false", false],
    ["true", true],
    [1, true],
    [0, false],
    [null, false],
    ["x", false],
    ["", false],
    [[], false],
    [{}, false],
  ],
  image: [
    ["elpis/sandbox:1.8.0", "elpis/sandbox:1.8.0"],
    ["x/y:1", "x/y:1"],
    [" x/y:1 ", "x/y:1"],
    [5, "elpis/sandbox:1.8.0"],
    [null, "elpis/sandbox:1.8.0"],
    ["", "elpis/sandbox:1.8.0"],
    [true, "elpis/sandbox:1.8.0"],
    ["elpis/sandbox:9", "elpis/sandbox:1.8.0"],
    [["a"], "elpis/sandbox:1.8.0"],
  ],
  disk: [
    [
      { warn_pct: 50, refuse_pct: 60 },
      { warn_pct: 50, refuse_pct: 60 },
    ],
    [{ warn_pct: "50" }, { warn_pct: 50, refuse_pct: 97 }],
    [{ warn_pct: 50.5 }, { warn_pct: 50, refuse_pct: 97 }],
    [{}, { warn_pct: 85, refuse_pct: 97 }],
    [null, { warn_pct: 85, refuse_pct: 97 }],
    ["x", { warn_pct: 85, refuse_pct: 97 }],
    [
      { warn_pct: 99, refuse_pct: 50 },
      { warn_pct: 85, refuse_pct: 97 },
    ],
    [{ warn_pct: "x" }, { warn_pct: 85, refuse_pct: 97 }],
    [{ warn_pct: 5 }, { warn_pct: 85, refuse_pct: 97 }],
  ],
  jobs: [
    [
      { max_per_chat: 7 },
      {
        max_per_chat: 7,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      { max_per_chat: "7" },
      {
        max_per_chat: 7,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      { max_per_chat: 7.9 },
      {
        max_per_chat: 7,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      { max_per_chat: "x" },
      {
        max_per_chat: 3,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      { max_per_chat: 0 },
      {
        max_per_chat: 3,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      {},
      {
        max_per_chat: 3,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      null,
      {
        max_per_chat: 3,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      "x",
      {
        max_per_chat: 3,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
    [
      { wake_concurrency: 9 },
      {
        max_per_chat: 3,
        max_per_user: 5,
        max_depth: 5,
        wakes_per_hour: 12,
        max_runtime_h: 24,
        event_max_bytes: 3072,
        wake_max_bytes: 8192,
        wake_concurrency: 1,
        retention_days: 7,
      },
    ],
  ],
  limits: [
    [{ memory_mb: 512 }, { memory_mb: 512, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
    [
      { memory_mb: "512", cpu_quota_pct: 50.5, extra: 1 },
      { memory_mb: 512, cpu_quota_pct: 50, pids_max: 512, timeout_s: 600 },
    ],
    [{}, { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
    [null, { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
    ["x", { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
    [[], { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
    [{ memory_mb: null }, { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
    [{ pids_max: "x" }, { memory_mb: 2048, cpu_quota_pct: 100, pids_max: 512, timeout_s: 600 }],
  ],
};

const ISOLATED = {
  id: "isolated",
  name: "Isolé total",
  mode: "none",
  ips: [],
  description: "Aucun accès réseau. Sécurité maximale.",
  domains: [],
  ports: [],
  dns: [],
};

describe("executors view: what each stored form of a key shows", () => {
  for (const [key, rows] of Object.entries(ROWS)) {
    it(key, () => {
      const shown = rows.map(([form]) => {
        if (key === "image") {
          const r = show({ executors: { image: form } });
          return typeof r === "string" ? "throws" : r["image"];
        }
        const c = config({ [key]: form });
        return "thrown" in c ? "throws" : c[key];
      });
      expect(shown).toEqual(rows.map(([, expected]) => expected));
    });
  }

  it("network_profiles: the typed entry, protections read as the sandbox reads them, Git rule as applied", () => {
    const rows: [unknown, unknown][] = [
      [
        {
          id: "a",
          name: "A",
          mode: "bridge",
          ips: ["10.0.0.1"],
          ports: [80, "443", 1.5, null, "x"],
          block_lan: "false",
          git_access: "x",
          git_servers: ["Git.LAN:3000", 5, "bad host"],
        },
        [
          {
            id: "a",
            name: "A",
            mode: "bridge",
            ips: ["10.0.0.1"],
            description: "",
            domains: [],
            ports: [80, 443, null, null, null],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "servers",
            git_servers: ["git.lan:3000"],
          },
        ],
      ],
      [
        { id: "b" },
        [
          {
            id: "b",
            name: "",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        { id: " c ", name: 5, mode: 7, ips: "10.0.0.1", domains: [1, " "], dns: null, description: 5 },
        [
          {
            id: "c",
            name: "c",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        { id: "isolated", name: "I", mode: "bridge", ips: ["1.1.1.1"], block_host: true },
        [
          {
            id: "isolated",
            name: "I",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        { id: 5, name: ["x"], block_metadata: null, block_host: " " },
        [
          {
            id: "5",
            name: "5",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: true,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        "x",
        [
          {
            id: "",
            name: "",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        null,
        [
          {
            id: "",
            name: "",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        {},
        [
          {
            id: "",
            name: "",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
      [
        [],
        [
          {
            id: "",
            name: "",
            mode: "none",
            ips: [],
            description: "",
            domains: [],
            ports: [],
            dns: [],
            block_metadata: false,
            block_lan: false,
            block_host: false,
            git_access: "all",
            git_servers: [],
          },
        ],
      ],
    ];
    const shown = rows.map(([form]) => config({ network_profiles: [form] })["network_profiles"]);
    expect(shown).toEqual(rows.map(([, expected]) => expected));
  });

  it("network_profiles: none stored (absent, empty, null, empty object) shows the built-in isolated profile", () => {
    const shown = [
      {},
      { network_profiles: [] },
      { network_profiles: null },
      { network_profiles: "x" },
      { network_profiles: {} },
    ].map((e) => config(e)["network_profiles"]);
    expect(shown).toEqual([[ISOLATED], [ISOLATED], [ISOLATED], [ISOLATED], [ISOLATED]]);
  });
});

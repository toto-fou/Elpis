// SPDX-License-Identifier: MIT
/** apps/toolhost/test/http-layer-bodies.test.ts — the tool host's bodies on the native layer: every key a handler reads is in its schema, every field the interface (or the core) sends reaches the handler, a wrong type is a 422 the interface decodes. */
import {
  schemaCorpsBacMoi,
  schemaCorpsBrancheGit,
  schemaCorpsCheminsGit,
  schemaCorpsClonerGit,
  schemaCorpsCommitGit,
  schemaCorpsConfigGit,
  schemaCorpsCopie,
  schemaCorpsCreerInstantane,
  schemaCorpsCreerSessionTerminal,
  schemaCorpsChemin,
  schemaCorpsDepotGit,
  schemaCorpsDiagnostics,
  schemaCorpsEnregistrement,
  schemaCorpsFusionGit,
  schemaCorpsInitGit,
  schemaCorpsPousserGit,
  schemaCorpsPreControleEnvoi,
  schemaCorpsPreparerApercu,
  schemaCorpsRebaseGit,
  schemaCorpsRechercheContenu,
  schemaCorpsRemisageGit,
  schemaCorpsRemoteGit,
  schemaCorpsRemplacement,
  schemaCorpsRenommerFichier,
  schemaCorpsRenommerSessionTerminal,
  schemaCorpsResoudreFusionGit,
  schemaCorpsRestaurerCommitGit,
  schemaCorpsSaisieTerminal,
  schemaCorpsTailleTerminal,
  schemaCorpsTirerGit,
  schemaCorpsVerifierEtats,
  schemaErreur422,
} from "@elpis/contracts";
import type { z } from "zod";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { layerHost } from "./http-layer-host";
import type { LayerHost } from "./http-layer-host";

const SHA = "0".repeat(64);

/** Route, its contract body, the keys its handler reads, and the bodies the interface sends. */
const CONTRACT_BODIES: readonly (readonly [string, z.ZodObject, readonly string[], readonly object[]])[] = [
  [
    "save",
    schemaCorpsEnregistrement,
    ["path", "content", "content_b64", "expected_mtime", "expected_sha256", "if_absent", "source"],
    [
      { path: "a.txt", content: "x", source: "restore", expected_sha256: SHA },
      { path: "a.txt", content: "x", expected_mtime: 1.5 },
      { path: "a.txt", content: "", if_absent: true, source: "restore" },
      { path: "a.png", content_b64: "eA==" },
    ],
  ],
  ["mkdir", schemaCorpsChemin, ["path"], [{ path: "d" }]],
  ["rename", schemaCorpsRenommerFichier, ["old_path", "new_path"], [{ old_path: "a", new_path: "b" }]],
  ["copy", schemaCorpsCopie, ["src", "dst"], [{ src: "a", dst: "b" }]],
  [
    "upload-precheck",
    schemaCorpsPreControleEnvoi,
    ["files", "total_bytes"],
    [{ total_bytes: 5, files: [{ path: "a", size: 5 }] }],
  ],
  [
    "check-mtimes",
    schemaCorpsVerifierEtats,
    ["files"],
    [
      {
        files: [
          { path: "a", mtime: 1.5, sha256: SHA },
          { path: "b", mtime: -1 },
        ],
      },
    ],
  ],
  [
    "grep",
    schemaCorpsRechercheContenu,
    ["query", "regex", "case_sensitive", "glob", "include_hidden"],
    [{ query: "x", regex: false, case_sensitive: true, glob: "*.py", include_hidden: false }],
  ],
  [
    "replace",
    schemaCorpsRemplacement,
    ["query", "replacement", "regex", "case_sensitive", "glob", "include_hidden", "dry_run", "paths"],
    [
      {
        query: "x",
        replacement: "y",
        regex: true,
        case_sensitive: false,
        glob: "",
        include_hidden: true,
        dry_run: true,
      },
      {
        query: "x",
        replacement: "y",
        regex: false,
        case_sensitive: false,
        glob: "",
        include_hidden: false,
        paths: ["a"],
      },
    ],
  ],
  [
    "lint and format",
    schemaCorpsDiagnostics,
    ["content", "filename"],
    [{ content: "x = 1\n", filename: "a.py" }],
  ],
  ["office prepare", schemaCorpsPreparerApercu, ["path", "view"], [{ path: "a.xlsx", view: "grid" }]],
  ["terminal input", schemaCorpsSaisieTerminal, ["data"], [{ data: "ls\r" }]],
  ["terminal resize", schemaCorpsTailleTerminal, ["rows", "cols"], [{ rows: 30, cols: 100 }]],
  ["terminal create", schemaCorpsCreerSessionTerminal, ["name"], [{ name: "build" }, {}]],
  ["terminal rename", schemaCorpsRenommerSessionTerminal, ["name"], [{ name: "build" }]],
  [
    "sandbox me",
    schemaCorpsBacMoi,
    ["mode", "network_profile_id"],
    [{ mode: "docker", network_profile_id: "web" }, { mode: "docker" }],
  ],
  ["snapshot create", schemaCorpsCreerInstantane, ["name"], [{ name: "avant" }]],
  ["git init", schemaCorpsInitGit, ["dir", "user_name", "user_email"], [{ dir: "projet" }]],
  [
    "git clone",
    schemaCorpsClonerGit,
    ["url", "dir", "cred_user", "cred_token", "cred_scope", "provider_type"],
    [
      { url: "https://h/x.git", dir: "" },
      { url: "https://h/x.git", dir: "x", cred_user: "u", cred_token: "t", cred_scope: "h/x" },
    ],
  ],
  [
    "git stage, unstage, discard",
    schemaCorpsCheminsGit,
    ["repo", "paths"],
    [{ paths: ["a"], repo: "p" }, { paths: [] }],
  ],
  ["git commit", schemaCorpsCommitGit, ["repo", "message"], [{ message: "m", repo: "p" }]],
  [
    "git push",
    schemaCorpsPousserGit,
    ["repo", "remote", "branch", "force", "cred_user", "cred_token"],
    [{ force: false, cred_user: "u", cred_token: "t", repo: "p" }],
  ],
  [
    "git pull",
    schemaCorpsTirerGit,
    ["repo", "rebase", "cred_user", "cred_token"],
    [{ rebase: true, repo: "p" }],
  ],
  ["git fetch, merge-abort, revert-last", schemaCorpsDepotGit, ["repo"], [{ repo: "p" }, {}]],
  [
    "git checkout",
    schemaCorpsBrancheGit,
    ["repo", "branch", "create"],
    [{ branch: "b", create: true, repo: "p" }],
  ],
  [
    "git merge",
    schemaCorpsFusionGit,
    ["repo", "branch", "strategy"],
    [{ branch: "b", strategy: "", repo: "p" }],
  ],
  [
    "git merge-resolve",
    schemaCorpsResoudreFusionGit,
    ["repo", "strategy", "files"],
    [{ strategy: "theirs", files: ["a"] }, { strategy: "ours" }],
  ],
  ["git rebase", schemaCorpsRebaseGit, ["repo", "branch", "abort", "continue"], [{ branch: "b" }]],
  ["git stash", schemaCorpsRemisageGit, ["repo", "action", "message"], [{ action: "push", message: "" }]],
  ["git remote", schemaCorpsRemoteGit, ["repo", "url", "name"], [{ url: "https://h/x.git" }]],
  [
    "git config",
    schemaCorpsConfigGit,
    ["repo", "user.name", "user.email"],
    [{ "user.name": "u", "user.email": "e" }],
  ],
  [
    "git restore-commit",
    schemaCorpsRestaurerCommitGit,
    ["repo", "hash", "force"],
    [{ hash: "abcd1234", repo: "p" }],
  ],
];

describe("contract bodies of the tool host's routes", () => {
  it.each(CONTRACT_BODIES)("%s: the keys the handler reads are in the schema", (_route, schema, read) => {
    expect(Object.keys(schema.shape)).toEqual(expect.arrayContaining([...read]));
  });

  it.each(CONTRACT_BODIES)(
    "%s: every body the interface sends parses unchanged",
    (_route, schema, _read, bodies) => {
      for (const body of bodies) expect(schema.parse(body)).toEqual(body);
    },
  );
});

describe("routes on fakes: what reaches the handler, what a wrong type gives", () => {
  let host: LayerHost;
  beforeAll(async () => {
    host = await layerHost();
  });
  afterAll(async () => host.close());

  async function seenFor(method: string, url: string, body: object): Promise<[unknown, unknown[][]]> {
    host.seen.length = 0;
    const [status] = await host.send(method, url, JSON.stringify(body));
    return [status, [...host.seen]];
  }

  it("terminal: the typed text, the size and the session names reach the terminal", async () => {
    expect(await seenFor("POST", "/api/terminal/input", { data: "ls\r" })).toEqual([
      200,
      [
        ["obtain", 7],
        ["write", "ls\r"],
      ],
    ]);
    expect(await seenFor("POST", "/api/terminal/resize", { rows: 30, cols: 100 })).toEqual([
      200,
      [
        ["obtain", 7],
        ["resize", 30, 100],
      ],
    ]);
    expect(await seenFor("POST", "/api/terminal/sessions", { name: " build " })).toEqual([
      200,
      [["insert", 7, null, "build"]],
    ]);
    expect(await seenFor("PATCH", "/api/terminal/sessions/abc", { name: " n " })).toEqual([
      200,
      [["rename", "abc", 7, "n"]],
    ]);
  });

  it("jobs: the ids, the cursor, who stops and the purge reach the watcher and the agent", async () => {
    expect(
      await seenFor("POST", "/api/internal/jobs/watch", { job_ids: ["j-0123abcd", "x"], since_seq: 4 }),
    ).toEqual([200, [["watch", ["j-0123abcd"], 4]]]);
    expect(
      await seenFor("POST", "/api/internal/jobs/kill", { job_ids: ["j-0123abcd"], by: "user", purge: true }),
    ).toEqual([200, [["kill", "j-0123abcd", "user", true]]]);
    expect(await seenFor("POST", "/api/internal/jobs/kill", { job_ids: ["j-0123abcd"] })).toEqual([
      200,
      [["kill", "j-0123abcd", "core", false]],
    ]);
  });

  it("internal and multi-file bodies: each field read decides the outcome", async () => {
    const outcomes = [
      await host.send("POST", "/api/internal/sandbox/restore", JSON.stringify({ stamp: 5 })),
      await host.send("POST", "/api/internal/sandbox/restore", JSON.stringify({ stamp: 0 })),
      await host.send("POST", "/api/internal/browser/cleanup-children", JSON.stringify({ older_than_ms: 5 })),
      await host.send(
        "POST",
        "/api/internal/browser/cleanup-children",
        JSON.stringify({ older_than_ms: -1 }),
      ),
      await host.send("POST", "/api/internal/browser/session-url", JSON.stringify({ session_id: "s" })),
      await host.send("POST", "/api/internal/browser/session-url", JSON.stringify({ session_id: "" })),
      await host.send("POST", "/api/sandbox/download-multi", JSON.stringify({ paths: ["a"] })),
      await host.send("POST", "/api/sandbox/download-multi", JSON.stringify({ paths: [] })),
    ];
    expect(outcomes.map(([status]) => status)).toEqual([200, 400, 200, 400, 200, 400, 503, 400]);
  });

  it.each([
    ["POST", "/api/sandbox/save", { path: 5, content: "x" }, "path", "texte"],
    ["POST", "/api/sandbox/upload-precheck", { total_bytes: "5" }, "total_bytes", "nombre"],
    ["POST", "/api/sandbox/grep", { query: "x", regex: "yes" }, "regex", "booléen"],
    ["POST", "/api/sandbox/download-multi", { paths: "a" }, "paths", "liste"],
    ["POST", "/api/terminal/resize", { rows: "30" }, "rows", "nombre"],
    ["POST", "/api/sandbox/me", { mode: 5 }, "mode", "texte"],
    ["POST", "/api/internal/jobs/watch", { since_seq: true }, "since_seq", "nombre"],
    ["POST", "/api/internal/sandbox/restore", { stamp: "5" }, "stamp", "nombre"],
  ] as const)(
    "%s %s: a wrong type is a 422 the interface decodes",
    async (method, url, body, field, name) => {
      const [status, detail] = await host.send(method, url, JSON.stringify(body));
      expect(status).toBe(422);
      expect(schemaErreur422.safeParse({ detail }).success).toBe(true);
      expect(detail).toEqual([
        { type: "invalid_type", loc: ["body", field], msg: `type invalide (${name} attendu)`, input: null },
      ]);
    },
  );
});

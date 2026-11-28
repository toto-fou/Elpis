// SPDX-License-Identifier: MIT
/** apps/toolhost/test/json-spelling-characterization.test.ts — how the host reads request bodies, cache files, snapshot files and the core's replies, and how it writes numbers and text in its replies, headers, files and rows: one table per boundary, scripted agents and temporary folders only. */
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Dict } from "@elpis/common";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { AgentClient } from "@elpis/fichiers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { rewriteHtml } from "../src/apercu-reecriture";
import { baseHote, fermerBaseHote, ouvrirBaseHote } from "../src/base-hote";
import { metriqueHote } from "../src/files/metrique";
import { archiverDossier } from "../src/mcp/skill-run/archive";
import { readManifest, writeManifest } from "../src/office/apercu";
import { ClientRappel } from "../src/rappel";
import { etagAgent } from "../src/reponse-agent";
import { configTest, dossierTemporaire, entetes, hoteTest, journalMuet, SVC } from "./aides";
import type { HoteTest } from "./aides";
import { play } from "./snapshots-host";
import { lanceurFactice } from "./terminal-aides";

/** A sandbox date in nanoseconds that is a whole second, and one that is not. */
const WHOLE = 1764000001000000000n;
const FRACTION = 1764000000123456789n;
const INO = 9007199254740993n;

type Entry = Record<string, unknown>;
const fileEntry = (mtimeNs: bigint): Entry => ({
  path: "f.txt",
  kind: "file",
  link: false,
  size: 5,
  mtime_ns: mtimeNs,
  mode: 0o644,
  ino: INO,
  dev: 1,
});

/** An agent that answers every path with one file of the given date; writes and stats are recorded. */
function scriptedAgent(mtimeNs: bigint, seen: { writes: Entry[]; stats: string[] }): AgentClient {
  return {
    stat: async (paths: Iterable<string>) => {
      const p = [...paths];
      seen.stats.push(...p);
      return p.map(() => fileEntry(mtimeNs));
    },
    fsop: async (op: string) =>
      op === "du" ? { ok: true, bytes: 5, entries: 1, complete: true } : { ok: true },
    read: async () => ({
      data: Buffer.from("hello"),
      stat: { size: 5, mtime_ns: mtimeNs, ino: INO, dev: 1, mode: 0o644 },
    }),
    write: async (p: string, _d: Buffer, o: Entry = {}) => {
      seen.writes.push({ path: p, ...o });
      return { size: 3, sha256: "0".repeat(64), mtime_ns: mtimeNs, created: false, written: 3 };
    },
    grep: async () => [[], null],
    list: async () => ({ entries: [], errors: [], truncated: false }),
  } as unknown as AgentClient;
}

const UTF8_BOM = Buffer.from([0xef, 0xbb, 0xbf]);
const utf16 = (text: string): Buffer =>
  Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")]);

describe("file routes of the editor", () => {
  let tmp = "";
  let clean: () => void = () => undefined;
  let restore: () => void = () => undefined;
  let h: HoteTest;
  let mtimeNs = WHOLE;
  let seen: { writes: Entry[]; stats: string[] };

  beforeEach(async () => {
    [tmp, clean] = dossierTemporaire("elpis-th-json-");
    vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(tmp, "fh"));
    writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ app: { sandbox_quota_mb: 100 } }));
    invalidateConfigCache();
    restore = surchargerConfig({
      SANDBOX_DIR: path.join(tmp, "sb"),
      CONFIG_JSON_PATH: path.join(tmp, "config.json"),
    });
    mtimeNs = WHOLE;
    seen = { writes: [], stats: [] };
    h = await hoteTest(configTest(), {
      bacFichiers: {
        racine: async () => path.join(tmp, "work"),
        agent: async () => scriptedAgent(mtimeNs, seen),
      },
    });
  });

  afterEach(async () => {
    await h.fermer();
    restore();
    vi.unstubAllEnvs();
    clean();
  });

  const send = (method: string, url: string, payload?: string | Buffer) =>
    h.app.inject({
      method: method as "POST",
      url,
      headers: { ...entetes(), ...(payload !== undefined ? { "content-type": "application/json" } : {}) },
      ...(payload !== undefined ? { payload } : {}),
    });

  const FORM_LABELS = [
    "valid",
    "UTF-8 with a byte order mark",
    "UTF-16 with a byte order mark",
    "not JSON",
    "empty",
    "invalid UTF-8 in a text",
    "NaN for a number",
    "an array",
  ];
  const OBJECT_REQUIRED = '400 "Corps JSON (objet) requis"';
  const NOT_A_LIST = '400 "files doit être une liste"';
  const EMPTY_QUERY = '400 "Query vide"';
  const NO_URL = '400 "URL requise"';
  const BAD_BODY = '400 "Corps JSON invalide"';
  const NO_PATHS = `400 "Missing 'paths' (non-empty list expected)"`;
  const UNSUPPORTED = '415 {"code":"unsupported","message":"Format non pris en charge"}';
  const INVALID = '400 {"code":"invalid","message":"Requête invalide"}';

  it("a request body, form by form: status and detail of each route", async () => {
    const SAVE = '{"path": "f.txt", "content": "new"}';
    const forms: [string, string | Buffer][] = [
      ["valid", SAVE],
      ["UTF-8 with a byte order mark", Buffer.concat([UTF8_BOM, Buffer.from(SAVE)])],
      ["UTF-16 with a byte order mark", utf16(SAVE)],
      ["not JSON", "{pas du json"],
      ["empty", ""],
      [
        "invalid UTF-8 in a text",
        Buffer.concat([
          Buffer.from('{"path": "f.txt", "content": "'),
          Buffer.from([0xff]),
          Buffer.from('"}'),
        ]),
      ],
      ["NaN for a number", '{"path": "f.txt", "content": "new", "expected_mtime": NaN}'],
      ["an array", "[1]"],
    ];
    const routes = [
      ["POST", "/api/sandbox/save"],
      ["POST", "/api/sandbox/check-mtimes"],
      ["POST", "/api/sandbox/download-multi"],
      ["POST", "/api/sandbox/upload-precheck"],
      ["POST", "/api/sandbox/grep"],
      ["POST", "/api/sandbox/lint"],
      ["POST", "/api/sandbox/git/clone"],
      ["POST", "/api/sandbox/office/prepare"],
      ["POST", "/api/sandbox/format"],
      ["POST", "/api/sandbox/mkdir"],
      ["POST", "/api/sandbox/rename"],
      ["POST", "/api/sandbox/copy"],
      ["POST", "/api/sandbox/git/init"],
      ["POST", "/api/sandbox/me"],
    ] as const;
    const got: Record<string, string[]> = {};
    for (const [method, url] of routes) {
      const outcomes: string[] = [];
      for (const [, payload] of forms) {
        const r = await send(method, url, payload);
        const detail = r.statusCode === 500 ? r.body : JSON.stringify((r.json() as Dict)["detail"] ?? null);
        outcomes.push(`${r.statusCode} ${detail}`);
      }
      got[url] = outcomes;
    }
    expect(forms.map(([label]) => label)).toEqual(FORM_LABELS);
    const E500 = "500 Internal Server Error";
    // A route that lets a body that is not JSON fail keeps that 500; a form only json.loads read is a 400.
    const unread = (valid: string, last: string) => [
      valid,
      valid,
      BAD_BODY,
      E500,
      E500,
      E500,
      BAD_BODY,
      last,
    ];
    const SAVE_NAN =
      '412 {"code":"conflict","missing":false,"mtime":1764000001,"sha256":null,"message":"Le fichier a changé sur le disque"}';
    // One row per route: the outcome of each form, in the order of FORM_LABELS.
    expect(got).toEqual({
      "/api/sandbox/save": ["200 null", "200 null", BAD_BODY, E500, E500, E500, SAVE_NAN, OBJECT_REQUIRED],
      "/api/sandbox/check-mtimes": [
        NOT_A_LIST,
        NOT_A_LIST,
        ...Array(5).fill('400 "JSON requis"'),
        NOT_A_LIST,
      ],
      "/api/sandbox/download-multi": [
        NO_PATHS,
        NO_PATHS,
        ...Array(5).fill('400 "Invalid JSON body"'),
        NO_PATHS,
      ],
      "/api/sandbox/upload-precheck": [
        "200 null",
        "200 null",
        ...Array(5).fill('400 "JSON invalide"'),
        '400 "Corps invalide"',
      ],
      "/api/sandbox/grep": [EMPTY_QUERY, EMPTY_QUERY, ...Array(5).fill('400 "Body JSON requis"'), E500],
      "/api/sandbox/lint": unread("200 null", E500),
      "/api/sandbox/git/clone": unread(NO_URL, E500),
      "/api/sandbox/office/prepare": [UNSUPPORTED, UNSUPPORTED, ...Array(6).fill(INVALID)],
      "/api/sandbox/format": unread("200 null", E500),
      "/api/sandbox/mkdir": unread("200 null", E500),
      "/api/sandbox/rename": unread('400 "Old and new paths required"', E500),
      "/api/sandbox/copy": unread('400 "Source et destination requises"', E500),
      "/api/sandbox/git/init": unread(E500, E500),
      "/api/sandbox/me": unread("200 null", E500),
    });
  });

  it("dates in replies, conflict bodies and headers", async () => {
    const rows: Record<string, unknown> = {};
    for (const ns of [WHOLE, FRACTION]) {
      mtimeNs = ns;
      const label = ns === WHOLE ? "whole second" : "fraction";
      const save = await send("POST", "/api/sandbox/save", '{"path": "f.txt", "content": "new"}');
      const conflict = await send(
        "POST",
        "/api/sandbox/save",
        '{"path": "f.txt", "content": "new", "expected_mtime": 1.0}',
      );
      const check = await send(
        "POST",
        "/api/sandbox/check-mtimes",
        '{"files": [{"path": "f.txt", "mtime": 1.0, "size": 9007199254740993}, {"path": "été.txt", "mtime": 1764000001.0, "size": 5}]}',
      );
      const download = await send("GET", "/api/sandbox/download?path=f.txt");
      rows[label] = {
        save: save.body.replace(/"sha256":"[0-9a-f]+"/u, '"sha256":"…"'),
        conflict: [conflict.statusCode, conflict.body],
        check: check.body,
        "x-mtime": download.headers["x-mtime"],
        etag: etagAgent(5, ns, INO),
      };
    }
    rows["quota"] = (await send("GET", "/api/sandbox/quota")).body;
    expect(seen.stats).toContain("été.txt");
    const conflictOf = (mtime: string) =>
      `{"detail":{"code":"conflict","missing":false,"mtime":${mtime},"sha256":null,"message":"Le fichier a changé sur le disque"}}`;
    const staleOf = (mtime: string) => `{"path":"f.txt","new_mtime":${mtime},"size":5,"sha256":null}`;
    expect(rows).toEqual({
      "whole second": {
        save: '{"ok":true,"size":3,"mtime":1764000001,"sha256":"…"}',
        conflict: [412, conflictOf("1764000001")],
        check: `{"stale":[${staleOf("1764000001")}],"truncated":false}`,
        "x-mtime": "1764000001",
        etag: '"287d5e2db5d003dc82a187ec483fdb12"',
      },
      fraction: {
        save: '{"ok":true,"size":3,"mtime":1764000000.1234567,"sha256":"…"}',
        conflict: [412, conflictOf("1764000000.1234567")],
        check: `{"stale":[${staleOf("1764000000.1234567")},{"path":"été.txt","new_mtime":1764000000.1234567,"size":5,"sha256":null}],"truncated":false}`,
        "x-mtime": "1764000000.1234567",
        etag: '"4728dca8a8d5563503b1e84d93b3bb22"',
      },
      quota:
        '{"used_mb":0,"quota_mb":100,"pct":0,"used_bytes":0,"quota_bytes":104857600,"remaining_bytes":104857600}',
    });
  });
});

describe("host gate and MCP facade", () => {
  let h: HoteTest;
  beforeAll(async () => {
    h = await hoteTest(configTest({ families: ["fs", "git"], familles_natives: [] }));
  });
  afterAll(async () => h.fermer());

  it("refusal bodies, byte for byte", async () => {
    const auth = { authorization: `Bearer ${SVC}` };
    const rows = await Promise.all([
      h.app.inject({ method: "GET", url: "/api/sandbox/tree" }),
      h.app.inject({ method: "GET", url: "/api/sandbox/tree", headers: auth }),
      h.app.inject({ method: "POST", url: "/mcp/fs", headers: { ...auth, origin: "http://evil.example" } }),
      h.app.inject({ method: "POST", url: "/mcp/office/x", headers: auth }),
      h.app.inject({ method: "POST", url: "/mcp/fs", headers: auth }),
    ]);
    expect(rows.map((r) => `${r.statusCode} ${r.body}`)).toEqual([
      '401 {"detail":"jeton de service requis"}',
      `401 {"detail":"enveloppe d'identité absente ou invalide"}`,
      '403 {"error":"origine non autorisée"}',
      `404 {"error":"famille d'outils inconnue : office/x"}`,
      '503 {"detail":"MCP service unavailable: family not served by the tool host"}',
    ]);
  });

  it("the health reply: a whole uptime", async () => {
    const now = 1_800_000_000_000;
    const s = await hoteTest(configTest(), { demarreA: now / 1000 - 12 });
    try {
      vi.spyOn(Date, "now").mockReturnValue(now);
      const r = await s.app.inject({ method: "GET", url: "/health" });
      expect(r.body).toBe(
        '{"ok":true,"service":"elpis-toolhost","uptime_s":12,"families":[],"tools":0,"mcp_path":"/mcp","sse_path":"","transports":[],"auth":true}',
      );
    } finally {
      vi.restoreAllMocks();
      await s.fermer();
    }
  });
});

describe("replies of the core to the host's callbacks", () => {
  const servers: Server[] = [];
  afterEach(async () => {
    for (const s of servers.splice(0)) {
      s.closeAllConnections();
      await new Promise((done) => s.close(done));
    }
  });

  async function core(text: string): Promise<string> {
    const s = createServer((_req, res) =>
      res.writeHead(200, { "content-type": "application/json" }).end(text),
    );
    await new Promise<void>((done) => s.listen(0, "127.0.0.1", done));
    servers.push(s);
    return `http://127.0.0.1:${(s.address() as AddressInfo).port}/`;
  }

  it("an identity reply, form by form", async () => {
    const forms: [string, string][] = [
      [
        "valid, non-ASCII name",
        '{"ok": true, "user_id": 7, "username": "hélène", "network_profile_id": "isolated"}',
      ],
      ["a float written 7.0 for the id", '{"ok": true, "user_id": 7.0, "username": "bob"}'],
      ["NaN in a field", '{"ok": true, "user_id": 7, "username": "bob", "extra": NaN}'],
      ["not JSON", "{pas du json"],
    ];
    const got: Record<string, unknown> = {};
    for (const [label, text] of forms) {
      const c = new ClientRappel({ appUrl: await core(text), jeton: SVC, journal: journalMuet });
      got[label] = await c.identityForUsername("bob");
    }
    const bob = { user_id: 7, username: "bob", network_profile_id: "", is_admin: false };
    expect(got).toEqual({
      "valid, non-ASCII name": { ...bob, username: "hélène", network_profile_id: "isolated" },
      "a float written 7.0 for the id": bob,
      "NaN in a field": null,
      "not JSON": null,
    });
  });
});

describe("pages in preview", () => {
  it("the redirect script carries the resolver base as a JSON text", () => {
    const base = "/api/sandbox/pv/T0k3n/~r/d%C3%A9t%C3%A9/";
    expect(rewriteHtml("<head><title>x</title></head>", base)).toContain(
      '})("/api/sandbox/pv/T0k3n/~r/d%C3%A9t%C3%A9/");</script>',
    );
  });
});

describe("office preview cache", () => {
  let tmp = "";
  let clean: () => void = () => undefined;
  beforeEach(() => {
    [tmp, clean] = dossierTemporaire("elpis-th-json-office-");
  });
  afterEach(() => clean());

  it("the manifest file a write leaves", () => {
    writeManifest(tmp, {
      v: 1,
      key: "k",
      rel: "rapports/été.docx",
      kind: "docx",
      size: 3,
      mtime: 1700000000.25,
    });
    expect(readFileSync(path.join(tmp, "manifest.json"), "utf8")).toBe(
      '{"v":1,"key":"k","rel":"rapports/été.docx","kind":"docx","size":3,"mtime":1700000000.25}',
    );
  });

  it("a manifest file, form by form", async () => {
    const ID = '"v": 1, "key": "k", "rel": "a.docx"';
    const forms: [string, string | Buffer][] = [
      ["valid", `{${ID}}`],
      ["UTF-8 with a byte order mark", Buffer.concat([UTF8_BOM, Buffer.from(`{${ID}}`)])],
      ["NaN for the size", `{${ID}, "size": NaN}`],
      [
        "invalid UTF-8 in a text",
        Buffer.concat([Buffer.from(`{${ID}, "x": "`), Buffer.from([0xff]), Buffer.from('"}')]),
      ],
    ];
    const got: Record<string, unknown> = {};
    for (const [label, text] of forms) {
      writeFileSync(path.join(tmp, "manifest.json"), text);
      got[label] = (await readManifest(tmp))?.raw ?? null;
    }
    const read = { v: 1, key: "k", rel: "a.docx" };
    expect(got).toEqual({
      valid: read,
      "UTF-8 with a byte order mark": read,
      "NaN for the size": null,
      "invalid UTF-8 in a text": null,
    });
  });
});

describe("snapshots", () => {
  let host: HoteTest;
  beforeAll(async () => {
    host = await hoteTest();
  });
  afterAll(async () => host.fermer());

  it("the list over the restore marker and the metadata files", async () => {
    const ID = "a".repeat(32);
    const metas = (json: unknown) => [{ id: ID, json }];
    const rows: [string, Parameters<typeof play>[1]][] = [
      [
        "marker with a float written 1.0",
        { name: "m1", flow: "list", metas: [], marker: '{"snap_id": "x", "ts": 1700000000.0}' },
      ],
      ["marker not JSON", { name: "m2", flow: "list", metas: [], marker: "{pas du json" }],
      [
        "meta with a non-ASCII name and 1.0",
        {
          name: "m3",
          flow: "list",
          metas: metas(`{"id": "${ID}", "name": "été", "ts": 5, "duration_sec": 1.0}`),
        },
      ],
      [
        "meta with NaN",
        { name: "m4", flow: "list", metas: metas(`{"id": "${ID}", "ts": 5, "duration_sec": NaN}`) },
      ],
      ["meta not JSON", { name: "m5", flow: "list", metas: metas("{pas du json") }],
    ];
    const got: Record<string, unknown> = {};
    for (const [label, spec] of rows) {
      const r = await play(host, spec);
      got[label] = [r.status, r.raw];
    }
    const list = (items: string, marker: string) =>
      `{"items":[${items}],"max":10,"last_restore_incomplete":${marker}}`;
    expect(got).toEqual({
      "marker with a float written 1.0": [200, list("", '{"snap_id":"x","ts":1700000000}')],
      "marker not JSON": [200, list("", "{}")],
      "meta with a non-ASCII name and 1.0": [
        200,
        list(`{"id":"${ID}","name":"été","ts":5,"duration_sec":1}`, "null"),
      ],
      "meta with NaN": [200, list("", "null")],
      "meta not JSON": [200, list("", "null")],
    });
  });

  it("a creation: the stream and the metadata file it writes", async () => {
    const r = await play(host, {
      name: "create",
      flow: "create",
      body: '{"name": "été"}',
      progress: [{ files: 1, bytes: 5, current: "é.txt" }],
      debut: { files: 2, bytes: 10 },
    });
    const masked = (t: string): string =>
      t
        .replace(/[0-9a-f]{32}/gu, "<id>")
        .replace(/("ts": ?)\d+/gu, "$1<now>")
        .replace(/("duration_sec": ?)[0-9.e-]+/gu, "$1<duration>");
    expect(masked(r.raw).split("\n")).toEqual([
      '{"event":"preparing","phase":"snapshot"}',
      '{"event":"start","phase":"snapshot","total_files":2,"total_bytes":10}',
      '{"event":"progress","phase":"snapshot","files_done":1,"total_files":2,"bytes_done":5,"total_bytes":10,"pct":50,"current_file":"é.txt"}',
      '{"event":"done","phase":"snapshot","snapshot":{"id":"<id>","name":"été","ts":<now>,"duration_sec":<duration>,"file_count":2,"src_bytes":10,"archive_bytes":3}}',
      "",
    ]);
    expect(Object.entries(r.files).map(([k, v]) => [masked(k), masked(v)])).toEqual([
      [
        "<id>.json",
        '{\n  "id": "<id>",\n  "name": "été",\n  "ts": <now>,\n  "duration_sec": <duration>,\n  "file_count": 2,\n  "src_bytes": 10,\n  "archive_bytes": 3\n}\n',
      ],
    ]);
    const unread = await play(host, { name: "create", flow: "create", body: "{pas du json" });
    expect(unread.raw).toMatch(/"name": ?"Snapshot /u);
  });
});

describe("terminal sessions", () => {
  let dir = "";
  let h: HoteTest;
  let t: BaseDeTest;
  let restore: () => void = () => undefined;
  beforeAll(async () => {
    dir = realpathSync(mkdtempSync(path.join(tmpdir(), "elpis-th-json-term-")));
    restore = surchargerConfig({ SANDBOX_DIR: path.join(dir, "sb") });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    h = await hoteTest(configTest(), { base: t.base, lanceurPty: lanceurFactice().lanceur });
  });
  afterAll(async () => {
    await h?.fermer();
    await t?.fermer();
    restore();
    rmSync(dir, { recursive: true, force: true });
  });

  it("the name a creation reads, and the bodies of rename, resize and input that do not read", async () => {
    const got: Record<string, unknown> = {};
    for (const [label, payload] of [
      ["a float written 1.0", '{"name": 1.0}'],
      ["a non-ASCII name", '{"name": "été"}'],
      ["not JSON", "{pas du json"],
      ["UTF-16", utf16('{"name": "x"}')],
    ] as const) {
      const r = await h.app.inject({
        method: "POST",
        url: "/api/terminal/sessions",
        headers: { ...entetes(7, `u${label.length}`), "content-type": "application/json" },
        payload,
      });
      got[label] = [r.statusCode, ((r.json() as Dict)["session"] as Dict | undefined)?.["name"]];
    }
    const sid = String(
      (
        (
          (
            await h.app.inject({
              method: "GET",
              url: "/api/terminal/sessions",
              headers: entetes(7, "u18"),
            })
          ).json() as Dict
        )["sessions"] as Dict[]
      )[0]?.["sid"],
    );
    const unreadable: [string, string | Buffer][] = [
      ["not JSON", "{pas du json"],
      ["UTF-16", utf16('{"rows": 5}')],
      ["NaN", '{"rows": NaN, "data": "x", "name": "n"}'],
    ];
    for (const [method, url] of [
      ["PATCH", `/api/terminal/sessions/${sid}`],
      ["POST", "/api/terminal/resize"],
      ["POST", "/api/terminal/input"],
    ] as const)
      for (const [label, payload] of unreadable) {
        const r = await h.app.inject({
          method,
          url,
          headers: { ...entetes(7, "u18"), "content-type": "application/json" },
          payload,
        });
        got[`${url.split("/").at(-1) ?? ""}, ${label}`] = [r.statusCode, r.body];
      }
    const E500 = [500, "Internal Server Error"];
    const BAD = [400, '{"detail":"Corps JSON invalide"}'];
    expect(got).toEqual({
      "a float written 1.0": [200, "1"],
      "a non-ASCII name": [200, "été"],
      "not JSON": [200, "Terminal 1"],
      "UTF-16": [200, "Terminal 2"],
      [`${sid}, not JSON`]: E500,
      [`${sid}, UTF-16`]: BAD,
      [`${sid}, NaN`]: BAD,
      "resize, not JSON": E500,
      "resize, UTF-16": BAD,
      "resize, NaN": BAD,
      "input, not JSON": E500,
      "input, UTF-16": BAD,
      "input, NaN": BAD,
    });
  });
});

describe("skill_run archive", () => {
  it("the pax date of a file whose date is a whole second", async () => {
    const [dir, clean] = dossierTemporaire("elpis-th-json-skill-");
    try {
      mkdirSync(path.join(dir, "s"));
      writeFileSync(path.join(dir, "s", "a.txt"), "a");
      utimesSync(path.join(dir, "s", "a.txt"), 1700000000, 1700000000);
      utimesSync(path.join(dir, "s"), 1700000000.5, 1700000000.5);
      const text = (await archiverDossier(path.join(dir, "s"))).toString("latin1");
      expect([...text.matchAll(/\d+ mtime=([^\n]*)\n/gu)].map((m) => m[1])).toEqual([
        "1700000000.5",
        "1700000000",
      ]);
    } finally {
      clean();
    }
  });
});

describe("metric rows of the editor's writes", () => {
  it("the tags of a row", async () => {
    const [dir, clean] = dossierTemporaire("elpis-th-json-metric-");
    const restore = surchargerConfig({ DB_BACKEND: "sqlite", DB_PATH: path.join(dir, "toolhost.db") });
    invalidateConfigCache();
    try {
      await ouvrirBaseHote(() => journalMuet);
      await metriqueHote(journalMuet, "sandbox_write", 1, { ext: "py", size: 3, user: "hélène", ratio: 1.5 });
      const row = await baseHote()?.get<{ tags_json: string }>("SELECT tags_json FROM metric_events");
      expect(row?.tags_json).toBe('{"ext":"py","size":3,"user":"hélène","ratio":1.5}');
    } finally {
      await fermerBaseHote();
      restore();
      invalidateConfigCache();
      clean();
    }
  });
});

// SPDX-License-Identifier: MIT
/** apps/toolhost/test/files-characterization.test.ts — what the editor's file routes decide from the sandbox agent's stat, list, grep and write results: each route over every state a path can be in (file, folder, followed link, broken link, link outside /work, special file, binary, missing). Real agent, no container. */
import { execFileSync } from "node:child_process";
import { mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import path from "node:path";

import { oublierOccupations } from "@elpis/sandbox";
import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { AgentClient } from "@elpis/fichiers";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { BacTest, PYTHON } from "@elpis/fichiers/test";
import { arreterFilsCalcul } from "../src/files/calcul-execution";
import { plage } from "../src/reponse-agent";
import { configTest, dossierTemporaire, entetes, hoteTest } from "./aides";
import type { HoteTest } from "./aides";

let tmp = "";
let nettoyer: () => void = () => undefined;
let restaurer: () => void = () => undefined;
let bac: BacTest;
let agent: AgentClient;
let h: HoteTest;
let W = "";

type Rep = { statusCode: number; headers: Record<string, unknown>; body: string };

async function appel(methode: string, url: string, corps?: unknown): Promise<Rep> {
  return (await h.app.inject({
    method: methode as "GET",
    url,
    headers: { ...entetes(), ...(corps !== undefined ? { "content-type": "application/json" } : {}) },
    ...(corps !== undefined ? { payload: JSON.stringify(corps) } : {}),
  })) as unknown as Rep;
}

/** The states a path can be in, as the agent reports them. */
const STATES = ["file", "folder", "link", "broken", "outside", "fifo", "binary", "missing"] as const;
type State = (typeof STATES)[number];

function place(state: State, rel: string): void {
  const p = path.join(W, rel);
  mkdirSync(path.dirname(p), { recursive: true });
  if (state === "file") writeFileSync(p, "alpha beta\n");
  else if (state === "folder") mkdirSync(p);
  else if (state === "link") {
    writeFileSync(`${p}.target`, "target text\n");
    symlinkSync(path.basename(`${p}.target`), p);
  } else if (state === "broken") symlinkSync("nowhere", p);
  else if (state === "outside") symlinkSync("/etc/hostname", p);
  else if (state === "fifo") execFileSync("mkfifo", [p]);
  else if (state === "binary") writeFileSync(p, Buffer.from("89504e470d0a1a0a00ff", "hex"));
}

/** `status code-or-text`, bodies that vary (times, hashes) are reduced to the keys that decide. */
function outcome(r: Rep): string {
  let j: Record<string, unknown> = {};
  try {
    j = JSON.parse(r.body) as Record<string, unknown>;
  } catch (e) {
    if (!(e instanceof SyntaxError)) throw e;
    return `${r.statusCode} (not json)`;
  }
  const d = j["detail"];
  if (typeof d === "string") return `${r.statusCode} ${d}`;
  if (d !== null && typeof d === "object") {
    const o = d as Record<string, unknown>;
    return `${r.statusCode} ${String(o["code"])}${o["missing"] === true ? " missing" : ""}${o["unreadable"] === true ? " unreadable" : ""}`;
  }
  const keys = ["ok", "removed", "done", "path"].filter((k) => k in j).map((k) => `${k}=${String(j[k])}`);
  return `${r.statusCode} ${keys.join(" ")}`.trim();
}

const GROUPS: Record<string, Record<string, string[]>> = {};
/** Rows `label → outcome`, grouped by outcome; compared with `EXPECTED[name]`. */
async function table(
  name: string,
  rows: readonly (readonly [string, () => Promise<string>])[],
): Promise<void> {
  const groups: Record<string, string[]> = {};
  for (const [label, f] of rows) (groups[await f()] ??= []).push(label);
  GROUPS[name] = groups;
  if (!process.env["RECORD_OUT"]) expect(groups, name).toEqual(EXPECTED[name]);
}
afterEach(async () => {
  if (process.env["RECORD_OUT"])
    (await import("node:fs")).writeFileSync(process.env["RECORD_OUT"], JSON.stringify(GROUPS, null, 1));
});

describe.skipIf(!PYTHON)("file routes over every state of a path (real agent)", () => {
  beforeAll(async () => {
    [tmp, nettoyer] = dossierTemporaire("elpis-th-fichiers-car-");
    bac = new BacTest(tmp, "hugo");
    W = bac.sandboxPath;
    await bac.startAgent(false);
    agent = new AgentClient(bac);
  }, 60_000);

  afterAll(async () => {
    await arreterFilsCalcul();
    await bac?.arreter();
    nettoyer();
  });

  beforeEach(async () => {
    vi.stubEnv("APP_SANDBOX_DIR", path.join(tmp, "sb"));
    vi.stubEnv("APP_FILE_HISTORY_DIR", path.join(tmp, "fh"));
    writeFileSync(path.join(tmp, "config.json"), JSON.stringify({ app: { sandbox_quota_mb: 5120 } }));
    invalidateConfigCache();
    restaurer = surchargerConfig({
      SANDBOX_DIR: path.join(tmp, "sb"),
      CONFIG_JSON_PATH: path.join(tmp, "config.json"),
    });
    oublierOccupations();
    execFileSync("sh", ["-c", `rm -rf "${W}"/* "${W}"/.[!.]* 2>/dev/null; true`]);
    h = await hoteTest(configTest(), { bacFichiers: { racine: async () => W, agent: async () => agent } });
  });

  afterEach(async () => {
    await h.fermer();
    restaurer();
    vi.unstubAllEnvs();
  });

  /** One route over the states, a fresh state for each row. */
  const overStates = (
    run: (rel: string, state: State) => Promise<Rep | string>,
    setup: () => void = () => undefined,
  ): (readonly [string, () => Promise<string>])[] =>
    STATES.map((s) => [
      s,
      async () => {
        execFileSync("sh", ["-c", `rm -rf "${W}"/* "${W}"/.[!.]* 2>/dev/null; true`]);
        setup();
        place(s, "p");
        const r = await run("p", s);
        return typeof r === "string" ? r : outcome(r);
      },
    ]);
  const withSource = (): void => writeFileSync(path.join(W, "src.txt"), "source\n");

  it("save: no precondition, then each precondition, over the state of the target", async () => {
    await table(
      "save plain",
      overStates((rel) => appel("POST", "/api/sandbox/save", { path: rel, content: "new" })),
    );
    await table(
      "save wrong sha",
      overStates((rel) =>
        appel("POST", "/api/sandbox/save", { path: rel, content: "new", expected_sha256: "0".repeat(64) }),
      ),
    );
    await table(
      "save wrong mtime",
      overStates((rel) =>
        appel("POST", "/api/sandbox/save", { path: rel, content: "new", expected_mtime: 1 }),
      ),
    );
    await table(
      "save if_absent",
      overStates((rel) => appel("POST", "/api/sandbox/save", { path: rel, content: "new", if_absent: true })),
    );
  });

  it("save: the right sha, the right mtime and a file that moves under the save", async () => {
    await table("save right preconditions", [
      [
        "sha of the file",
        async () => {
          place("file", "p");
          const first = JSON.parse(
            (await appel("POST", "/api/sandbox/save", { path: "p", content: "v1" })).body,
          );
          return outcome(
            await appel("POST", "/api/sandbox/save", {
              path: "p",
              content: "v2",
              expected_sha256: first.sha256 as string,
            }),
          );
        },
      ],
      [
        "mtime of the file",
        async () => {
          const first = JSON.parse(
            (await appel("POST", "/api/sandbox/save", { path: "q", content: "v1" })).body,
          );
          return outcome(
            await appel("POST", "/api/sandbox/save", {
              path: "q",
              content: "v2",
              expected_mtime: first.mtime as number,
            }),
          );
        },
      ],
      [
        "sha of a file that changed since",
        async () => {
          const first = JSON.parse(
            (await appel("POST", "/api/sandbox/save", { path: "r", content: "v1" })).body,
          );
          writeFileSync(path.join(W, "r"), "changed on disk");
          return outcome(
            await appel("POST", "/api/sandbox/save", {
              path: "r",
              content: "v2",
              expected_sha256: first.sha256 as string,
            }),
          );
        },
      ],
      [
        "mtime of a file that changed since",
        async () => {
          const first = JSON.parse(
            (await appel("POST", "/api/sandbox/save", { path: "s", content: "v1" })).body,
          );
          await new Promise((r) => setTimeout(r, 20));
          writeFileSync(path.join(W, "s"), "changed on disk");
          return outcome(
            await appel("POST", "/api/sandbox/save", {
              path: "s",
              content: "v2",
              expected_mtime: first.mtime as number,
            }),
          );
        },
      ],
    ]);
  });

  it("delete, rename and copy over the state of the source and of the destination", async () => {
    await table(
      "delete",
      overStates((rel) => appel("DELETE", `/api/sandbox/delete?path=${rel}`)),
    );
    await table(
      "rename source",
      overStates((rel) => appel("POST", "/api/sandbox/rename", { old_path: rel, new_path: "q" })),
    );
    await table(
      "rename destination",
      overStates(
        (rel) => appel("POST", "/api/sandbox/rename", { old_path: "src.txt", new_path: rel }),
        withSource,
      ),
    );
    await table(
      "copy source",
      overStates((rel) => appel("POST", "/api/sandbox/copy", { src: rel, dst: "q" })),
    );
    await table(
      "copy destination",
      overStates((rel) => appel("POST", "/api/sandbox/copy", { src: "src.txt", dst: rel }), withSource),
    );
  });

  it("download, upload cancel, chunk upload and precheck over the state of the path", async () => {
    await table(
      "download",
      overStates((rel) => appel("GET", `/api/sandbox/download?path=${rel}`)),
    );
    await table(
      "serve",
      overStates((rel) => appel("GET", `/api/sandbox/serve/${rel}`)),
    );
    await table(
      "upload-chunk first",
      overStates((rel) => appel("POST", `/api/sandbox/upload-chunk?path=${rel}&index=0&total=1&size=0`)),
    );
    await table(
      "upload-chunk cancel",
      overStates((rel) => appel("DELETE", `/api/sandbox/upload-chunk?path=${rel}`)),
    );
    await table(
      "precheck",
      overStates(async (rel) => {
        const j = JSON.parse(
          (await appel("POST", "/api/sandbox/upload-precheck", { files: [{ path: rel, size: 10 }] })).body,
        ) as Record<string, unknown>;
        return `fits=${String(j["fits"])} needed=${String(j["needed_bytes"])} overwrite=${String(j["overwrite_bytes"])} escaped=${String(j["escaped"])}`;
      }),
    );
  });

  it("check-mtimes, tree, name search and content search over the states", async () => {
    await table(
      "check-mtimes",
      overStates(async (rel) => {
        const j = JSON.parse(
          (await appel("POST", "/api/sandbox/check-mtimes", { files: [{ path: rel, mtime: 1 }] })).body,
        ) as { stale: Record<string, unknown>[] };
        return JSON.stringify(j.stale.map((e) => Object.keys(e).sort()));
      }),
    );
    execFileSync("sh", ["-c", `rm -rf "${W}"/* "${W}"/.[!.]* 2>/dev/null; true`]);
    for (const s of STATES) place(s, `d/${s}`);
    const tree = JSON.parse((await appel("GET", "/api/sandbox/tree")).body) as {
      items: { children: { name: string; type: string; size?: number }[] }[];
    };
    GROUPS["tree"] = {
      names: [
        JSON.stringify(
          tree.items[0]?.children.map((c) => [
            c.name,
            c.type,
            c.size === 0 ? 0 : c.size === undefined ? "-" : "n",
          ]),
        ),
      ],
    };
    if (!process.env["RECORD_OUT"]) expect(GROUPS["tree"], "tree").toEqual(EXPECTED["tree"]);
    const nom = JSON.parse((await appel("GET", "/api/sandbox/search?q=a&mode=name")).body) as {
      items: { path: string }[];
    };
    GROUPS["search name"] = { paths: [JSON.stringify(nom.items.map((i) => i.path).sort())] };
    if (!process.env["RECORD_OUT"])
      expect(GROUPS["search name"], "search name").toEqual(EXPECTED["search name"]);
    const contenu = JSON.parse((await appel("GET", "/api/sandbox/search?q=alpha&mode=content")).body) as {
      items: { path: string; line: number; col: number; preview: string }[];
    };
    GROUPS["search content"] = { hits: [JSON.stringify(contenu.items)] };
    if (!process.env["RECORD_OUT"])
      expect(GROUPS["search content"], "search content").toEqual(EXPECTED["search content"]);
  });

  it("grep and replace see the same states; replace never touches a link, a special file or a folder", async () => {
    for (const s of STATES) place(s, `d/${s}`);
    writeFileSync(path.join(W, "d", "file"), "alpha beta\nalpha again\n");
    const grep = JSON.parse((await appel("POST", "/api/sandbox/grep", { query: "alpha" })).body) as {
      matches: {
        path: string;
        line: number;
        col: number;
        snippet: string;
        match_start: number;
        match_end: number;
      }[];
      total_files_scanned: number;
      truncated: boolean;
    };
    GROUPS["grep"] = {
      all: [
        JSON.stringify([
          grep.matches.map((m) => [m.path, m.line, m.col, m.snippet, m.match_start, m.match_end]),
          grep.total_files_scanned,
          grep.truncated,
        ]),
      ],
    };
    if (!process.env["RECORD_OUT"]) expect(GROUPS["grep"], "grep").toEqual(EXPECTED["grep"]);
    const paths = STATES.map((s) => `d/${s}`);
    const dry = JSON.parse(
      (await appel("POST", "/api/sandbox/replace", { query: "alpha", replacement: "OMEGA", dry_run: true }))
        .body,
    ) as {
      files: { path: string; count: number }[];
      skipped: { path: string; reason: string }[];
      total: number;
    };
    const applied = JSON.parse(
      (await appel("POST", "/api/sandbox/replace", { query: "alpha", replacement: "OMEGA", paths })).body,
    ) as {
      files: { path: string; count: number }[];
      skipped: { path: string; reason: string }[];
      total: number;
    };
    GROUPS["replace"] = {
      dry: [
        JSON.stringify([
          dry.files.map((f) => [f.path, f.count]),
          dry.skipped.map((s) => [s.path, s.reason]).sort(),
          dry.total,
        ]),
      ],
      applied: [
        JSON.stringify([
          applied.files.map((f) => [f.path, f.count]),
          applied.skipped.map((s) => [s.path, s.reason]).sort(),
          applied.total,
        ]),
      ],
    };
    if (!process.env["RECORD_OUT"]) expect(GROUPS["replace"], "replace").toEqual(EXPECTED["replace"]);
  });

  it("upload over the states: overwrite, folder of the same name, quota", async () => {
    await table(
      "upload",
      overStates(async (rel) => {
        const borne = "----b";
        const corps = Buffer.from(
          `--${borne}\r\nContent-Disposition: form-data; name="files"; filename="a"\r\nContent-Type: application/octet-stream\r\n\r\nNEW\r\n` +
            `--${borne}\r\nContent-Disposition: form-data; name="paths"\r\n\r\n${rel}\r\n--${borne}--\r\n`,
        );
        const r = (await h.app.inject({
          method: "POST",
          url: "/api/sandbox/upload",
          headers: { ...entetes(), "content-type": `multipart/form-data; boundary=${borne}` },
          payload: corps,
        })) as unknown as Rep;
        const j = JSON.parse(r.body) as { saved: number; skipped: { reason: string }[] };
        return `${r.statusCode} saved=${j.saved} ${j.skipped.map((s) => s.reason).join(",")}`;
      }),
    );
  });

  it("the account quota the config gives when the account has no override", async () => {
    const forms: [string, unknown][] = [
      ["absent", undefined],
      ["null", null],
      ["integer", 10],
      ["zero", 0],
      ["negative", -3],
      ["float", 10.9],
      ["whole float", 12.0],
      ["numeric text", "20"],
      ["padded text", " 30 "],
      ["blank text", ""],
      ["word", "ten"],
      ["true", true],
      ["array", [1]],
      ["huge", 1e30],
    ];
    const groups: Record<string, string[]> = {};
    for (const [label, v] of forms) {
      writeFileSync(
        path.join(tmp, "config.json"),
        JSON.stringify({ app: v === undefined ? {} : { sandbox_quota_mb: v } }),
      );
      invalidateConfigCache();
      const r = await appel("GET", "/api/sandbox/quota");
      const j = r.statusCode === 200 ? (JSON.parse(r.body) as { quota_mb: unknown }) : null;
      (groups[`${r.statusCode} ${j === null ? "" : JSON.stringify(j.quota_mb)}`] ??= []).push(label);
    }
    GROUPS["quota key"] = groups;
    if (!process.env["RECORD_OUT"]) expect(groups, "quota key").toEqual(EXPECTED["quota key"]);
  });

  it("a served file carries its version: ETag, dates, size, ranges and the 304", async () => {
    place("file", "p");
    const d = await appel("GET", "/api/sandbox/download?path=p");
    expect([d.headers["x-size"], String(d.headers["x-sha256"]).length, d.body]).toEqual([
      "11",
      64,
      "alpha beta\n",
    ]);
    expect(String(d.headers["x-mtime"])).toMatch(/^\d+\.\d+$/u);
    expect(String(d.headers["content-disposition"])).toBe('attachment; filename="p"');
    const s = await appel("GET", "/api/sandbox/serve/p");
    const etag = String(s.headers["etag"]);
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/u);
    expect(String(s.headers["last-modified"])).toMatch(/ GMT$/u);
    const h2 = h.app.inject.bind(h.app);
    const avec = async (extra: Record<string, string>): Promise<Rep> =>
      (await h2({
        method: "GET",
        url: "/api/sandbox/serve/p",
        headers: { ...entetes(), ...extra },
      })) as unknown as Rep;
    expect((await avec({ "if-none-match": etag })).statusCode).toBe(304);
    const part = await avec({ range: "bytes=2-4" });
    expect([part.statusCode, part.body, part.headers["content-range"]]).toEqual([206, "pha", "bytes 2-4/11"]);
    expect((await avec({ range: "bytes=50-" })).statusCode).toBe(416);
    expect((await avec({ range: "bytes=2-4", "if-range": '"other"' })).statusCode).toBe(200);
  });

  it("the Range header forms", () => {
    const forms = [
      "bytes=0-9",
      "bytes=-5",
      "bytes=3-",
      "bytes=2-1",
      "  bytes=1-2  ",
      "\tbytes=1-2\t",
      "bytes=\u0661-\u0662",
      "bytes=1-2,4-5",
      "bytes=-",
      "bytes=99-",
      "Bytes=1-2",
      "",
    ];
    const groups: Record<string, string[]> = {};
    for (const f of forms) {
      const p = plage(f, 10);
      (groups[p === null ? "whole file" : p === "invalide" ? "416" : `${p[0]}..${p[1]}`] ??= []).push(
        JSON.stringify(f),
      );
    }
    GROUPS["range"] = groups;
    if (!process.env["RECORD_OUT"]) expect(groups, "range").toEqual(EXPECTED["range"]);
  });
});

const EXPECTED: Record<string, Record<string, string[]>> = {
  "save plain": {
    "200 ok=true": ["file", "link", "broken", "missing"],
    "409 is_dir": ["folder"],
    "403 Lien symbolique hors sandbox : écriture refusée": ["outside"],
    "409 not_file": ["fifo"],
    "409 Fichier binaire : sauvegarde refusée": ["binary"],
  },
  "save wrong sha": {
    "412 conflict": ["file", "link"],
    "409 is_dir": ["folder"],
    "409 not_file": ["broken", "outside", "fifo"],
    "409 Fichier binaire : sauvegarde refusée": ["binary"],
    "412 conflict missing": ["missing"],
  },
  "save wrong mtime": {
    "412 conflict": ["file", "link"],
    "409 is_dir": ["folder"],
    "409 not_file": ["broken", "outside", "fifo"],
    "409 Fichier binaire : sauvegarde refusée": ["binary"],
    "412 conflict missing": ["missing"],
  },
  "save if_absent": {
    "409 exists": ["file", "link", "broken", "outside", "fifo"],
    "409 is_dir": ["folder"],
    "409 Fichier binaire : sauvegarde refusée": ["binary"],
    "200 ok=true": ["missing"],
  },
  "save right preconditions": {
    "200 ok=true": ["sha of the file", "mtime of the file"],
    "412 conflict": ["sha of a file that changed since", "mtime of a file that changed since"],
  },
  delete: {
    "200 ok=true": ["file", "folder", "link", "broken", "outside", "fifo", "binary"],
    "404 Not found": ["missing"],
  },
  "rename source": {
    "200 ok=true": ["file", "folder", "link", "broken", "outside", "fifo", "binary"],
    "404 Source not found": ["missing"],
  },
  "rename destination": {
    "409 Un élément porte déjà ce nom à cet endroit": [
      "file",
      "folder",
      "link",
      "broken",
      "outside",
      "fifo",
      "binary",
    ],
    "200 ok=true": ["missing"],
  },
  "copy source": {
    "200 ok=true path=q": ["file", "folder", "link", "broken", "outside", "fifo", "binary"],
    "404 Source introuvable": ["missing"],
  },
  "copy destination": {
    "409 Un élément porte déjà ce nom à cet endroit": [
      "file",
      "folder",
      "link",
      "broken",
      "outside",
      "fifo",
      "binary",
    ],
    "200 ok=true path=p": ["missing"],
  },
  download: {
    "200 (not json)": ["file", "folder", "link", "binary"],
    "404 Not found": ["broken", "fifo", "missing"],
    "403 Access denied": ["outside"],
  },
  serve: {
    "200 (not json)": ["file", "link", "binary"],
    "404 Not found": ["folder", "broken", "outside", "fifo", "missing"],
  },
  "upload-chunk first": {
    "200 ok=true done=true path=p": ["file", "link", "broken", "outside", "fifo", "binary", "missing"],
    "409 Un dossier porte déjà ce nom": ["folder"],
  },
  "upload-chunk cancel": {
    "200 ok=true removed=false": ["file", "folder", "link", "broken", "outside", "fifo", "binary", "missing"],
  },
  precheck: {
    "fits=true needed=0 overwrite=10 escaped=0": ["file", "link", "binary"],
    "fits=true needed=10 overwrite=0 escaped=0": ["folder", "broken", "outside", "fifo", "missing"],
  },
  "check-mtimes": {
    '[["new_mtime","path","sha256","size"]]': ["file", "link", "binary"],
    '[["not_file","path"]]': ["folder", "broken", "outside", "fifo"],
    '[["missing","path"]]': ["missing"],
  },
  tree: {
    names: [
      '[["folder","folder","-"],["binary","file","n"],["fifo","file",0],["file","file","n"],["link.target","file","n"]]',
    ],
  },
  "search name": {
    paths: ['["d/binary","d/link.target"]'],
  },
  "search content": {
    hits: ['[{"path":"d/file","name":"file","line":1,"col":1,"preview":"alpha beta"}]'],
  },
  grep: {
    all: ['[[["d/file",1,1,"alpha beta",0,5],["d/file",2,1,"alpha again",0,5]],3,false]'],
  },
  replace: {
    dry: [
      '[[["d/file",2]],[["d/broken","lien symbolique"],["d/fifo","fichier spécial"],["d/link","lien symbolique"],["d/outside","lien symbolique"]],2]',
    ],
    applied: [
      '[[["d/file",2]],[["d/broken","lien symbolique"],["d/fifo","fichier spécial"],["d/folder","fichier spécial"],["d/link","lien symbolique"],["d/outside","lien symbolique"]],2]',
    ],
  },
  upload: {
    "200 saved=1 ": ["file", "link", "broken", "binary", "missing"],
    "200 saved=0 is_directory": ["folder"],
    "200 saved=0 exec_failed: Lien symbolique hors sandbox : écriture refusée": ["outside"],
    "200 saved=0 exec_failed: Ce chemin n'est pas un fichier ordinaire": ["fifo"],
  },
  "quota key": {
    "200 5120": ["absent"],
    "500 ": ["null", "blank text", "word", "array"],
    "200 10": ["integer", "float"],
    "200 0": ["zero"],
    "200 -3": ["negative"],
    "200 12": ["whole float"],
    "200 20": ["numeric text"],
    "200 30": ["padded text"],
    "200 1": ["true"],
    "200 1e+30": ["huge"],
  },
  range: {
    "416": ['"bytes=2-1"', '"bytes=99-"'],
    "0..10": ['"bytes=0-9"'],
    "5..10": ['"bytes=-5"'],
    "3..10": ['"bytes=3-"'],
    "1..3": ['"  bytes=1-2  "', '"\\tbytes=1-2\\t"', '"bytes=١-٢"'],
    "whole file": ['"bytes=1-2,4-5"', '"bytes=-"', '"Bytes=1-2"', '""'],
  },
};

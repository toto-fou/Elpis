// SPDX-License-Identifier: MIT
/** packages/fichiers/test/characterization-frames.test.ts — pins how every frame the sandbox agent sends back is read today, through the package's public functions, against a scripted fake agent (HTTP on the agent socket). */
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  AgentClient,
  AgentError,
  bilanArchive as bilanTypee,
  entreeValide as entreeTypee,
  parseFrame,
  objetJson,
  surchargerVersionAttendue,
} from "../src/agent";
import { archiveDoneSchema, archiveItemSchema } from "../src/agent-frames-schema";
import { sandboxAppendChunk, sandboxClear, sandboxStatMtime } from "../src/ecritures";
import { findRepos } from "../src/git";
import { BacTest, dossierTemporaire } from "./aides";

interface Reply {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body: string | Buffer;
}
type Replier = Reply | ((route: string, query: string, body: Buffer) => Reply);
interface Cas {
  readonly label: string;
  readonly reply?: Replier;
  readonly run: (c: AgentClient) => Promise<unknown>;
}

const json = (body: string, status = 200): Reply => ({
  status,
  headers: { "content-type": "application/json" },
  body,
});
const ndjson = (...lignes: string[]): Reply => ({
  headers: { "content-type": "application/x-ndjson" },
  body: lignes.map((l) => `${l}\n`).join(""),
});

/** Deterministic text of any value: bigint as `12n`, own keys in order, a foreign prototype marked. */
function show(v: unknown): string {
  if (typeof v === "bigint") return `${v}n`;
  if (typeof v === "string") return JSON.stringify(v);
  if (Buffer.isBuffer(v)) return `buf(${JSON.stringify(v.toString("utf8"))})`;
  if (v instanceof Map) return `map(${[...v].map(([k, x]) => `${show(k)}=>${show(x)}`).join(",")})`;
  if (Array.isArray(v)) return `[${v.map(show).join(",")}]`;
  if (v !== null && typeof v === "object") {
    const o = v as Record<string, unknown>;
    const marque = Object.getPrototypeOf(v) === Object.prototype ? "" : "@proto";
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${k}:${show(o[k])}`)
      .join(",")}}${marque}`;
  }
  return Object.is(v, -0) ? "-0" : String(v);
}

async function outcome(f: () => Promise<unknown>): Promise<string> {
  try {
    return `ok ${show(await f())}`;
  } catch (e) {
    if (e instanceof AgentError) return `AgentError ${e.code} | ${e.message} | ${e.status} | ${show(e.data)}`;
    if ((e as Error).constructor.name === "ErreurPython")
      return `ErreurPython ${(e as Error).name} | ${(e as Error).message}`;
    const x = e as Error;
    return `${x.constructor.name} ${x.message}`;
  }
}

/** Raw JSON text of an object where `champ` takes `brut` (`undefined`: the key is removed). */
function avec(base: readonly (readonly [string, string])[], champ: string, brut: string | undefined): string {
  const paires = base.filter(([k]) => k !== champ).map(([k, v]) => [k, v] as const);
  if (brut !== undefined) {
    const i = base.findIndex(([k]) => k === champ);
    paires.splice(i < 0 ? paires.length : i, 0, [champ, brut]);
  }
  return `{${paires.map(([k, v]) => `${JSON.stringify(k)}:${v}`).join(",")}}`;
}

const FORMES: readonly (readonly [string, string | undefined])[] = [
  ["absent", undefined],
  ["null", "null"],
  ["str", '"abc"'],
  ["numstr", '"7"'],
  ["emptystr", '""'],
  ["int", "7"],
  ["neg", "-3"],
  ["zero", "0"],
  ["one", "1"],
  ["float", "1.5"],
  ["intfloat", "7.0"],
  ["true", "true"],
  ["false", "false"],
  ["big", "9007199254740993"],
  ["negbig", "-9007199254740993"],
  ["arr", "[]"],
  ["arr1", "[7]"],
  ["obj", "{}"],
  ["obj1", '{"a":1}'],
];

/** One case per form of `champ` in the frame `base`; `reponse` turns the frame text into the reply. */
function formes(
  groupe: string,
  base: readonly (readonly [string, string])[],
  champ: string,
  reponse: (texte: string) => Replier,
  run: Cas["run"],
): Cas[] {
  return FORMES.map(([nom, brut]) => ({
    label: `${groupe}/${champ}/${nom}`,
    reply: reponse(avec(base, champ, brut)),
    run,
  }));
}

/** The frame with an extra own key (`__proto__`, `constructor`) as the agent's JSON could carry it. */
const piegees = (groupe: string, base: string, reponse: (t: string) => Replier, run: Cas["run"]): Cas[] => [
  {
    label: `${groupe}/own-__proto__`,
    reply: reponse(base.replace("{", '{"__proto__":{"done":true,"x":1},')),
    run,
  },
  { label: `${groupe}/own-constructor`, reply: reponse(base.replace("{", '{"constructor":5,')), run },
];

let racine = "";
let nettoyer: () => void = () => undefined;
let bac: BacTest;
let serveur: Server;
let reponse: Replier = json("{}");
let dernier = { route: "", query: "", corps: "" };

beforeAll(async () => {
  [racine, nettoyer] = dossierTemporaire("elpis-frames-");
  bac = new BacTest(racine);
  surchargerVersionAttendue("v-test");
  serveur = createServer((req: IncomingMessage, res) => {
    const morceaux: Buffer[] = [];
    req.on("data", (b: Buffer) => morceaux.push(b));
    req.on("end", () => {
      const [route = "", query = ""] = (req.url ?? "").split("?");
      const corps = Buffer.concat(morceaux);
      dernier = { route, query, corps: corps.toString("utf8") };
      const r: Reply =
        route === "/v1/hello"
          ? json('{"agent":"elpis","version":"v-test"}')
          : typeof reponse === "function"
            ? reponse(route, query, corps)
            : reponse;
      res.writeHead(r.status ?? 200, r.headers ?? { "content-type": "application/json" });
      res.end(r.body);
    });
  });
  await new Promise<void>((fin) => serveur.listen(bac.socket, fin));
});

afterAll(async () => {
  surchargerVersionAttendue(null);
  await new Promise((fin) => serveur.close(fin));
  nettoyer();
});

async function jouer(cas: readonly Cas[]): Promise<Record<string, string>> {
  const c = new AgentClient(bac);
  const sortie: Record<string, string> = {};
  for (const x of cas) {
    reponse = x.reply ?? json("{}");
    sortie[x.label] = await outcome(() => x.run(c));
  }
  return sortie;
}

/** Checks the group against the table pinned at the bottom (or prints it when DUMP_FRAMES is set). */
async function verifier(groupe: string, cas: readonly Cas[]): Promise<void> {
  const reel = await jouer(cas);
  if (process.env["DUMP_FRAMES"]) {
    process.stdout.write(`@@GROUP ${groupe}\n${JSON.stringify(reel)}\n`);
    return;
  }
  expect(reel).toEqual(ATTENDU[groupe]);
}

const ENTREE: readonly (readonly [string, string])[] = [
  ["path", '"a"'],
  ["kind", '"file"'],
  ["size", "3"],
  ["mtime_ns", "1764000000123456789"],
  ["mode", "420"],
  ["ino", "9007199254740993"],
  ["dev", "65"],
  ["link", "false"],
];
const entreeTexte = avec(ENTREE, "", undefined);

describe("frames of the sandbox agent, read as of today", () => {
  it("stat: the entries list and every entry field pass through unchecked", async () => {
    const cas: Cas[] = [
      ...formes(
        "stat",
        [["entries", `[${entreeTexte}]`]],
        "entries",
        (t) => json(t),
        (c) => c.stat(["a"]),
      ),
      ...(["path", "kind", "size", "mtime_ns", "mode", "ino", "dev", "link"] as const).flatMap((champ) =>
        formes(
          "stat-entry",
          ENTREE,
          champ,
          (t) => json(`{"entries":[${t}]}`),
          (c) => c.stat(["a"]),
        ),
      ),
      {
        label: "stat/elements-not-objects",
        reply: json('{"entries":[1,null,"x",[],{}]}'),
        run: (c) => c.stat(["a"]),
      },
      {
        label: "stat/missing-and-error-entries",
        reply: json(
          '{"entries":[{"path":"a","kind":"missing"},{"path":"b","kind":"error","error":"denied","message":"m"},{"path":"c","link":true,"kind":"link","target":"t","outside":true}]}',
        ),
        run: (c) => c.stat(["a", "b", "c"]),
      },
      ...piegees(
        "stat",
        `{"entries":[${entreeTexte}]}`,
        (t) => json(t),
        (c) => c.stat(["a"]),
      ),
      ...["[1]", '"x"', "1", "null", "", "{", "[]"].map((corps) => ({
        label: `stat/not-an-object/${corps}`,
        reply: json(corps),
        run: (c: AgentClient) => c.stat(["a"]),
      })),
    ];
    await verifier("stat", cas);
  });

  it("stat then write: the big mtime_ns travels back to the agent digit for digit", async () => {
    const cas: Cas[] = [
      {
        label: "write-precondition/exact",
        reply: (route) =>
          route === "/v1/stat"
            ? json(`{"entries":[${entreeTexte}]}`)
            : json('{"size":1,"sha256":"ab","mtime_ns":1764000000999999999,"created":false,"written":1}'),
        run: async (c) => {
          const [e] = await c.stat(["a"]);
          const mtime = e !== undefined && "mtime_ns" in e ? e.mtime_ns : 0n;
          const r = await c.write("a", Buffer.from("x"), { ifMtimeNs: mtime });
          return [mtime, dernier.query, r];
        },
      },
    ];
    await verifier("write-precondition", cas);
  });

  it("read: the stat header is read as JSON text, else an empty object", async () => {
    const entetes = (v: string | undefined): Reply => ({
      headers: {
        "content-type": "application/octet-stream",
        ...(v === undefined ? {} : { "x-elpis-stat": v }),
      },
      body: "hello",
    });
    const valeurs: [string, string | undefined][] = [
      ["normal", '{"size":5,"mtime_ns":1764000000123456789,"ino":9007199254740993,"dev":65,"mode":420}'],
      ["absent", undefined],
      ["empty", ""],
      ["array", "[1]"],
      ["scalar", "7"],
      ["null", "null"],
      ["invalid", "{nope"],
      ["float-ints", '{"size":5.0,"mtime_ns":1e3}'],
      ["nan", '{"size":NaN}'],
      ["own-__proto__", '{"__proto__":{"a":1},"size":5}'],
      ["forms", '{"size":"5","mtime_ns":null,"ino":true,"mode":[1],"dev":{"a":1}}'],
    ];
    const cas: Cas[] = valeurs.map(([nom, v]) => ({
      label: `read-header/${nom}`,
      reply: entetes(v),
      run: (c) => c.read("a"),
    }));
    cas.push({
      label: "read-header/refusal-changed",
      reply: json(
        '{"error":"changed","message":"x","stat":{"size":5,"mtime_ns":1764000000123456789,"ino":9007199254740993,"dev":65,"mode":420}}',
        412,
      ),
      run: (c) => c.read("a", { expectMtimeNs: 1n }),
    });
    await verifier("read", cas);
  });

  const LISTE_FIN: readonly (readonly [string, string])[] = [
    ["done", "true"],
    ["truncated", "false"],
    ["errors", "0"],
    ["undecodable", "0"],
    ["count", "1"],
  ];
  const listeEntree = avec(
    [
      ["path", '"a"'],
      ["kind", '"file"'],
      ["size", "1"],
      ["mtime_ns", "1764000000123456789"],
      ["mode", "420"],
    ],
    "",
    undefined,
  );

  it("list: the end frame (done, truncated, errors) and the entry path", async () => {
    const lister = (c: AgentClient): Promise<unknown> => c.list("", { maxEntries: 3 });
    const cas: Cas[] = [
      ...(["done", "truncated", "errors", "count"] as const).flatMap((champ) =>
        formes("list-end", LISTE_FIN, champ, (t) => ndjson(listeEntree, t), lister),
      ),
      ...formes(
        "list-entry",
        [
          ["path", '"a"'],
          ["kind", '"file"'],
          ["size", "1"],
        ],
        "path",
        (t) => ndjson(t, avec(LISTE_FIN, "", undefined)),
        lister,
      ),
      ...(["kind", "size", "mtime_ns", "mode"] as const).flatMap((champ) =>
        formes(
          "list-entry",
          [
            ["path", '"a"'],
            ["kind", '"file"'],
            ["size", "1"],
            ["mtime_ns", "1764000000123456789"],
            ["mode", "420"],
          ],
          champ,
          (t) => ndjson(t, avec(LISTE_FIN, "", undefined)),
          lister,
        ),
      ),
      ...["a/b", "/a", "../a", "a/../b", "a//b", "a/./b", "", "a\\u0000b", "é"].map((p) => ({
        label: `list-path/${p}`,
        reply: ndjson(`{"path":${JSON.stringify(p)},"kind":"file"}`, avec(LISTE_FIN, "", undefined)),
        run: lister,
      })),
      {
        label: "list/under-a-folder",
        reply: ndjson(
          '{"path":"d/a","kind":"file"}',
          '{"path":"x/a","kind":"file"}',
          avec(LISTE_FIN, "", undefined),
        ),
        run: (c) => c.list("d", {}),
      },
      {
        label: "list/ticks-and-done-false-forms",
        reply: ndjson(
          '{"tick":true}',
          listeEntree,
          '{"done":0}',
          '{"done":""}',
          '{"done":[]}',
          '{"done":"false"}',
          "{}",
        ),
        run: lister,
      },
      {
        label: "list/error-line",
        reply: ndjson('{"error":"denied","message":"m"}'),
        run: lister,
      },
      {
        label: "list/no-end",
        reply: ndjson(listeEntree),
        run: lister,
      },
      {
        label: "list/too-many-entries",
        reply: ndjson(listeEntree, listeEntree, listeEntree, listeEntree),
        run: lister,
      },
      {
        label: "list/line-not-an-object",
        reply: ndjson("[1]"),
        run: lister,
      },
      {
        label: "list/line-not-json",
        reply: ndjson("{nope"),
        run: lister,
      },
      {
        label: "list/own-__proto__-entry",
        reply: ndjson('{"path":"a","__proto__":{"done":true}}', avec(LISTE_FIN, "", undefined)),
        run: lister,
      },
      {
        label: "list/own-constructor-entry",
        reply: ndjson('{"path":"a","constructor":5}', avec(LISTE_FIN, "", undefined)),
        run: lister,
      },
      {
        label: "list/end-with-own-__proto__",
        reply: ndjson(listeEntree, '{"__proto__":{"errors":9},"done":true,"truncated":false}'),
        run: lister,
      },
    ];
    await verifier("list", cas);
  });

  const GREP_FIN: readonly (readonly [string, string])[] = [
    ["done", "true"],
    ["hits_truncated", "false"],
    ["skipped_large", "0"],
    ["skipped_binary", "0"],
  ];
  const ligneGrep = '{"file":"a","line":1,"col":1,"text":"x"}';

  it("grep: the file name of a hit and the end frame handed back raw", async () => {
    const chercher = (c: AgentClient): Promise<unknown> => c.grep(["a"], "x", { maxHits: 2 });
    const cas: Cas[] = [
      ...(["done", "hits_truncated", "skipped_large", "timed_out"] as const).flatMap((champ) =>
        formes("grep-end", GREP_FIN, champ, (t) => ndjson('{"started":true}', ligneGrep, t), chercher),
      ),
      ...formes(
        "grep-hit",
        [
          ["file", '"a"'],
          ["line", "1"],
          ["col", "1"],
          ["text", '"x"'],
        ],
        "file",
        (t) => ndjson('{"started":true}', t, avec(GREP_FIN, "", undefined)),
        chercher,
      ),
      ...(["line", "col", "text", "match_start"] as const).flatMap((champ) =>
        formes(
          "grep-hit",
          [
            ["file", '"a"'],
            ["line", "1"],
            ["col", "1"],
            ["text", '"x"'],
          ],
          champ,
          (t) => ndjson('{"started":true}', t, avec(GREP_FIN, "", undefined)),
          chercher,
        ),
      ),
      {
        label: "grep/line-without-file-is-ignored",
        reply: ndjson('{"started":true}', '{"line":1}', '{"tick":true}', avec(GREP_FIN, "", undefined)),
        run: chercher,
      },
      {
        label: "grep/too-many-hits",
        reply: ndjson(ligneGrep, ligneGrep, ligneGrep),
        run: chercher,
      },
      { label: "grep/no-end", reply: ndjson(ligneGrep), run: chercher },
      {
        label: "grep/own-__proto__-hit",
        reply: ndjson('{"file":"a","__proto__":{"done":true}}', avec(GREP_FIN, "", undefined)),
        run: chercher,
      },
    ];
    await verifier("grep", cas);
  });

  it("readmany: started, path, b64 and done", async () => {
    const lire = (c: AgentClient): Promise<unknown> => c.readMany(["a", "b"], { maxFile: 4 });
    const FIN = '{"done":true}';
    const cas: Cas[] = [
      ...formes(
        "readmany-done",
        [["done", "true"]],
        "done",
        (t) => ndjson('{"started":true}', '{"path":"a","b64":"eA=="}', t),
        lire,
      ),
      ...formes(
        "readmany-started",
        [["started", "true"]],
        "started",
        (t) => ndjson(t, '{"path":"a","b64":"eA=="}', FIN),
        lire,
      ),
      ...formes(
        "readmany-path",
        [
          ["path", '"a"'],
          ["b64", '"eA=="'],
        ],
        "path",
        (t) => ndjson('{"started":true}', t, FIN),
        lire,
      ),
      ...formes(
        "readmany-b64",
        [
          ["path", '"a"'],
          ["b64", '"eA=="'],
        ],
        "b64",
        (t) => ndjson('{"started":true}', t, FIN),
        lire,
      ),
      ...["eA", "eA=", "e", "e===", "eA==eA==", "eA==\\n", "====", "eA==x", "%%%%", "eHh4eHg="].map((b) => ({
        label: `readmany-b64-text/${b}`,
        reply: ndjson('{"started":true}', `{"path":"a","b64":"${b}"}`, FIN),
        run: lire,
      })),
      {
        label: "readmany/skip-code",
        reply: ndjson('{"started":true}', '{"path":"a","skip":"too_large"}', '{"path":"b","skip":5}', FIN),
        run: lire,
      },
      {
        label: "readmany/duplicate-path",
        reply: ndjson('{"path":"a","b64":"eA=="}', '{"path":"a","b64":"eA=="}', FIN),
        run: lire,
      },
      { label: "readmany/no-end", reply: ndjson('{"path":"a","b64":"eA=="}'), run: lire },
    ];
    await verifier("readmany", cas);
  });

  it("refusals (status 400 and above): error and message text, data handed back raw", async () => {
    const BASE: readonly (readonly [string, string])[] = [
      ["error", '"changed"'],
      ["message", '"modified"'],
      ["mtime_ns", "1764000000123456789"],
      ["sha256", '"ab"'],
    ];
    const ecrire = (c: AgentClient): Promise<unknown> => c.write("a", Buffer.from("x"), {});
    const cas: Cas[] = [
      ...(["error", "message", "mtime_ns"] as const).flatMap((champ) =>
        formes("refusal", BASE, champ, (t) => json(t, 412), ecrire),
      ),
      ...["x".repeat(100), "__proto__", "é".repeat(70)].map((v) => ({
        label: `refusal/long-error/${v.slice(0, 4)}${v.length}`,
        reply: json(avec(BASE, "error", JSON.stringify(v)), 412),
        run: ecrire,
      })),
      ...["x".repeat(600)].map((v) => ({
        label: `refusal/long-message/${v.length}`,
        reply: json(avec(BASE, "message", JSON.stringify(v)), 409),
        run: ecrire,
      })),
      ...["", "nope", "[1]", "{", "1", "null"].map((corps) => ({
        label: `refusal/body/${corps}`,
        reply: json(corps, 500),
        run: ecrire,
      })),
      {
        label: "refusal/body-over-64k",
        reply: json(`{"error":"x","pad":"${"p".repeat(70000)}"}`, 500),
        run: ecrire,
      },
      {
        label: "refusal/own-__proto__",
        reply: json('{"error":"e","__proto__":{"error":"x"}}', 400),
        run: ecrire,
      },
      { label: "refusal/status-404-no-error", reply: json('{"message":"m"}', 404), run: ecrire },
      {
        label: "refusal/job-not-running-data",
        reply: json('{"error":"job_not_running","message":"fini","state":"exited"}', 409),
        run: (c) => c.jobsKill({ id: "j-0000000a" }),
      },
    ];
    await verifier("refusal", cas);
  });

  it("raw frames handed back as they are: hello, write, append, fsop, extract, changes begin, jobs start and kill", async () => {
    const rendre = (texte: string): Reply => json(texte);
    const appels: [string, (c: AgentClient) => Promise<unknown>][] = [
      ["hello", (c) => c.hello()],
      ["write", (c) => c.write("a", Buffer.from("x"), {})],
      ["append", (c) => c.append("a", Buffer.from("x"), {})],
      ["fsop-du", (c) => c.fsop("du", { path: "a" })],
      ["extract", (c) => c.extract("a", Buffer.from("x"), { maxBytes: 1, maxFile: 1, maxMembers: 1 })],
      ["changes-begin", (c) => c.changesBegin([])],
      ["jobs-start", (c) => c.jobsStart({ id: "j-0000000a", command: "true" })],
      ["jobs-kill", (c) => c.jobsKill({ id: "j-0000000a" })],
    ];
    const corps = [
      '{"id":"abc","complete":true,"files":3,"size":1,"mtime_ns":1764000000123456789,"x":null}',
      '{"size":1.0,"ino":9007199254740993,"neg":-9007199254740993,"f":0.5,"s":"7","b":true}',
      '{"__proto__":{"x":1},"a":1}',
      "{}",
      "[1]",
      '"x"',
      "7",
      "null",
      "",
      "{",
      "   ",
      '{"a":NaN}',
    ];
    const cas: Cas[] = appels.flatMap(([nom, run]) =>
      corps.map((t, i) => ({ label: `raw/${nom}/${i}`, reply: rendre(t), run })),
    );
    await verifier("raw", cas);
  });

  it("append chunk: the size field", async () => {
    const taille = (c: AgentClient): Promise<unknown> =>
      sandboxAppendChunk(c, "a.part", Buffer.from("x"), { truncate: false });
    const cas = formes("append-size", [["size", "7"]], "size", (t) => json(t), taille);
    await verifier("append", cas);
  });

  it("clear: the failed and removed counts", async () => {
    const vider = (c: AgentClient): Promise<unknown> => sandboxClear(c, 1);
    const BASE: readonly (readonly [string, string])[] = [
      ["ok", "true"],
      ["removed", "3"],
      ["failed", "0"],
    ];
    const cas = (["removed", "failed"] as const).flatMap((champ) =>
      formes("clear", BASE, champ, (t) => json(t), vider),
    );
    await verifier("clear", cas);
  });

  it("stat mtime: the mtime_ns of the single entry", async () => {
    const mtime = (c: AgentClient): Promise<unknown> => sandboxStatMtime(c, "a");
    const cas: Cas[] = [
      ...formes("stat-mtime", ENTREE, "mtime_ns", (t) => json(`{"entries":[${t}]}`), mtime),
      ...["-1", "-1000000001", "1764000000123456789", "9007199254740993", "0"].map((v) => ({
        label: `stat-mtime/value/${v}`,
        reply: json(`{"entries":[${avec(ENTREE, "mtime_ns", v)}]}`),
        run: mtime,
      })),
      {
        label: "stat-mtime/two-entries",
        reply: json(`{"entries":[${entreeTexte},${entreeTexte}]}`),
        run: mtime,
      },
      { label: "stat-mtime/no-entries", reply: json('{"entries":[]}'), run: mtime },
      { label: "stat-mtime/entry-not-object", reply: json('{"entries":[7]}'), run: mtime },
      { label: "stat-mtime/entry-null", reply: json('{"entries":[null]}'), run: mtime },
      {
        label: "stat-mtime/refusal",
        reply: json('{"error":"denied","message":"m"}', 403),
        run: mtime,
      },
    ];
    await verifier("stat-mtime", cas);
  });

  it("find repos: path and kind of the listed entries", async () => {
    const chercher = (c: AgentClient): Promise<unknown> => findRepos(c, {});
    const fin = avec(LISTE_FIN, "", undefined);
    const base: readonly (readonly [string, string])[] = [
      ["path", '"p/.git"'],
      ["kind", '"dir"'],
    ];
    const cas: Cas[] = [
      ...formes("repos", base, "path", (t) => ndjson(t, fin), chercher),
      ...formes("repos", base, "kind", (t) => ndjson(t, fin), chercher),
      {
        label: "repos/mixed",
        reply: ndjson(
          '{"path":"b/.git","kind":"file"}',
          '{"path":"a/.git","kind":"dir"}',
          '{"path":"c/.gitx","kind":"dir"}',
          '{"path":".git","kind":"dir"}',
          '{"path":"a/b/.git","kind":"dir"}',
          fin,
        ),
        run: chercher,
      },
    ];
    await verifier("repos", cas);
  });

  it("git: returncode, streams and counters", async () => {
    const BASE: readonly (readonly [string, string])[] = [
      ["returncode", "0"],
      ["timed_out", "false"],
      ["truncated", "false"],
      ["stdout", '"out"'],
      ["stderr", '"err"'],
      ["duration_ms", "12"],
    ];
    const lancer = (c: AgentClient): Promise<unknown> => c.git("", ["status"], { maxOut: 2 });
    const cas: Cas[] = [
      ...(["returncode", "timed_out", "truncated", "stdout", "stderr", "duration_ms"] as const).flatMap(
        (champ) => formes("git", BASE, champ, (t) => json(t), lancer),
      ),
      ...["-1", "124", "9007199254740993", "1e3", "2.0"].map((v) => ({
        label: `git/returncode-value/${v}`,
        reply: json(avec(BASE, "returncode", v)),
        run: lancer,
      })),
      ...['"12"', '" 12 "', '"1_0"', '"1.5"', '"0x1"', '"+5"', "1e3", "-0", "9007199254740993", "1e400"].map(
        (v) => ({
          label: `git/duration-value/${v}`,
          reply: json(avec(BASE, "duration_ms", v)),
          run: lancer,
        }),
      ),
      ...['"false"', '"0"', '"no"', "[0]", '{"a":0}', "0.0", "-0"].map((v) => ({
        label: `git/flags-value/${v}`,
        reply: json(
          avec(
            BASE.map(([k, x]) => [k, k === "truncated" ? v : x] as const),
            "timed_out",
            v,
          ),
        ),
        run: lancer,
      })),
      ...piegees("git", avec(BASE, "", undefined), (t) => json(t), lancer),
    ];
    await verifier("git", cas);
  });

  const FIN_RELEVE: readonly (readonly [string, string])[] = [
    ["done", "true"],
    ["total", "1"],
    ["complete", "true"],
  ];
  const ligneReleve =
    '{"path":"a.txt","change":"modified","before":{"b64":"eA=="},"after":{"state":"absent"}}';

  it("changes end: the path of a changed file and the end frame handed back raw", async () => {
    const fin = (c: AgentClient): Promise<unknown> => c.changesEnd("id1", { maxFiles: 2 });
    const cas: Cas[] = [
      ...(["done", "total", "complete"] as const).flatMap((champ) =>
        formes("changes-end", FIN_RELEVE, champ, (t) => ndjson(ligneReleve, t), fin),
      ),
      ...formes(
        "changes-line",
        [
          ["path", '"a.txt"'],
          ["change", '"modified"'],
          ["before", '{"state":"absent"}'],
          ["after", '{"b64":"eA=="}'],
        ],
        "path",
        (t) => ndjson(t, avec(FIN_RELEVE, "", undefined)),
        fin,
      ),
      ...["change", "before", "after", "kind"].flatMap((champ) =>
        formes(
          "changes-line",
          [
            ["path", '"a.txt"'],
            ["change", '"modified"'],
            ["before", '{"state":"absent"}'],
            ["after", '{"b64":"eA=="}'],
          ],
          champ,
          (t) => ndjson(t, avec(FIN_RELEVE, "", undefined)),
          fin,
        ),
      ),
      { label: "changes/error-line", reply: ndjson('{"error":"not_found","message":"expired"}'), run: fin },
      { label: "changes/too-many", reply: ndjson(ligneReleve, ligneReleve, ligneReleve), run: fin },
      { label: "changes/no-end", reply: ndjson(ligneReleve), run: fin },
      {
        label: "changes/own-__proto__",
        reply: ndjson('{"path":"a","__proto__":{"done":true}}', avec(FIN_RELEVE, "", undefined)),
        run: fin,
      },
    ];
    await verifier("changes-end", cas);
  });

  const STATUS: readonly (readonly [string, string])[] = [
    ["id", '"j-0000000a"'],
    ["state", '"running"'],
    ["pid", "42"],
    ["alive", "true"],
    ["runtime_s", "1.5"],
    ["exit_code", "null"],
  ];
  const fiche = avec(STATUS, "", undefined);

  it("jobs status and list: the jobs list and the id of each card", async () => {
    const etat = (c: AgentClient): Promise<unknown> => c.jobsStatus("");
    const liste = (c: AgentClient): Promise<unknown> => c.jobsList();
    const cas: Cas[] = [
      ...formes("jobs-status", [["jobs", `[${fiche}]`]], "jobs", (t) => json(t), etat),
      ...formes("jobs-list", [["jobs", `[${fiche}]`]], "jobs", (t) => json(t), liste),
      ...formes("jobs-card", STATUS, "id", (t) => json(`{"jobs":[${t}]}`), etat),
      ...(["state", "pid", "alive", "runtime_s", "exit_code"] as const).flatMap((champ) =>
        formes("jobs-card", STATUS, champ, (t) => json(`{"jobs":[${t}]}`), etat),
      ),
      ...[
        "j-0000000a",
        "j-0000000A",
        "j-0000000",
        "j-00000000a",
        "j-0000000g",
        " j-0000000a",
        "j-0000000a\\n",
        "J-0000000a",
      ].map((id) => ({
        label: `jobs-id/${id}`,
        reply: json(`{"jobs":[{"id":"${id}"}]}`),
        run: etat,
      })),
      {
        label: "jobs/elements-not-objects",
        reply: json(`{"jobs":[1,null,"j-0000000a",[],${fiche}]}`),
        run: etat,
      },
      {
        label: "jobs/card-own-__proto__",
        reply: json('{"jobs":[{"id":"j-0000000a","__proto__":{"id":"x"}}]}'),
        run: etat,
      },
    ];
    await verifier("jobs-status", cas);
  });

  const VEILLE: readonly (readonly [string, string])[] = [
    ["done", "true"],
    ["last_seq", "4"],
    ["running", "1"],
    ["reset", "false"],
  ];
  const EVENT: readonly (readonly [string, string])[] = [
    ["seq", "3"],
    ["job_id", '"j-0000000a"'],
    ["trigger", '"exit"'],
    ["state", '"exited"'],
    ["exit_code", "0"],
  ];

  it("jobs watch: the end frame (last_seq, running, reset) and each event (seq, job_id)", async () => {
    const veiller = (c: AgentClient): Promise<unknown> => c.jobsWatch(0, { waitS: 1 });
    const evt = avec(EVENT, "", undefined);
    const cas: Cas[] = [
      ...(["done", "last_seq", "running", "reset"] as const).flatMap((champ) =>
        formes("watch-end", VEILLE, champ, (t) => ndjson('{"tick":true}', evt, t), veiller),
      ),
      ...(["seq", "job_id", "trigger", "state", "exit_code"] as const).flatMap((champ) =>
        formes("watch-event", EVENT, champ, (t) => ndjson(t, avec(VEILLE, "", undefined)), veiller),
      ),
      ...["j-0000000a", "j-zzzzzzzz", "j-0000000", "J-0000000A"].map((id) => ({
        label: `watch-job-id/${id}`,
        reply: ndjson(avec(EVENT, "job_id", JSON.stringify(id)), avec(VEILLE, "", undefined)),
        run: veiller,
      })),
      ...["0", "-1", "9007199254740993", "3.0", "3.5", "true"].map((seq) => ({
        label: `watch-seq/${seq}`,
        reply: ndjson(avec(EVENT, "seq", seq), avec(VEILLE, "", undefined)),
        run: veiller,
      })),
      ...["0", "-1", "9007199254740993", "4.0", "4.5", "true"].map((v) => ({
        label: `watch-last-seq/${v}`,
        reply: ndjson(avec(VEILLE, "last_seq", v)),
        run: veiller,
      })),
      { label: "watch/error-line", reply: ndjson('{"error":"internal","message":"m"}'), run: veiller },
      { label: "watch/no-end", reply: ndjson(evt), run: veiller },
      {
        label: "watch/event-own-__proto__",
        reply: ndjson(avec(EVENT, "x", '{"__proto__":{"seq":9}}'), avec(VEILLE, "", undefined)),
        run: veiller,
      },
    ];
    await verifier("jobs-watch", cas);
  });

  /** Binary archive frames: kind letter, 4-byte length, body. */
  const trame = (genre: "J" | "D", corps: string | Buffer): Buffer => {
    const b = Buffer.isBuffer(corps) ? corps : Buffer.from(corps, "utf8");
    const n = Buffer.alloc(4);
    n.writeUInt32BE(b.length);
    return Buffer.concat([Buffer.from(genre, "latin1"), n, b]);
  };
  const flux = (...trames: Buffer[]): Reply => ({
    headers: { "content-type": "application/x-elpis-frames" },
    body: Buffer.concat(trames),
  });
  const DEBUT = '{"start":true,"files":1,"dirs":0,"bytes":3,"truncated":false}';
  const FIN_ARCHIVE: readonly (readonly [string, string])[] = [
    ["done", "true"],
    ["files", "1"],
    ["dirs", "0"],
    ["bytes", "3"],
    ["truncated", "false"],
    ["omitted", "0"],
    ["skipped", '[{"path":"p","error":"changed"}]'],
  ];
  const ENTREE_ARCHIVE: readonly (readonly [string, string])[] = [
    ["entry", '"a.txt"'],
    ["kind", '"file"'],
    ["size", "3"],
    ["mtime_ns", "1764000000123456789"],
    ["mode", "420"],
  ];
  const archiver = async (c: AgentClient): Promise<unknown> => {
    const a = await c.archive(["a"], { maxBytes: 100, maxFiles: 5, format: "raw" });
    const vus: unknown[] = [];
    try {
      for await (const x of a) vus.push(x);
      return { debut: a.debut, vus, fin: a.fin };
    } finally {
      await a.fermer();
    }
  };

  it("archive frames: start, entry, end, error and skipped items", async () => {
    const cas: Cas[] = [
      ...formes(
        "archive-start",
        [
          ["start", "true"],
          ["files", "1"],
        ],
        "start",
        (t) => flux(trame("J", t), trame("J", avec(FIN_ARCHIVE, "", undefined))),
        archiver,
      ),
      ...(["entry", "kind", "size", "mtime_ns", "mode"] as const).flatMap((champ) =>
        formes(
          "archive-entry",
          ENTREE_ARCHIVE,
          champ,
          (t) =>
            flux(
              trame("J", DEBUT),
              trame("J", t),
              trame("D", "abc"),
              trame("J", avec(FIN_ARCHIVE, "", undefined)),
            ),
          archiver,
        ),
      ),
      ...(["done", "files", "dirs", "bytes", "truncated", "omitted", "skipped"] as const).flatMap((champ) =>
        formes("archive-end", FIN_ARCHIVE, champ, (t) => flux(trame("J", DEBUT), trame("J", t)), archiver),
      ),
      ...formes(
        "archive-error",
        [
          ["error", '"too_large"'],
          ["message", '"m"'],
        ],
        "error",
        (t) => flux(trame("J", DEBUT), trame("J", t)),
        archiver,
      ),
      ...formes(
        "archive-error",
        [
          ["error", '"too_large"'],
          ["message", '"m"'],
        ],
        "message",
        (t) => flux(trame("J", DEBUT), trame("J", t)),
        archiver,
      ),
      {
        label: "archive/start-missing-frame",
        reply: flux(trame("D", "abc")),
        run: archiver,
      },
      {
        label: "archive/more-bytes-than-announced",
        reply: flux(trame("J", DEBUT), trame("J", avec(ENTREE_ARCHIVE, "size", "2")), trame("D", "abc")),
        run: archiver,
      },
      {
        label: "archive/progress-and-incomplete-frames",
        reply: flux(
          trame("J", DEBUT),
          trame("J", '{"progress":true,"files":1,"dirs":0,"bytes":1,"current":"a"}'),
          trame("J", '{"incomplete":"a","code":"changed","bytes":1}'),
          trame("J", avec(FIN_ARCHIVE, "", undefined)),
        ),
        run: archiver,
      },
      {
        label: "archive/interrupted",
        reply: flux(trame("J", DEBUT), trame("J", avec(ENTREE_ARCHIVE, "", undefined))),
        run: archiver,
      },
      {
        label: "archive/skipped-items",
        reply: flux(
          trame("J", DEBUT),
          trame(
            "J",
            avec(
              FIN_ARCHIVE,
              "skipped",
              `[1,null,"x",{},{"path":5,"error":null},{"path":"${"p".repeat(5000)}","error":"${"e".repeat(100)}"},{"path":["a"],"error":true}]`,
            ),
          ),
        ),
        run: archiver,
      },
      {
        label: "archive/bad-trame-kind",
        reply: flux(Buffer.from("X\u0000\u0000\u0000\u0001z", "latin1")),
        run: archiver,
      },
      {
        label: "archive/own-__proto__-end",
        reply: flux(trame("J", DEBUT), trame("J", '{"__proto__":{"files":9},"done":true}')),
        run: archiver,
      },
    ];
    await verifier("archive", cas);
  });

  it("entry and summary checks of an archive, called directly", () => {
    const lire = (t: string): unknown => objetJson(Buffer.from(t));
    const entreeValide = (raw: unknown, max: number): unknown => {
      const f = parseFrame(archiveItemSchema, raw, "trame JSON invalide");
      if (!("entry" in f)) throw new Error("not an entry");
      return entreeTypee(f, max);
    };
    const bilanArchive = (raw: unknown): ReturnType<typeof bilanTypee> =>
      bilanTypee(parseFrame(archiveDoneSchema, raw, "trame JSON invalide"));
    const sortie: Record<string, string> = {};
    const noter = (label: string, f: () => unknown): void => {
      try {
        sortie[label] = `ok ${show(f())}`;
      } catch (e) {
        sortie[label] =
          e instanceof AgentError
            ? `AgentError ${e.code} | ${e.message}`
            : `${(e as Error).constructor.name} ${(e as Error).message}`;
      }
    };
    for (const champ of ["entry", "kind", "size", "mtime_ns", "mode"] as const)
      for (const [nom, brut] of FORMES)
        noter(`entry/${champ}/${nom}`, () => entreeValide(lire(avec(ENTREE_ARCHIVE, champ, brut)), 100));
    for (const n of ["a", "a/b", "/a", "../a", "a/../b", "a//b", "", "a\\u0000b", "é".repeat(2049)])
      noter(`entry-name/${n.slice(0, 6)}${n.length}`, () =>
        entreeValide(lire(avec(ENTREE_ARCHIVE, "entry", JSON.stringify(n))), 100),
      );
    for (const k of ["dir", "link", "other", "File", "missing"])
      noter(`entry-kind/${k}`, () =>
        entreeValide(lire(avec(ENTREE_ARCHIVE, "kind", JSON.stringify(k))), 100),
      );
    for (const [label, size, max] of [
      ["size-at-limit", "100", 100],
      ["size-over-limit", "101", 100],
      ["size-no-limit-big", "1125899906842625", 0],
      ["size-no-limit-2^50", "1125899906842624", 0],
      ["size-huge", "9007199254740993", 0],
      ["size-over-2^100", "1267650600228229401496703205377", 0],
    ] as const)
      noter(`entry-limit/${label}`, () => entreeValide(lire(avec(ENTREE_ARCHIVE, "size", size)), max));
    for (const [label, mode] of [
      ["mode-7777", "4095"],
      ["mode-over", "4096"],
      ["mode-neg", "-1"],
    ] as const)
      noter(`entry-limit/${label}`, () => entreeValide(lire(avec(ENTREE_ARCHIVE, "mode", mode)), 100));
    noter("entry/own-__proto__", () => entreeValide(lire('{"__proto__":{"entry":"x"},"kind":"file"}'), 100));
    noter("entry/extra-keys-dropped", () => entreeValide(lire(avec(ENTREE_ARCHIVE, "extra", "1")), 100));
    for (const champ of ["done", "files", "dirs", "bytes", "truncated", "omitted", "skipped"] as const)
      for (const [nom, brut] of FORMES)
        noter(`bilan/${champ}/${nom}`, () => bilanArchive(lire(avec(FIN_ARCHIVE, champ, brut))));
    noter("bilan/own-__proto__", () => bilanArchive(lire('{"__proto__":{"files":9},"done":true}')));
    noter(
      "bilan/1001-skipped",
      () =>
        (
          bilanArchive(
            lire(avec(FIN_ARCHIVE, "skipped", `[${Array(1001).fill('{"path":"p","error":"e"}').join(",")}]`)),
          )["skipped"] as unknown[]
        ).length,
    );
    noter(
      "bilan/skipped-text-bounds",
      () =>
        bilanArchive(
          lire(
            avec(
              FIN_ARCHIVE,
              "skipped",
              `[{"path":"${"p".repeat(5000)}","error":"${"e".repeat(100)}"},{"path":0,"error":0},{"path":"x","error":1.5},{"path":false,"error":[]}]`,
            ),
          ),
        )["skipped"],
    );
    if (process.env["DUMP_FRAMES"]) {
      process.stdout.write(`@@GROUP direct\n${JSON.stringify(sortie)}\n`);
      return;
    }
    expect(sortie).toEqual(ATTENDU["direct"]);
  });

  it("JSON object reading: own __proto__ and constructor keys, exact integers", () => {
    const cas: Record<string, string> = {};
    for (const t of [
      '{"__proto__":{"done":true}}',
      '{"constructor":{"x":1},"toString":2}',
      '{"a":1,"a":2}',
      '{"a":9007199254740993,"b":-9007199254740993,"c":9007199254740992,"d":1e21,"e":1.0,"f":-0.0,"g":1E2}',
      '{"a":"\\ud800"}',
      "[]",
    ]) {
      const d = objetJson(Buffer.from(t));
      cas[t] =
        d === null
          ? "null"
          : `${show(d)} own-proto=${Object.hasOwn(d, "__proto__")} plain=${Object.getPrototypeOf(d) === Object.prototype}`;
    }
    if (process.env["DUMP_FRAMES"]) {
      process.stdout.write(`@@GROUP json\n${JSON.stringify(cas)}\n`);
      return;
    }
    expect(cas).toEqual(ATTENDU["json"]);
  });
});

/** Outcomes pinned from the run on the base commit, updated only where the frame schemas refuse what the agent cannot send (see the Files commit that introduced them). */
const ATTENDU: Record<string, Record<string, string>> = {
  stat: {
    "stat/entries/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/arr": "ok []",
    "stat/entries/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/entries/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/str":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"abc",size:3}]',
    "stat-entry/path/numstr":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"7",size:3}]',
    "stat-entry/path/emptystr":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"",size:3}]',
    "stat-entry/path/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/path/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/kind/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/int":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:7}]',
    "stat-entry/size/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/zero":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:0}]',
    "stat-entry/size/one":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}]',
    "stat-entry/size/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/intfloat":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:7}]',
    "stat-entry/size/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/big":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:9007199254740993n}]',
    "stat-entry/size/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/size/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/int":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:7,path:"a",size:3}]',
    "stat-entry/mtime_ns/neg":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:-3,path:"a",size:3}]',
    "stat-entry/mtime_ns/zero":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:0,path:"a",size:3}]',
    "stat-entry/mtime_ns/one":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1,path:"a",size:3}]',
    "stat-entry/mtime_ns/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/intfloat":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:7,path:"a",size:3}]',
    "stat-entry/mtime_ns/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/big":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:9007199254740993n,path:"a",size:3}]',
    "stat-entry/mtime_ns/negbig":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:-9007199254740993n,path:"a",size:3}]',
    "stat-entry/mtime_ns/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mtime_ns/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/int":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:7,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/mode/neg":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:-3,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/mode/zero":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:0,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/mode/one":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:1,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/mode/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/intfloat":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:7,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/mode/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/mode/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/int":
      'ok [{dev:65,ino:7,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/ino/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/zero":
      'ok [{dev:65,ino:0,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/ino/one":
      'ok [{dev:65,ino:1,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/ino/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/intfloat":
      'ok [{dev:65,ino:7,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/ino/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/big":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/ino/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/ino/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/int":
      'ok [{dev:7,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/dev/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/zero":
      'ok [{dev:0,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/dev/one":
      'ok [{dev:1,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/dev/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/intfloat":
      'ok [{dev:7,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/dev/true": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/false": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/big":
      'ok [{dev:9007199254740993n,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/dev/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/dev/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/absent": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/null": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/str": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/numstr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/emptystr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/int": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/neg": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/zero": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/one": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/float": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/intfloat": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/true":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:true,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/link/false":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat-entry/link/big": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/negbig": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/arr": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/arr1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/obj": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat-entry/link/obj1": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/elements-not-objects": "AgentError bad_response | r\u00e9ponse de stat invalide | 0 | {}",
    "stat/missing-and-error-entries":
      'ok [{kind:"missing",path:"a"},{error:"denied",kind:"error",message:"m",path:"b"},{kind:"link",link:true,outside:true,path:"c",target:"t"}]',
    "stat/own-__proto__":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat/own-constructor":
      'ok [{dev:65,ino:9007199254740993n,kind:"file",link:false,mode:420,mtime_ns:1764000000123456789n,path:"a",size:3}]',
    "stat/not-an-object/[1]": "AgentError bad_response | objet JSON attendu | 0 | {}",
    'stat/not-an-object/"x"': "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/1": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/null": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/{": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "stat/not-an-object/[]": "AgentError bad_response | objet JSON attendu | 0 | {}",
  },
  "write-precondition": {
    "write-precondition/exact":
      'ok [1764000000123456789n,"path=a&max=1&if_mtime_ns=1764000000123456789",{created:false,mtime_ns:1764000000999999999n,sha256:"ab",size:1,written:1}]',
  },
  read: {
    "read-header/normal":
      'ok {data:buf("hello"),stat:{dev:65,ino:9007199254740993n,mode:420,mtime_ns:1764000000123456789n,size:5}}',
    "read-header/absent": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/empty": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/array": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/scalar": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/null": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/invalid": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/float-ints": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/nan": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/own-__proto__": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/forms": "AgentError bad_response | \u00e9tat de lecture invalide | 0 | {}",
    "read-header/refusal-changed":
      "AgentError changed | x | 412 | {stat:{dev:65,ino:9007199254740993n,mode:420,mtime_ns:1764000000123456789n,size:5}}",
  },
  list: {
    "list-end/done/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/true":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/done/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/done/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/true":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:true}',
    "list-end/truncated/false":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/truncated/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/truncated/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:7,truncated:false}',
    "list-end/errors/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/errors/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:1,truncated:false}',
    "list-end/errors/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:7,truncated:false}',
    "list-end/errors/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/errors/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/count/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/count/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/count/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-end/count/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-end/count/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/path/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/kind/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:7}],errors:0,truncated:false}',
    "list-entry/size/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:0}],errors:0,truncated:false}',
    "list-entry/size/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/size/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:7}],errors:0,truncated:false}',
    "list-entry/size/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/big":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1764000000123456789n,path:"a",size:9007199254740993n}],errors:0,truncated:false}',
    "list-entry/size/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/size/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/int":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:7,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/neg":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:-3,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/zero":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:0,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/one":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:1,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/intfloat":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:7,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/big":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:9007199254740993n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/negbig":
      'ok {entries:[{kind:"file",mode:420,mtime_ns:-9007199254740993n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mtime_ns/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mtime_ns/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/int":
      'ok {entries:[{kind:"file",mode:7,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mode/neg":
      'ok {entries:[{kind:"file",mode:-3,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mode/zero":
      'ok {entries:[{kind:"file",mode:0,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mode/one":
      'ok {entries:[{kind:"file",mode:1,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mode/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/intfloat":
      'ok {entries:[{kind:"file",mode:7,mtime_ns:1764000000123456789n,path:"a",size:1}],errors:0,truncated:false}',
    "list-entry/mode/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-entry/mode/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/a/b": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path//a": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/../a": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/a/../b": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/a//b": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/a/./b": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/a\\u0000b": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list-path/\u00e9": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/under-a-folder": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/ticks-and-done-false-forms": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/error-line": "AgentError denied | m | 0 | {}",
    "list/no-end": "AgentError bad_response | liste interrompue | 0 | {}",
    "list/too-many-entries": "AgentError bad_response | plus d'entr\u00e9es que demand\u00e9 | 0 | {}",
    "list/line-not-an-object": "AgentError bad_response | ligne NDJSON invalide | 0 | {}",
    "list/line-not-json": "AgentError bad_response | ligne NDJSON invalide | 0 | {}",
    "list/own-__proto__-entry": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/own-constructor-entry": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "list/end-with-own-__proto__": "AgentError bad_response | ligne de liste invalide | 0 | {}",
  },
  grep: {
    "grep-end/done/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-end/done/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/done/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:true,skipped_binary:0,skipped_large:0}]',
    "grep-end/hits_truncated/false":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-end/hits_truncated/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/hits_truncated/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/int":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:7}]',
    "grep-end/skipped_large/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/zero":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-end/skipped_large/one":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:1}]',
    "grep-end/skipped_large/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/intfloat":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:7}]',
    "grep-end/skipped_large/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/skipped_large/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/absent":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-end/timed_out/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/true":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:true}]',
    "grep-end/timed_out/false":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0,timed_out:false}]',
    "grep-end/timed_out/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-end/timed_out/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/file/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/int":
      'ok [[{col:1,file:"a",line:7,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/zero":
      'ok [[{col:1,file:"a",line:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/one":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/intfloat":
      'ok [[{col:1,file:"a",line:7,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/line/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/line/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/int":
      'ok [[{col:7,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/zero":
      'ok [[{col:0,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/one":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/intfloat":
      'ok [[{col:7,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/col/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/col/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/absent": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/str":
      'ok [[{col:1,file:"a",line:1,text:"abc"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/numstr":
      'ok [[{col:1,file:"a",line:1,text:"7"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/emptystr":
      'ok [[{col:1,file:"a",line:1,text:""}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/text/int": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/zero": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/one": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/intfloat": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/text/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/absent":
      'ok [[{col:1,file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/null": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/str": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/numstr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/emptystr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/int":
      'ok [[{col:1,file:"a",line:1,match_start:7,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/neg": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/zero":
      'ok [[{col:1,file:"a",line:1,match_start:0,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/one":
      'ok [[{col:1,file:"a",line:1,match_start:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/float": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/intfloat":
      'ok [[{col:1,file:"a",line:1,match_start:7,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0,skipped_large:0}]',
    "grep-hit/match_start/true": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/false": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/big": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/negbig": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/arr": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/arr1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/obj": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep-hit/match_start/obj1": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep/line-without-file-is-ignored": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
    "grep/too-many-hits": "AgentError bad_response | plus de lignes que demand\u00e9 | 0 | {}",
    "grep/no-end": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep/own-__proto__-hit": "AgentError bad_response | ligne de recherche invalide | 0 | {}",
  },
  readmany: {
    "readmany-done/done/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/str": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/numstr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/emptystr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/true": 'ok map("a"=>buf("x"))',
    "readmany-done/done/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-done/done/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/str": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/numstr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/emptystr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/true": 'ok map("a"=>buf("x"))',
    "readmany-started/started/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-started/started/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/true": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-path/path/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/absent": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/null": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/str": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64/b64/numstr": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64/b64/emptystr": 'ok map("a"=>buf(""))',
    "readmany-b64/b64/int": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/neg": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/zero": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/one": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/float": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/intfloat": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/true": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/false": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/big": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/negbig": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/arr": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/arr1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/obj": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64/b64/obj1": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany-b64-text/eA": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA=": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/e": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/e===": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA==eA==": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA==\\n": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/====": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eA==x": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/%%%%": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64-text/eHh4eHg=": "AgentError bad_response | fichier plus gros que demand\u00e9 | 0 | {}",
    "readmany/skip-code": "AgentError bad_response | ligne de lecture invalide | 0 | {}",
    "readmany/duplicate-path": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany/no-end": "AgentError bad_response | lecture interrompue | 0 | {}",
  },
  refusal: {
    "refusal/error/absent":
      'AgentError http_412 | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/null": "AgentError http_412 |  | 412 | {}",
    "refusal/error/str": 'AgentError abc | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/numstr": 'AgentError 7 | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/emptystr":
      'AgentError http_412 | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/int": "AgentError http_412 |  | 412 | {}",
    "refusal/error/neg": "AgentError http_412 |  | 412 | {}",
    "refusal/error/zero": "AgentError http_412 |  | 412 | {}",
    "refusal/error/one": "AgentError http_412 |  | 412 | {}",
    "refusal/error/float": "AgentError http_412 |  | 412 | {}",
    "refusal/error/intfloat": "AgentError http_412 |  | 412 | {}",
    "refusal/error/true": "AgentError http_412 |  | 412 | {}",
    "refusal/error/false": "AgentError http_412 |  | 412 | {}",
    "refusal/error/big": "AgentError http_412 |  | 412 | {}",
    "refusal/error/negbig": "AgentError http_412 |  | 412 | {}",
    "refusal/error/arr": "AgentError http_412 |  | 412 | {}",
    "refusal/error/arr1": "AgentError http_412 |  | 412 | {}",
    "refusal/error/obj": "AgentError http_412 |  | 412 | {}",
    "refusal/error/obj1": "AgentError http_412 |  | 412 | {}",
    "refusal/message/absent": 'AgentError changed |  | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/null": "AgentError http_412 |  | 412 | {}",
    "refusal/message/str": 'AgentError changed | abc | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/numstr": 'AgentError changed | 7 | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/emptystr": 'AgentError changed |  | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/int": "AgentError http_412 |  | 412 | {}",
    "refusal/message/neg": "AgentError http_412 |  | 412 | {}",
    "refusal/message/zero": "AgentError http_412 |  | 412 | {}",
    "refusal/message/one": "AgentError http_412 |  | 412 | {}",
    "refusal/message/float": "AgentError http_412 |  | 412 | {}",
    "refusal/message/intfloat": "AgentError http_412 |  | 412 | {}",
    "refusal/message/true": "AgentError http_412 |  | 412 | {}",
    "refusal/message/false": "AgentError http_412 |  | 412 | {}",
    "refusal/message/big": "AgentError http_412 |  | 412 | {}",
    "refusal/message/negbig": "AgentError http_412 |  | 412 | {}",
    "refusal/message/arr": "AgentError http_412 |  | 412 | {}",
    "refusal/message/arr1": "AgentError http_412 |  | 412 | {}",
    "refusal/message/obj": "AgentError http_412 |  | 412 | {}",
    "refusal/message/obj1": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/absent": 'AgentError changed | modified | 412 | {sha256:"ab"}',
    "refusal/mtime_ns/null": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/str": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/numstr": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/emptystr": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/int": 'AgentError changed | modified | 412 | {mtime_ns:7,sha256:"ab"}',
    "refusal/mtime_ns/neg": 'AgentError changed | modified | 412 | {mtime_ns:-3,sha256:"ab"}',
    "refusal/mtime_ns/zero": 'AgentError changed | modified | 412 | {mtime_ns:0,sha256:"ab"}',
    "refusal/mtime_ns/one": 'AgentError changed | modified | 412 | {mtime_ns:1,sha256:"ab"}',
    "refusal/mtime_ns/float": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/intfloat": 'AgentError changed | modified | 412 | {mtime_ns:7,sha256:"ab"}',
    "refusal/mtime_ns/true": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/false": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/big": 'AgentError changed | modified | 412 | {mtime_ns:9007199254740993n,sha256:"ab"}',
    "refusal/mtime_ns/negbig":
      'AgentError changed | modified | 412 | {mtime_ns:-9007199254740993n,sha256:"ab"}',
    "refusal/mtime_ns/arr": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/arr1": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/obj": "AgentError http_412 |  | 412 | {}",
    "refusal/mtime_ns/obj1": "AgentError http_412 |  | 412 | {}",
    "refusal/long-error/xxxx100":
      'AgentError xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/long-error/__pr9":
      'AgentError __proto__ | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/long-error/\u00e9\u00e9\u00e9\u00e970":
      'AgentError \u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9 | modified | 412 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/long-message/600":
      'AgentError changed | xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx | 409 | {mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/body/": "AgentError http_500 |  | 500 | {}",
    "refusal/body/nope": "AgentError http_500 |  | 500 | {}",
    "refusal/body/[1]": "AgentError http_500 |  | 500 | {}",
    "refusal/body/{": "AgentError http_500 |  | 500 | {}",
    "refusal/body/1": "AgentError http_500 |  | 500 | {}",
    "refusal/body/null": "AgentError http_500 |  | 500 | {}",
    "refusal/body-over-64k": "AgentError http_500 |  | 500 | {}",
    "refusal/own-__proto__": "AgentError e |  | 400 | {}",
    "refusal/status-404-no-error": "AgentError http_404 | m | 404 | {}",
    "refusal/job-not-running-data": 'AgentError job_not_running | fini | 409 | {state:"exited"}',
  },
  raw: {
    "raw/hello/0": 'ok {version:"v-test"}',
    "raw/hello/1": 'ok {version:"v-test"}',
    "raw/hello/2": 'ok {version:"v-test"}',
    "raw/hello/3": 'ok {version:"v-test"}',
    "raw/hello/4": 'ok {version:"v-test"}',
    "raw/hello/5": 'ok {version:"v-test"}',
    "raw/hello/6": 'ok {version:"v-test"}',
    "raw/hello/7": 'ok {version:"v-test"}',
    "raw/hello/8": 'ok {version:"v-test"}',
    "raw/hello/9": 'ok {version:"v-test"}',
    "raw/hello/10": 'ok {version:"v-test"}',
    "raw/hello/11": 'ok {version:"v-test"}',
    "raw/write/0": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "raw/write/1": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "raw/write/2": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "raw/write/3": "AgentError bad_response | r\u00e9ponse d'\u00e9criture invalide | 0 | {}",
    "raw/write/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/0": "ok {size:1}",
    "raw/append/1": "ok {size:1}",
    "raw/append/2": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "raw/append/3": "AgentError bad_response | r\u00e9ponse d'ajout invalide | 0 | {}",
    "raw/append/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/0": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "raw/fsop-du/1": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "raw/fsop-du/2": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "raw/fsop-du/3": "AgentError bad_response | r\u00e9ponse d'op\u00e9ration invalide | 0 | {}",
    "raw/fsop-du/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/0": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "raw/extract/1": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "raw/extract/2": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "raw/extract/3": "AgentError bad_response | r\u00e9ponse d'extraction invalide | 0 | {}",
    "raw/extract/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/0": 'ok {complete:true,files:3,id:"abc"}',
    "raw/changes-begin/1": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "raw/changes-begin/2": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "raw/changes-begin/3": "AgentError bad_response | r\u00e9ponse de relev\u00e9 invalide | 0 | {}",
    "raw/changes-begin/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/0": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "raw/jobs-start/1": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "raw/jobs-start/2": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "raw/jobs-start/3": "AgentError bad_response | r\u00e9ponse de lancement invalide | 0 | {}",
    "raw/jobs-start/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/0": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "raw/jobs-kill/1": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "raw/jobs-kill/2": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "raw/jobs-kill/3": "AgentError bad_response | r\u00e9ponse d'arr\u00eat invalide | 0 | {}",
    "raw/jobs-kill/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
  },
  append: {
    "append-size/size/absent": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/null": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/str": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/numstr": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/emptystr":
      "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/int": "ok 7",
    "append-size/size/neg": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/zero": "ok 0",
    "append-size/size/one": "ok 1",
    "append-size/size/float": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/intfloat": "ok 7",
    "append-size/size/true": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/false": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/big": "ok 9007199254740992",
    "append-size/size/negbig": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/arr": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/arr1": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/obj": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
    "append-size/size/obj1": "HttpError Upload (chunk) : r\u00e9ponse invalide de l'environnement sandbox",
  },
  clear: {
    "clear/removed/absent": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/null": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/str": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/numstr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/emptystr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/int": "ok 7",
    "clear/removed/neg": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/zero": "ok 0",
    "clear/removed/one": "ok 1",
    "clear/removed/float": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/intfloat": "ok 7",
    "clear/removed/true": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/false": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/big": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/negbig": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/arr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/arr1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/obj": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/removed/obj1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/absent": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/null": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/str": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/numstr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/emptystr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/int": "ok 3",
    "clear/failed/neg": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/zero": "ok 3",
    "clear/failed/one": "ok 3",
    "clear/failed/float": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/intfloat": "ok 3",
    "clear/failed/true": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/false": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/big": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/negbig": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/arr": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/arr1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/obj": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
    "clear/failed/obj1": "HttpError Vidage sandbox : r\u00e9ponse invalide de l'environnement sandbox",
  },
  "stat-mtime": {
    "stat-mtime/mtime_ns/absent": "ok null",
    "stat-mtime/mtime_ns/null": "ok null",
    "stat-mtime/mtime_ns/str": "ok null",
    "stat-mtime/mtime_ns/numstr": "ok null",
    "stat-mtime/mtime_ns/emptystr": "ok null",
    "stat-mtime/mtime_ns/int": "ok 7.000000000000001e-9",
    "stat-mtime/mtime_ns/neg": "ok -2.9999999151542056e-9",
    "stat-mtime/mtime_ns/zero": "ok 0",
    "stat-mtime/mtime_ns/one": "ok 1e-9",
    "stat-mtime/mtime_ns/float": "ok null",
    "stat-mtime/mtime_ns/intfloat": "ok 7.000000000000001e-9",
    "stat-mtime/mtime_ns/true": "ok null",
    "stat-mtime/mtime_ns/false": "ok null",
    "stat-mtime/mtime_ns/big": "ok 9007199.254740993",
    "stat-mtime/mtime_ns/negbig": "ok -9007199.254740993",
    "stat-mtime/mtime_ns/arr": "ok null",
    "stat-mtime/mtime_ns/arr1": "ok null",
    "stat-mtime/mtime_ns/obj": "ok null",
    "stat-mtime/mtime_ns/obj1": "ok null",
    "stat-mtime/value/-1": "ok -9.999999717180685e-10",
    "stat-mtime/value/-1000000001": "ok -1.000000001",
    "stat-mtime/value/1764000000123456789": "ok 1764000000.1234567",
    "stat-mtime/value/9007199254740993": "ok 9007199.254740993",
    "stat-mtime/value/0": "ok 0",
    "stat-mtime/two-entries": "ok null",
    "stat-mtime/no-entries": "ok null",
    "stat-mtime/entry-not-object": "ok null",
    "stat-mtime/entry-null": "ok null",
    "stat-mtime/refusal": "ok null",
  },
  repos: {
    "repos/path/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/path/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/absent": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/null": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/str": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/numstr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/emptystr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/int": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/neg": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/zero": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/one": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/float": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/intfloat": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/true": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/false": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/big": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/negbig": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/arr": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/arr1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/obj": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/kind/obj1": "AgentError bad_response | ligne de liste invalide | 0 | {}",
    "repos/mixed": "AgentError bad_response | ligne de liste invalide | 0 | {}",
  },
  git: {
    "git/returncode/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/int":
      'ok {duration_ms:12,returncode:7,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/neg":
      'ok {duration_ms:12,returncode:-3,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/zero":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/one":
      'ok {duration_ms:12,returncode:1,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/intfloat":
      'ok {duration_ms:12,returncode:7,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/true":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:true,truncated:false}',
    "git/timed_out/false":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/timed_out/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/true":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:true}',
    "git/truncated/false":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/truncated/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/truncated/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/str":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ab",timed_out:false,truncated:false}',
    "git/stdout/numstr":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"7",timed_out:false,truncated:false}',
    "git/stdout/emptystr":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"",timed_out:false,truncated:false}',
    "git/stdout/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/str":
      'ok {duration_ms:12,returncode:0,stderr:"ab",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/numstr":
      'ok {duration_ms:12,returncode:0,stderr:"7",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/emptystr":
      'ok {duration_ms:12,returncode:0,stderr:"",stdout:"ou",timed_out:false,truncated:false}',
    "git/stderr/int": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/zero": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/one": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/intfloat": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stderr/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/int":
      'ok {duration_ms:7,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/neg": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/zero":
      'ok {duration_ms:0,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/one":
      'ok {duration_ms:1,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/intfloat":
      'ok {duration_ms:7,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration_ms/true": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/false": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/big": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/negbig": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration_ms/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode-value/-1":
      'ok {duration_ms:12,returncode:-1,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode-value/124":
      'ok {duration_ms:12,returncode:124,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode-value/9007199254740993":
      "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode-value/1e3":
      'ok {duration_ms:12,returncode:1000,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/returncode-value/2.0":
      'ok {duration_ms:12,returncode:2,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    'git/duration-value/"12"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/" 12 "': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"1_0"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"1.5"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"0x1"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/duration-value/"+5"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration-value/1e3":
      'ok {duration_ms:1000,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration-value/-0":
      'ok {duration_ms:0,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/duration-value/9007199254740993":
      "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/duration-value/1e400": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/"false"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/"0"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/"no"': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/flags-value/[0]": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    'git/flags-value/{"a":0}': "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/flags-value/0.0": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/flags-value/-0": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/own-__proto__":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
    "git/own-constructor":
      'ok {duration_ms:12,returncode:0,stderr:"er",stdout:"ou",timed_out:false,truncated:false}',
  },
  "changes-end": {
    "changes-end/done/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/true":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-end/done/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/int":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:7}]',
    "changes-end/total/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/zero":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:0}]',
    "changes-end/total/one":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-end/total/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/intfloat":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:7}]',
    "changes-end/total/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/total/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/true":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-end/complete/false":
      'ok [[{after:{state:"absent"},before:{b64:"eA=="},change:"modified",path:"a.txt"}],{complete:false,done:true,total:1}]',
    "changes-end/complete/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-end/complete/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/str":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"abc"}],{complete:true,done:true,total:1}]',
    "changes-line/path/numstr":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"7"}],{complete:true,done:true,total:1}]',
    "changes-line/path/emptystr": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/before/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/absent": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/null": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/str": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/numstr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/emptystr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/int": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/neg": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/zero": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/one": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/float": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/intfloat": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/true": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/false": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/big": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/negbig": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/arr": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/arr1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/obj": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/after/obj1": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
    "changes-line/kind/absent":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/null":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/str":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/numstr":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/emptystr":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/int":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/neg":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/zero":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/one":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/float":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/intfloat":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/true":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/false":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/big":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/negbig":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/arr":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/arr1":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/obj":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes-line/kind/obj1":
      'ok [[{after:{b64:"eA=="},before:{state:"absent"},change:"modified",path:"a.txt"}],{complete:true,done:true,total:1}]',
    "changes/error-line": "AgentError not_found | expired | 0 | {}",
    "changes/too-many": "AgentError bad_response | plus de fichiers que demand\u00e9 | 0 | {}",
    "changes/no-end": "AgentError bad_response | relev\u00e9 interrompu | 0 | {}",
    "changes/own-__proto__": "AgentError bad_response | ligne de relev\u00e9 invalide | 0 | {}",
  },
  "jobs-status": {
    "jobs-status/jobs/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/arr": "ok []",
    "jobs-status/jobs/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-status/jobs/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/arr": "ok []",
    "jobs-list/jobs/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/arr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/arr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/state/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/arr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/pid/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/arr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/alive/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/arr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/runtime_s/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/absent": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/null": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/str": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/numstr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/emptystr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/int": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/neg": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/zero": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/one": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/float": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/intfloat": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/true": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/false": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/big": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/negbig": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/arr": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/arr1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/exit_code/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/j-0000000a": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/j-0000000A": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/j-0000000": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/j-00000000a": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/j-0000000g": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/ j-0000000a": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/j-0000000a\\n": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-id/J-0000000a": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs/elements-not-objects": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs/card-own-__proto__": "AgentError bad_response | liste de jobs attendue | 0 | {}",
  },
  "jobs-watch": {
    "watch-end/done/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/done/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/last_seq/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/running/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-end/reset/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/seq/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/job_id/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/trigger/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/state/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/absent": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/null": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/str": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/numstr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/emptystr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/int": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/neg": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/zero": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/one": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/float": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/intfloat": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/false": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/big": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/negbig": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/arr": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/arr1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/obj": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-event/exit_code/obj1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-job-id/j-0000000a": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-job-id/j-zzzzzzzz": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-job-id/j-0000000": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-job-id/J-0000000A": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-seq/0": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-seq/-1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-seq/9007199254740993": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-seq/3.0": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-seq/3.5": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-seq/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/0": "ok {done:{last_seq:0,reset:false,running:1},events:[]}",
    "watch-last-seq/-1": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/9007199254740993": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/4.0": "ok {done:{last_seq:4,reset:false,running:1},events:[]}",
    "watch-last-seq/4.5": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch-last-seq/true": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch/error-line": "AgentError internal | m | 0 | {}",
    "watch/no-end": "AgentError bad_response | ligne de veille invalide | 0 | {}",
    "watch/event-own-__proto__": "AgentError bad_response | ligne de veille invalide | 0 | {}",
  },
  archive: {
    "archive-start/start/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/str": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/numstr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/int": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/neg": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/zero": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/one": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/float": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/intfloat": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/true": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/false": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/big": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/negbig": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/arr1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/obj1": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-entry/entry/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/str":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"abc",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3},buf("abc")]}',
    "archive-entry/entry/numstr":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"7",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3},buf("abc")]}',
    "archive-entry/entry/emptystr": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/entry/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/kind/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:7},buf("abc")]}',
    "archive-entry/size/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/zero": "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive-entry/size/one": "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive-entry/size/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:7},buf("abc")]}',
    "archive-entry/size/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/big": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/size/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:7,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/neg":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:-3,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/zero":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:0,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/one":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:1,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:7,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/big":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:9007199254740993n,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/negbig":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:420,mtime_ns:-9007199254740993n,size:3},buf("abc")]}',
    "archive-entry/mtime_ns/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mtime_ns/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:7,mtime_ns:1764000000123456789n,size:3},buf("abc")]}',
    "archive-entry/mode/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/zero":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:0,mtime_ns:1764000000123456789n,size:3},buf("abc")]}',
    "archive-entry/mode/one":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:1,mtime_ns:1764000000123456789n,size:3},buf("abc")]}',
    "archive-entry/mode/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{entry:"a.txt",kind:"file",mode:7,mtime_ns:1764000000123456789n,size:3},buf("abc")]}',
    "archive-entry/mode/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-entry/mode/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/true":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/done/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/done/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/files/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/zero":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:0,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/files/one":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/files/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/files/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/files/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/dirs/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/zero":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/dirs/one":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:1,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/dirs/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/dirs/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/dirs/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/bytes/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/zero":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:0,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/bytes/one":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:1,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/bytes/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/bytes/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/big":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:9007199254740993n,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/bytes/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/bytes/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/true":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:true},vus:[]}',
    "archive-end/truncated/false":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/truncated/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/truncated/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/int":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/omitted/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/zero":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/omitted/one":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:1,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/omitted/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/intfloat":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[]}',
    "archive-end/omitted/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/omitted/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/str": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/numstr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/emptystr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/arr":
      "ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[],truncated:false},vus:[]}",
    "archive-end/skipped/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-end/skipped/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/str": "AgentError abc | m | 0 | {}",
    "archive-error/error/numstr": "AgentError 7 | m | 0 | {}",
    "archive-error/error/emptystr": "AgentError  | m | 0 | {}",
    "archive-error/error/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/error/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/absent": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/null": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/str": "AgentError too_large | abc | 0 | {}",
    "archive-error/message/numstr": "AgentError too_large | 7 | 0 | {}",
    "archive-error/message/emptystr": "AgentError too_large |  | 0 | {}",
    "archive-error/message/int": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/neg": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/zero": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/one": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/float": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/intfloat": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/true": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/false": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/big": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/negbig": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/arr": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/arr1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/obj": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive-error/message/obj1": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive/start-missing-frame": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive/more-bytes-than-announced":
      "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive/progress-and-incomplete-frames":
      'ok {debut:{bytes:3,dirs:0,files:1,start:true,truncated:false},fin:{bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false},vus:[{bytes:1,current:"a",dirs:0,files:1,progress:true},{bytes:1,code:"changed",incomplete:"a"}]}',
    "archive/interrupted": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive/skipped-items": "AgentError bad_response | trame JSON invalide | 0 | {}",
    "archive/bad-trame-kind": "AgentError bad_response | trame invalide | 0 | {}",
    "archive/own-__proto__-end": "AgentError bad_response | trame JSON invalide | 0 | {}",
  },
  direct: {
    "entry/entry/absent": "AgentError bad_response | trame JSON invalide",
    "entry/entry/null": "AgentError bad_response | trame JSON invalide",
    "entry/entry/str": 'ok {entry:"abc",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "entry/entry/numstr": 'ok {entry:"7",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "entry/entry/emptystr": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/int": "AgentError bad_response | trame JSON invalide",
    "entry/entry/neg": "AgentError bad_response | trame JSON invalide",
    "entry/entry/zero": "AgentError bad_response | trame JSON invalide",
    "entry/entry/one": "AgentError bad_response | trame JSON invalide",
    "entry/entry/float": "AgentError bad_response | trame JSON invalide",
    "entry/entry/intfloat": "AgentError bad_response | trame JSON invalide",
    "entry/entry/true": "AgentError bad_response | trame JSON invalide",
    "entry/entry/false": "AgentError bad_response | trame JSON invalide",
    "entry/entry/big": "AgentError bad_response | trame JSON invalide",
    "entry/entry/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/entry/arr": "AgentError bad_response | trame JSON invalide",
    "entry/entry/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/entry/obj": "AgentError bad_response | trame JSON invalide",
    "entry/entry/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/kind/absent": "AgentError bad_response | trame JSON invalide",
    "entry/kind/null": "AgentError bad_response | trame JSON invalide",
    "entry/kind/str": "AgentError bad_response | trame JSON invalide",
    "entry/kind/numstr": "AgentError bad_response | trame JSON invalide",
    "entry/kind/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/kind/int": "AgentError bad_response | trame JSON invalide",
    "entry/kind/neg": "AgentError bad_response | trame JSON invalide",
    "entry/kind/zero": "AgentError bad_response | trame JSON invalide",
    "entry/kind/one": "AgentError bad_response | trame JSON invalide",
    "entry/kind/float": "AgentError bad_response | trame JSON invalide",
    "entry/kind/intfloat": "AgentError bad_response | trame JSON invalide",
    "entry/kind/true": "AgentError bad_response | trame JSON invalide",
    "entry/kind/false": "AgentError bad_response | trame JSON invalide",
    "entry/kind/big": "AgentError bad_response | trame JSON invalide",
    "entry/kind/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/kind/arr": "AgentError bad_response | trame JSON invalide",
    "entry/kind/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/kind/obj": "AgentError bad_response | trame JSON invalide",
    "entry/kind/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/size/absent": "AgentError bad_response | trame JSON invalide",
    "entry/size/null": "AgentError bad_response | trame JSON invalide",
    "entry/size/str": "AgentError bad_response | trame JSON invalide",
    "entry/size/numstr": "AgentError bad_response | trame JSON invalide",
    "entry/size/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/size/int": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:7}',
    "entry/size/neg": "AgentError bad_response | trame JSON invalide",
    "entry/size/zero": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:0}',
    "entry/size/one": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:1}',
    "entry/size/float": "AgentError bad_response | trame JSON invalide",
    "entry/size/intfloat": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:7}',
    "entry/size/true": "AgentError bad_response | trame JSON invalide",
    "entry/size/false": "AgentError bad_response | trame JSON invalide",
    "entry/size/big": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/size/arr": "AgentError bad_response | trame JSON invalide",
    "entry/size/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/size/obj": "AgentError bad_response | trame JSON invalide",
    "entry/size/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/absent": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/null": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/str": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/numstr": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/int": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:7,size:3}',
    "entry/mtime_ns/neg": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:-3,size:3}',
    "entry/mtime_ns/zero": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:0,size:3}',
    "entry/mtime_ns/one": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1,size:3}',
    "entry/mtime_ns/float": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/intfloat": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:7,size:3}',
    "entry/mtime_ns/true": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/false": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/big": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:9007199254740993n,size:3}',
    "entry/mtime_ns/negbig": 'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:-9007199254740993n,size:3}',
    "entry/mtime_ns/arr": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/obj": "AgentError bad_response | trame JSON invalide",
    "entry/mtime_ns/obj1": "AgentError bad_response | trame JSON invalide",
    "entry/mode/absent": "AgentError bad_response | trame JSON invalide",
    "entry/mode/null": "AgentError bad_response | trame JSON invalide",
    "entry/mode/str": "AgentError bad_response | trame JSON invalide",
    "entry/mode/numstr": "AgentError bad_response | trame JSON invalide",
    "entry/mode/emptystr": "AgentError bad_response | trame JSON invalide",
    "entry/mode/int": 'ok {entry:"a.txt",kind:"file",mode:7,mtime_ns:1764000000123456789n,size:3}',
    "entry/mode/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/zero": 'ok {entry:"a.txt",kind:"file",mode:0,mtime_ns:1764000000123456789n,size:3}',
    "entry/mode/one": 'ok {entry:"a.txt",kind:"file",mode:1,mtime_ns:1764000000123456789n,size:3}',
    "entry/mode/float": "AgentError bad_response | trame JSON invalide",
    "entry/mode/intfloat": 'ok {entry:"a.txt",kind:"file",mode:7,mtime_ns:1764000000123456789n,size:3}',
    "entry/mode/true": "AgentError bad_response | trame JSON invalide",
    "entry/mode/false": "AgentError bad_response | trame JSON invalide",
    "entry/mode/big": "AgentError bad_response | trame JSON invalide",
    "entry/mode/negbig": "AgentError bad_response | trame JSON invalide",
    "entry/mode/arr": "AgentError bad_response | trame JSON invalide",
    "entry/mode/arr1": "AgentError bad_response | trame JSON invalide",
    "entry/mode/obj": "AgentError bad_response | trame JSON invalide",
    "entry/mode/obj1": "AgentError bad_response | trame JSON invalide",
    "entry-name/a1": 'ok {entry:"a",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "entry-name/a/b3": 'ok {entry:"a/b",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "entry-name//a2": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/../a4": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a/../b6": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a//b4": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/0": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a\\u0008":
      'ok {entry:"a\\\\u0000b",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "entry-name/\u00e9\u00e9\u00e9\u00e9\u00e9\u00e92049":
      "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-kind/dir": 'ok {entry:"a.txt",kind:"dir",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "entry-kind/link": "AgentError bad_response | trame JSON invalide",
    "entry-kind/other": "AgentError bad_response | trame JSON invalide",
    "entry-kind/File": "AgentError bad_response | trame JSON invalide",
    "entry-kind/missing": "AgentError bad_response | trame JSON invalide",
    "entry-limit/size-at-limit":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:100}',
    "entry-limit/size-over-limit": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-no-limit-big": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-no-limit-2^50":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:1125899906842624}',
    "entry-limit/size-huge": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-over-2^100": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mode-7777": 'ok {entry:"a.txt",kind:"file",mode:4095,mtime_ns:1764000000123456789n,size:3}',
    "entry-limit/mode-over": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mode-neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/own-__proto__": "AgentError bad_response | trame JSON invalide",
    "entry/extra-keys-dropped":
      'ok {entry:"a.txt",kind:"file",mode:420,mtime_ns:1764000000123456789n,size:3}',
    "bilan/done/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/done/null": "AgentError bad_response | trame JSON invalide",
    "bilan/done/str": "AgentError bad_response | trame JSON invalide",
    "bilan/done/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/done/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/done/int": "AgentError bad_response | trame JSON invalide",
    "bilan/done/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/done/zero": "AgentError bad_response | trame JSON invalide",
    "bilan/done/one": "AgentError bad_response | trame JSON invalide",
    "bilan/done/float": "AgentError bad_response | trame JSON invalide",
    "bilan/done/intfloat": "AgentError bad_response | trame JSON invalide",
    "bilan/done/true":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/done/false": "AgentError bad_response | trame JSON invalide",
    "bilan/done/big": "AgentError bad_response | trame JSON invalide",
    "bilan/done/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/done/arr": "AgentError bad_response | trame JSON invalide",
    "bilan/done/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/done/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/done/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/files/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/files/null": "AgentError bad_response | trame JSON invalide",
    "bilan/files/str": "AgentError bad_response | trame JSON invalide",
    "bilan/files/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/files/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/files/int":
      'ok {bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/files/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/files/zero":
      'ok {bytes:3,dirs:0,done:true,files:0,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/files/one":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/files/float": "AgentError bad_response | trame JSON invalide",
    "bilan/files/intfloat":
      'ok {bytes:3,dirs:0,done:true,files:7,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/files/true": "AgentError bad_response | trame JSON invalide",
    "bilan/files/false": "AgentError bad_response | trame JSON invalide",
    "bilan/files/big": "AgentError bad_response | trame JSON invalide",
    "bilan/files/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/files/arr": "AgentError bad_response | trame JSON invalide",
    "bilan/files/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/files/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/files/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/null": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/str": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/int":
      'ok {bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/dirs/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/zero":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/dirs/one":
      'ok {bytes:3,dirs:1,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/dirs/float": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/intfloat":
      'ok {bytes:3,dirs:7,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/dirs/true": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/false": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/big": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/arr": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/dirs/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/null": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/str": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/int":
      'ok {bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/bytes/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/zero":
      'ok {bytes:0,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/bytes/one":
      'ok {bytes:1,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/bytes/float": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/intfloat":
      'ok {bytes:7,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/bytes/true": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/false": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/big":
      'ok {bytes:9007199254740993n,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/bytes/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/arr": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/bytes/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/null": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/str": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/int": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/zero": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/one": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/float": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/intfloat": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/true":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:true}',
    "bilan/truncated/false":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/truncated/big": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/arr": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/truncated/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/null": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/str": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/int":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/omitted/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/zero":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/omitted/one":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:1,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/omitted/float": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/intfloat":
      'ok {bytes:3,dirs:0,done:true,files:1,omitted:7,skipped:[{error:"changed",path:"p"}],truncated:false}',
    "bilan/omitted/true": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/false": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/big": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/arr": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/omitted/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/absent": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/null": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/str": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/numstr": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/emptystr": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/int": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/neg": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/zero": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/one": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/float": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/intfloat": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/true": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/false": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/big": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/negbig": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/arr": "ok {bytes:3,dirs:0,done:true,files:1,omitted:0,skipped:[],truncated:false}",
    "bilan/skipped/arr1": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/obj": "AgentError bad_response | trame JSON invalide",
    "bilan/skipped/obj1": "AgentError bad_response | trame JSON invalide",
    "bilan/own-__proto__": "AgentError bad_response | trame JSON invalide",
    "bilan/1001-skipped": "ok 1000",
    "bilan/skipped-text-bounds": "AgentError bad_response | trame JSON invalide",
  },
  json: {
    '{"__proto__":{"done":true}}': "{__proto__:{done:true}} own-proto=true plain=true",
    '{"constructor":{"x":1},"toString":2}': "{constructor:{x:1},toString:2} own-proto=false plain=true",
    '{"a":1,"a":2}': "{a:2} own-proto=false plain=true",
    '{"a":9007199254740993,"b":-9007199254740993,"c":9007199254740992,"d":1e21,"e":1.0,"f":-0.0,"g":1E2}':
      "{a:9007199254740993n,b:-9007199254740993n,c:9007199254740992n,d:1e+21,e:1,f:-0,g:100} own-proto=false plain=true",
    '{"a":"\\ud800"}': '{a:"\\ud800"} own-proto=false plain=true',
    "[]": "null",
  },
};

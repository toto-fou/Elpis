// SPDX-License-Identifier: MIT
/** packages/fichiers/test/characterization-frames.test.ts — pins how every frame the sandbox agent sends back is read today, through the package's public functions, against a scripted fake agent (HTTP on the agent socket). */
import { createServer } from "node:http";
import type { IncomingMessage, Server } from "node:http";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  AgentClient,
  AgentError,
  bilanArchive,
  entreeValide,
  objetJson,
  surchargerVersionAttendue,
} from "../src/agent";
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
          const mtime = e?.["mtime_ns"] as bigint;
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
        '{"error":"changed","message":"x","stat":{"size":5,"mtime_ns":1764000000123456789,"ino":9007199254740993}}',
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
    const lire = (t: string): Record<string, unknown> => objetJson(Buffer.from(t)) as Record<string, unknown>;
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

/** Outcomes of today's run (see `DUMP_FRAMES`). */
const ATTENDU: Record<string, Record<string, string>> = {
  stat: {
    "stat/entries/absent": "ok []",
    "stat/entries/null": "ok []",
    "stat/entries/str": "ok []",
    "stat/entries/numstr": "ok []",
    "stat/entries/emptystr": "ok []",
    "stat/entries/int": "ok []",
    "stat/entries/neg": "ok []",
    "stat/entries/zero": "ok []",
    "stat/entries/one": "ok []",
    "stat/entries/float": "ok []",
    "stat/entries/intfloat": "ok []",
    "stat/entries/true": "ok []",
    "stat/entries/false": "ok []",
    "stat/entries/big": "ok []",
    "stat/entries/negbig": "ok []",
    "stat/entries/arr": "ok []",
    "stat/entries/arr1": "ok [7]",
    "stat/entries/obj": "ok []",
    "stat/entries/obj1": "ok []",
    "stat-entry/path/absent":
      'ok [{kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/null":
      'ok [{path:null,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/str":
      'ok [{path:"abc",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/numstr":
      'ok [{path:"7",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/emptystr":
      'ok [{path:"",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/int":
      'ok [{path:7,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/neg":
      'ok [{path:-3,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/zero":
      'ok [{path:0,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/one":
      'ok [{path:1,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/float":
      'ok [{path:1.5,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/intfloat":
      'ok [{path:7,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/true":
      'ok [{path:true,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/false":
      'ok [{path:false,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/big":
      'ok [{path:9007199254740993n,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/negbig":
      'ok [{path:-9007199254740993n,kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/arr":
      'ok [{path:[],kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/arr1":
      'ok [{path:[7],kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/obj":
      'ok [{path:{},kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/path/obj1":
      'ok [{path:{a:1},kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/absent":
      'ok [{path:"a",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/null":
      'ok [{path:"a",kind:null,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/str":
      'ok [{path:"a",kind:"abc",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/numstr":
      'ok [{path:"a",kind:"7",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/emptystr":
      'ok [{path:"a",kind:"",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/int":
      'ok [{path:"a",kind:7,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/neg":
      'ok [{path:"a",kind:-3,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/zero":
      'ok [{path:"a",kind:0,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/one":
      'ok [{path:"a",kind:1,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/float":
      'ok [{path:"a",kind:1.5,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/intfloat":
      'ok [{path:"a",kind:7,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/true":
      'ok [{path:"a",kind:true,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/false":
      'ok [{path:"a",kind:false,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/big":
      'ok [{path:"a",kind:9007199254740993n,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/negbig":
      'ok [{path:"a",kind:-9007199254740993n,size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/arr":
      'ok [{path:"a",kind:[],size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/arr1":
      'ok [{path:"a",kind:[7],size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/obj":
      'ok [{path:"a",kind:{},size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/kind/obj1":
      'ok [{path:"a",kind:{a:1},size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/absent":
      'ok [{path:"a",kind:"file",mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/null":
      'ok [{path:"a",kind:"file",size:null,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/str":
      'ok [{path:"a",kind:"file",size:"abc",mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/numstr":
      'ok [{path:"a",kind:"file",size:"7",mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/emptystr":
      'ok [{path:"a",kind:"file",size:"",mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/int":
      'ok [{path:"a",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/neg":
      'ok [{path:"a",kind:"file",size:-3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/zero":
      'ok [{path:"a",kind:"file",size:0,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/one":
      'ok [{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/float":
      'ok [{path:"a",kind:"file",size:1.5,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/intfloat":
      'ok [{path:"a",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/true":
      'ok [{path:"a",kind:"file",size:true,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/false":
      'ok [{path:"a",kind:"file",size:false,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/big":
      'ok [{path:"a",kind:"file",size:9007199254740993n,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/negbig":
      'ok [{path:"a",kind:"file",size:-9007199254740993n,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/arr":
      'ok [{path:"a",kind:"file",size:[],mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/arr1":
      'ok [{path:"a",kind:"file",size:[7],mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/obj":
      'ok [{path:"a",kind:"file",size:{},mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/size/obj1":
      'ok [{path:"a",kind:"file",size:{a:1},mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/absent":
      'ok [{path:"a",kind:"file",size:3,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/null":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:null,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/str":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:"abc",mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/numstr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:"7",mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/emptystr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:"",mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/int":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:7,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/neg":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:-3,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/zero":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:0,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/one":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/float":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1.5,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/intfloat":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:7,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/true":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:true,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/false":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:false,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/big":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:9007199254740993n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/negbig":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:-9007199254740993n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/arr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:[],mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/arr1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:[7],mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/obj":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:{},mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mtime_ns/obj1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:{a:1},mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/absent":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/null":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:null,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/str":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:"abc",ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/numstr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:"7",ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/emptystr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:"",ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/int":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:7,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/neg":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:-3,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/zero":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:0,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/one":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:1,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/float":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:1.5,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/intfloat":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:7,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/true":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:true,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/false":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:false,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/big":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:9007199254740993n,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/negbig":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:-9007199254740993n,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/arr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:[],ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/arr1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:[7],ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/obj":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:{},ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/mode/obj1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:{a:1},ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/ino/absent":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,dev:65,link:false}]',
    "stat-entry/ino/null":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:null,dev:65,link:false}]',
    "stat-entry/ino/str":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:"abc",dev:65,link:false}]',
    "stat-entry/ino/numstr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:"7",dev:65,link:false}]',
    "stat-entry/ino/emptystr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:"",dev:65,link:false}]',
    "stat-entry/ino/int":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:7,dev:65,link:false}]',
    "stat-entry/ino/neg":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:-3,dev:65,link:false}]',
    "stat-entry/ino/zero":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:0,dev:65,link:false}]',
    "stat-entry/ino/one":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:1,dev:65,link:false}]',
    "stat-entry/ino/float":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:1.5,dev:65,link:false}]',
    "stat-entry/ino/intfloat":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:7,dev:65,link:false}]',
    "stat-entry/ino/true":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:true,dev:65,link:false}]',
    "stat-entry/ino/false":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:false,dev:65,link:false}]',
    "stat-entry/ino/big":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/ino/negbig":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:-9007199254740993n,dev:65,link:false}]',
    "stat-entry/ino/arr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:[],dev:65,link:false}]',
    "stat-entry/ino/arr1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:[7],dev:65,link:false}]',
    "stat-entry/ino/obj":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:{},dev:65,link:false}]',
    "stat-entry/ino/obj1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:{a:1},dev:65,link:false}]',
    "stat-entry/dev/absent":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,link:false}]',
    "stat-entry/dev/null":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:null,link:false}]',
    "stat-entry/dev/str":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:"abc",link:false}]',
    "stat-entry/dev/numstr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:"7",link:false}]',
    "stat-entry/dev/emptystr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:"",link:false}]',
    "stat-entry/dev/int":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:7,link:false}]',
    "stat-entry/dev/neg":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:-3,link:false}]',
    "stat-entry/dev/zero":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:0,link:false}]',
    "stat-entry/dev/one":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:1,link:false}]',
    "stat-entry/dev/float":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:1.5,link:false}]',
    "stat-entry/dev/intfloat":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:7,link:false}]',
    "stat-entry/dev/true":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:true,link:false}]',
    "stat-entry/dev/false":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:false,link:false}]',
    "stat-entry/dev/big":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:9007199254740993n,link:false}]',
    "stat-entry/dev/negbig":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:-9007199254740993n,link:false}]',
    "stat-entry/dev/arr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:[],link:false}]',
    "stat-entry/dev/arr1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:[7],link:false}]',
    "stat-entry/dev/obj":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:{},link:false}]',
    "stat-entry/dev/obj1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:{a:1},link:false}]',
    "stat-entry/link/absent":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65}]',
    "stat-entry/link/null":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:null}]',
    "stat-entry/link/str":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:"abc"}]',
    "stat-entry/link/numstr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:"7"}]',
    "stat-entry/link/emptystr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:""}]',
    "stat-entry/link/int":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:7}]',
    "stat-entry/link/neg":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:-3}]',
    "stat-entry/link/zero":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:0}]',
    "stat-entry/link/one":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:1}]',
    "stat-entry/link/float":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:1.5}]',
    "stat-entry/link/intfloat":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:7}]',
    "stat-entry/link/true":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:true}]',
    "stat-entry/link/false":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat-entry/link/big":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:9007199254740993n}]',
    "stat-entry/link/negbig":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:-9007199254740993n}]',
    "stat-entry/link/arr":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:[]}]',
    "stat-entry/link/arr1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:[7]}]',
    "stat-entry/link/obj":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:{}}]',
    "stat-entry/link/obj1":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:{a:1}}]',
    "stat/elements-not-objects": 'ok [1,null,"x",[],{}]',
    "stat/missing-and-error-entries":
      'ok [{path:"a",kind:"missing"},{path:"b",kind:"error",error:"denied",message:"m"},{path:"c",link:true,kind:"link",target:"t",outside:true}]',
    "stat/own-__proto__":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
    "stat/own-constructor":
      'ok [{path:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420,ino:9007199254740993n,dev:65,link:false}]',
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
      'ok [1764000000123456789n,"path=a&max=1&if_mtime_ns=1764000000123456789",{size:1,sha256:"ab",mtime_ns:1764000000999999999n,created:false,written:1}]',
  },
  read: {
    "read-header/normal":
      'ok {data:buf("hello"),stat:{size:5,mtime_ns:1764000000123456789n,ino:9007199254740993n,dev:65,mode:420}}',
    "read-header/absent": 'ok {data:buf("hello"),stat:{}}',
    "read-header/empty": 'ok {data:buf("hello"),stat:{}}',
    "read-header/array": 'ok {data:buf("hello"),stat:{}}',
    "read-header/scalar": 'ok {data:buf("hello"),stat:{}}',
    "read-header/null": 'ok {data:buf("hello"),stat:{}}',
    "read-header/invalid": 'ok {data:buf("hello"),stat:{}}',
    "read-header/float-ints": 'ok {data:buf("hello"),stat:{size:5,mtime_ns:1000}}',
    "read-header/nan": 'ok {data:buf("hello"),stat:{}}',
    "read-header/own-__proto__": 'ok {data:buf("hello"),stat:{__proto__:{a:1},size:5}}',
    "read-header/forms": 'ok {data:buf("hello"),stat:{size:"5",mtime_ns:null,ino:true,mode:[1],dev:{a:1}}}',
    "read-header/refusal-changed":
      'AgentError changed | x | 412 | {error:"changed",message:"x",stat:{size:5,mtime_ns:1764000000123456789n,ino:9007199254740993n}}',
  },
  list: {
    "list-end/done/absent": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/null": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/str":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/numstr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/emptystr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/int":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/neg":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/zero": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/float":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/true":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/false": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/big":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/negbig":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/arr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/arr1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/done/obj": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-end/done/obj1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/absent":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/null":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/str":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/numstr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/emptystr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/int":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/neg":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/zero":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/float":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/true":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/false":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/big":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/negbig":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/arr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/arr1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/truncated/obj":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/truncated/obj1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:true,errors:0}',
    "list-end/errors/absent":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/null":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/str": "ErreurPython ValueError | invalid literal for int() with base 10: 'abc'",
    "list-end/errors/numstr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:7}',
    "list-end/errors/emptystr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/int":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:7}',
    "list-end/errors/neg":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:-3}',
    "list-end/errors/zero":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:1}',
    "list-end/errors/float":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:1}',
    "list-end/errors/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:7}',
    "list-end/errors/true":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:1}',
    "list-end/errors/false":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/big":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:9007199254740992}',
    "list-end/errors/negbig":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:-9007199254740992}',
    "list-end/errors/arr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/arr1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'list'",
    "list-end/errors/obj":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/errors/obj1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'dict'",
    "list-end/count/absent":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/null":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/str":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/numstr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/emptystr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/int":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/neg":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/zero":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/float":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/true":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/false":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/big":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/negbig":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/arr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/arr1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/obj":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-end/count/obj1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/path/absent": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/null": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/str": 'ok {entries:[{path:"abc",kind:"file",size:1}],truncated:false,errors:0}',
    "list-entry/path/numstr": 'ok {entries:[{path:"7",kind:"file",size:1}],truncated:false,errors:0}',
    "list-entry/path/emptystr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/int": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/neg": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/zero": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/one": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/float": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/intfloat": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/true": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/false": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/big": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/negbig": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/arr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/arr1": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/obj": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/path/obj1": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-entry/kind/absent":
      'ok {entries:[{path:"a",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/null":
      'ok {entries:[{path:"a",kind:null,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/str":
      'ok {entries:[{path:"a",kind:"abc",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/numstr":
      'ok {entries:[{path:"a",kind:"7",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/emptystr":
      'ok {entries:[{path:"a",kind:"",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/int":
      'ok {entries:[{path:"a",kind:7,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/neg":
      'ok {entries:[{path:"a",kind:-3,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/zero":
      'ok {entries:[{path:"a",kind:0,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/one":
      'ok {entries:[{path:"a",kind:1,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/float":
      'ok {entries:[{path:"a",kind:1.5,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/intfloat":
      'ok {entries:[{path:"a",kind:7,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/true":
      'ok {entries:[{path:"a",kind:true,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/false":
      'ok {entries:[{path:"a",kind:false,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/big":
      'ok {entries:[{path:"a",kind:9007199254740993n,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/negbig":
      'ok {entries:[{path:"a",kind:-9007199254740993n,size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/arr":
      'ok {entries:[{path:"a",kind:[],size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/arr1":
      'ok {entries:[{path:"a",kind:[7],size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/obj":
      'ok {entries:[{path:"a",kind:{},size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/kind/obj1":
      'ok {entries:[{path:"a",kind:{a:1},size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/absent":
      'ok {entries:[{path:"a",kind:"file",mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/null":
      'ok {entries:[{path:"a",kind:"file",size:null,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/str":
      'ok {entries:[{path:"a",kind:"file",size:"abc",mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/numstr":
      'ok {entries:[{path:"a",kind:"file",size:"7",mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/emptystr":
      'ok {entries:[{path:"a",kind:"file",size:"",mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/int":
      'ok {entries:[{path:"a",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/neg":
      'ok {entries:[{path:"a",kind:"file",size:-3,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/zero":
      'ok {entries:[{path:"a",kind:"file",size:0,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/float":
      'ok {entries:[{path:"a",kind:"file",size:1.5,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/true":
      'ok {entries:[{path:"a",kind:"file",size:true,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/false":
      'ok {entries:[{path:"a",kind:"file",size:false,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/big":
      'ok {entries:[{path:"a",kind:"file",size:9007199254740993n,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/negbig":
      'ok {entries:[{path:"a",kind:"file",size:-9007199254740993n,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/arr":
      'ok {entries:[{path:"a",kind:"file",size:[],mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/arr1":
      'ok {entries:[{path:"a",kind:"file",size:[7],mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/obj":
      'ok {entries:[{path:"a",kind:"file",size:{},mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/size/obj1":
      'ok {entries:[{path:"a",kind:"file",size:{a:1},mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/absent":
      'ok {entries:[{path:"a",kind:"file",size:1,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/null":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:null,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/str":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:"abc",mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/numstr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:"7",mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/emptystr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:"",mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/int":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:7,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/neg":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:-3,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/zero":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:0,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/float":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1.5,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:7,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/true":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:true,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/false":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:false,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/big":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:9007199254740993n,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/negbig":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:-9007199254740993n,mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/arr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:[],mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/arr1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:[7],mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/obj":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:{},mode:420}],truncated:false,errors:0}',
    "list-entry/mtime_ns/obj1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:{a:1},mode:420}],truncated:false,errors:0}',
    "list-entry/mode/absent":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n}],truncated:false,errors:0}',
    "list-entry/mode/null":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:null}],truncated:false,errors:0}',
    "list-entry/mode/str":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:"abc"}],truncated:false,errors:0}',
    "list-entry/mode/numstr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:"7"}],truncated:false,errors:0}',
    "list-entry/mode/emptystr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:""}],truncated:false,errors:0}',
    "list-entry/mode/int":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:7}],truncated:false,errors:0}',
    "list-entry/mode/neg":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:-3}],truncated:false,errors:0}',
    "list-entry/mode/zero":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:0}],truncated:false,errors:0}',
    "list-entry/mode/one":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:1}],truncated:false,errors:0}',
    "list-entry/mode/float":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:1.5}],truncated:false,errors:0}',
    "list-entry/mode/intfloat":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:7}],truncated:false,errors:0}',
    "list-entry/mode/true":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:true}],truncated:false,errors:0}',
    "list-entry/mode/false":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:false}],truncated:false,errors:0}',
    "list-entry/mode/big":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:9007199254740993n}],truncated:false,errors:0}',
    "list-entry/mode/negbig":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:-9007199254740993n}],truncated:false,errors:0}',
    "list-entry/mode/arr":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:[]}],truncated:false,errors:0}',
    "list-entry/mode/arr1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:[7]}],truncated:false,errors:0}',
    "list-entry/mode/obj":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:{}}],truncated:false,errors:0}',
    "list-entry/mode/obj1":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:{a:1}}],truncated:false,errors:0}',
    "list-path/a/b": 'ok {entries:[{path:"a/b",kind:"file"}],truncated:false,errors:0}',
    "list-path//a": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/../a": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a/../b": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a//b": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a/./b": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list-path/a\\u0000b": 'ok {entries:[{path:"a\\\\u0000b",kind:"file"}],truncated:false,errors:0}',
    "list-path/\u00e9": 'ok {entries:[{path:"\u00e9",kind:"file"}],truncated:false,errors:0}',
    "list/under-a-folder": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list/ticks-and-done-false-forms":
      "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "list/error-line": "AgentError denied | m | 0 | {}",
    "list/no-end": "AgentError bad_response | liste interrompue | 0 | {}",
    "list/too-many-entries": "AgentError bad_response | plus d'entr\u00e9es que demand\u00e9 | 0 | {}",
    "list/line-not-an-object": "AgentError bad_response | ligne NDJSON invalide | 0 | {}",
    "list/line-not-json": "AgentError bad_response | ligne NDJSON invalide | 0 | {}",
    "list/own-__proto__-entry": 'ok {entries:[{path:"a",__proto__:{done:true}}],truncated:false,errors:0}',
    "list/own-constructor-entry": 'ok {entries:[{path:"a",constructor:5}],truncated:false,errors:0}',
    "list/end-with-own-__proto__":
      'ok {entries:[{path:"a",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}],truncated:false,errors:0}',
  },
  grep: {
    "grep-end/done/absent": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/null": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/str":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:"abc",hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/numstr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:"7",hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/emptystr": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/int":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:7,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/neg":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:-3,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/zero": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/one":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:1,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/float":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:1.5,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/intfloat":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:7,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/true":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/false": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/big":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:9007199254740993n,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/negbig":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:-9007199254740993n,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/arr": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/arr1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:[7],hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/done/obj": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep-end/done/obj1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:{a:1},hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/absent":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/null":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:null,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/str":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:"abc",skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/numstr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:"7",skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/emptystr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:"",skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/int":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:7,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/neg":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:-3,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/zero":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:0,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/one":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:1,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/float":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:1.5,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/intfloat":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:7,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/true":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:true,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/false":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/big":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:9007199254740993n,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/negbig":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:-9007199254740993n,skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/arr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:[],skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/arr1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:[7],skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/obj":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:{},skipped_large:0,skipped_binary:0}]',
    "grep-end/hits_truncated/obj1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:{a:1},skipped_large:0,skipped_binary:0}]',
    "grep-end/skipped_large/absent":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_binary:0}]',
    "grep-end/skipped_large/null":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:null,skipped_binary:0}]',
    "grep-end/skipped_large/str":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:"abc",skipped_binary:0}]',
    "grep-end/skipped_large/numstr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:"7",skipped_binary:0}]',
    "grep-end/skipped_large/emptystr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:"",skipped_binary:0}]',
    "grep-end/skipped_large/int":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:7,skipped_binary:0}]',
    "grep-end/skipped_large/neg":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:-3,skipped_binary:0}]',
    "grep-end/skipped_large/zero":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/skipped_large/one":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:1,skipped_binary:0}]',
    "grep-end/skipped_large/float":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:1.5,skipped_binary:0}]',
    "grep-end/skipped_large/intfloat":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:7,skipped_binary:0}]',
    "grep-end/skipped_large/true":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:true,skipped_binary:0}]',
    "grep-end/skipped_large/false":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:false,skipped_binary:0}]',
    "grep-end/skipped_large/big":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:9007199254740993n,skipped_binary:0}]',
    "grep-end/skipped_large/negbig":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:-9007199254740993n,skipped_binary:0}]',
    "grep-end/skipped_large/arr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:[],skipped_binary:0}]',
    "grep-end/skipped_large/arr1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:[7],skipped_binary:0}]',
    "grep-end/skipped_large/obj":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:{},skipped_binary:0}]',
    "grep-end/skipped_large/obj1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:{a:1},skipped_binary:0}]',
    "grep-end/timed_out/absent":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-end/timed_out/null":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:null}]',
    "grep-end/timed_out/str":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:"abc"}]',
    "grep-end/timed_out/numstr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:"7"}]',
    "grep-end/timed_out/emptystr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:""}]',
    "grep-end/timed_out/int":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:7}]',
    "grep-end/timed_out/neg":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:-3}]',
    "grep-end/timed_out/zero":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:0}]',
    "grep-end/timed_out/one":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:1}]',
    "grep-end/timed_out/float":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:1.5}]',
    "grep-end/timed_out/intfloat":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:7}]',
    "grep-end/timed_out/true":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:true}]',
    "grep-end/timed_out/false":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:false}]',
    "grep-end/timed_out/big":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:9007199254740993n}]',
    "grep-end/timed_out/negbig":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:-9007199254740993n}]',
    "grep-end/timed_out/arr":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:[]}]',
    "grep-end/timed_out/arr1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:[7]}]',
    "grep-end/timed_out/obj":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:{}}]',
    "grep-end/timed_out/obj1":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0,timed_out:{a:1}}]',
    "grep-hit/file/absent": "ok [[],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]",
    "grep-hit/file/null": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/int": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/neg": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/zero": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/one": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/float": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/intfloat": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/true": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/false": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/big": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/negbig": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/arr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/arr1": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/obj": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/file/obj1": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "grep-hit/line/absent":
      'ok [[{file:"a",col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/null":
      'ok [[{file:"a",line:null,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/str":
      'ok [[{file:"a",line:"abc",col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/numstr":
      'ok [[{file:"a",line:"7",col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/emptystr":
      'ok [[{file:"a",line:"",col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/int":
      'ok [[{file:"a",line:7,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/neg":
      'ok [[{file:"a",line:-3,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/zero":
      'ok [[{file:"a",line:0,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/one":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/float":
      'ok [[{file:"a",line:1.5,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/intfloat":
      'ok [[{file:"a",line:7,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/true":
      'ok [[{file:"a",line:true,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/false":
      'ok [[{file:"a",line:false,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/big":
      'ok [[{file:"a",line:9007199254740993n,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/negbig":
      'ok [[{file:"a",line:-9007199254740993n,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/arr":
      'ok [[{file:"a",line:[],col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/arr1":
      'ok [[{file:"a",line:[7],col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/obj":
      'ok [[{file:"a",line:{},col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/line/obj1":
      'ok [[{file:"a",line:{a:1},col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/absent":
      'ok [[{file:"a",line:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/null":
      'ok [[{file:"a",line:1,col:null,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/str":
      'ok [[{file:"a",line:1,col:"abc",text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/numstr":
      'ok [[{file:"a",line:1,col:"7",text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/emptystr":
      'ok [[{file:"a",line:1,col:"",text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/int":
      'ok [[{file:"a",line:1,col:7,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/neg":
      'ok [[{file:"a",line:1,col:-3,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/zero":
      'ok [[{file:"a",line:1,col:0,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/one":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/float":
      'ok [[{file:"a",line:1,col:1.5,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/intfloat":
      'ok [[{file:"a",line:1,col:7,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/true":
      'ok [[{file:"a",line:1,col:true,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/false":
      'ok [[{file:"a",line:1,col:false,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/big":
      'ok [[{file:"a",line:1,col:9007199254740993n,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/negbig":
      'ok [[{file:"a",line:1,col:-9007199254740993n,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/arr":
      'ok [[{file:"a",line:1,col:[],text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/arr1":
      'ok [[{file:"a",line:1,col:[7],text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/obj":
      'ok [[{file:"a",line:1,col:{},text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/col/obj1":
      'ok [[{file:"a",line:1,col:{a:1},text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/absent":
      'ok [[{file:"a",line:1,col:1}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/null":
      'ok [[{file:"a",line:1,col:1,text:null}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/str":
      'ok [[{file:"a",line:1,col:1,text:"abc"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/numstr":
      'ok [[{file:"a",line:1,col:1,text:"7"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/emptystr":
      'ok [[{file:"a",line:1,col:1,text:""}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/int":
      'ok [[{file:"a",line:1,col:1,text:7}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/neg":
      'ok [[{file:"a",line:1,col:1,text:-3}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/zero":
      'ok [[{file:"a",line:1,col:1,text:0}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/one":
      'ok [[{file:"a",line:1,col:1,text:1}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/float":
      'ok [[{file:"a",line:1,col:1,text:1.5}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/intfloat":
      'ok [[{file:"a",line:1,col:1,text:7}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/true":
      'ok [[{file:"a",line:1,col:1,text:true}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/false":
      'ok [[{file:"a",line:1,col:1,text:false}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/big":
      'ok [[{file:"a",line:1,col:1,text:9007199254740993n}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/negbig":
      'ok [[{file:"a",line:1,col:1,text:-9007199254740993n}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/arr":
      'ok [[{file:"a",line:1,col:1,text:[]}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/arr1":
      'ok [[{file:"a",line:1,col:1,text:[7]}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/obj":
      'ok [[{file:"a",line:1,col:1,text:{}}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/text/obj1":
      'ok [[{file:"a",line:1,col:1,text:{a:1}}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/absent":
      'ok [[{file:"a",line:1,col:1,text:"x"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/null":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:null}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/str":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:"abc"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/numstr":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:"7"}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/emptystr":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:""}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/int":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:7}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/neg":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:-3}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/zero":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:0}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/one":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:1}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/float":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:1.5}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/intfloat":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:7}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/true":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:true}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/false":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:false}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/big":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:9007199254740993n}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/negbig":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:-9007199254740993n}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/arr":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:[]}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/arr1":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:[7]}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/obj":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:{}}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep-hit/match_start/obj1":
      'ok [[{file:"a",line:1,col:1,text:"x",match_start:{a:1}}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
    "grep/line-without-file-is-ignored":
      "ok [[],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]",
    "grep/too-many-hits": "AgentError bad_response | plus de lignes que demand\u00e9 | 0 | {}",
    "grep/no-end": "AgentError bad_response | recherche interrompue | 0 | {}",
    "grep/own-__proto__-hit":
      'ok [[{file:"a",__proto__:{done:true}}],{done:true,hits_truncated:false,skipped_large:0,skipped_binary:0}]',
  },
  readmany: {
    "readmany-done/done/absent": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/null": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/str": 'ok map("a"=>buf("x"))',
    "readmany-done/done/numstr": 'ok map("a"=>buf("x"))',
    "readmany-done/done/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/int": 'ok map("a"=>buf("x"))',
    "readmany-done/done/neg": 'ok map("a"=>buf("x"))',
    "readmany-done/done/zero": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/one": 'ok map("a"=>buf("x"))',
    "readmany-done/done/float": 'ok map("a"=>buf("x"))',
    "readmany-done/done/intfloat": 'ok map("a"=>buf("x"))',
    "readmany-done/done/true": 'ok map("a"=>buf("x"))',
    "readmany-done/done/false": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/big": 'ok map("a"=>buf("x"))',
    "readmany-done/done/negbig": 'ok map("a"=>buf("x"))',
    "readmany-done/done/arr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/arr1": 'ok map("a"=>buf("x"))',
    "readmany-done/done/obj": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-done/done/obj1": 'ok map("a"=>buf("x"))',
    "readmany-started/started/absent": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/null": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/str": 'ok map("a"=>buf("x"))',
    "readmany-started/started/numstr": 'ok map("a"=>buf("x"))',
    "readmany-started/started/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/int": 'ok map("a"=>buf("x"))',
    "readmany-started/started/neg": 'ok map("a"=>buf("x"))',
    "readmany-started/started/zero": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/one": 'ok map("a"=>buf("x"))',
    "readmany-started/started/float": 'ok map("a"=>buf("x"))',
    "readmany-started/started/intfloat": 'ok map("a"=>buf("x"))',
    "readmany-started/started/true": 'ok map("a"=>buf("x"))',
    "readmany-started/started/false": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/big": 'ok map("a"=>buf("x"))',
    "readmany-started/started/negbig": 'ok map("a"=>buf("x"))',
    "readmany-started/started/arr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/arr1": 'ok map("a"=>buf("x"))',
    "readmany-started/started/obj": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-started/started/obj1": 'ok map("a"=>buf("x"))',
    "readmany-path/path/absent": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/null": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/str": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/numstr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/emptystr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/int": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/neg": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/zero": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/one": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/float": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/intfloat": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/true": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/false": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/big": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/negbig": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/arr": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/arr1": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/obj": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-path/path/obj1": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany-b64/b64/absent": 'ok map("a"=>null)',
    "readmany-b64/b64/null": 'ok map("a"=>null)',
    "readmany-b64/b64/str": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64/b64/numstr": "AgentError bad_response | base64 invalide | 0 | {}",
    "readmany-b64/b64/emptystr": 'ok map("a"=>buf(""))',
    "readmany-b64/b64/int": 'ok map("a"=>null)',
    "readmany-b64/b64/neg": 'ok map("a"=>null)',
    "readmany-b64/b64/zero": 'ok map("a"=>null)',
    "readmany-b64/b64/one": 'ok map("a"=>null)',
    "readmany-b64/b64/float": 'ok map("a"=>null)',
    "readmany-b64/b64/intfloat": 'ok map("a"=>null)',
    "readmany-b64/b64/true": 'ok map("a"=>null)',
    "readmany-b64/b64/false": 'ok map("a"=>null)',
    "readmany-b64/b64/big": 'ok map("a"=>null)',
    "readmany-b64/b64/negbig": 'ok map("a"=>null)',
    "readmany-b64/b64/arr": 'ok map("a"=>null)',
    "readmany-b64/b64/arr1": 'ok map("a"=>null)',
    "readmany-b64/b64/obj": 'ok map("a"=>null)',
    "readmany-b64/b64/obj1": 'ok map("a"=>null)',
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
    "readmany/skip-code": 'ok map("a"=>null,"b"=>null)',
    "readmany/duplicate-path": "AgentError bad_response | fichier non demand\u00e9 | 0 | {}",
    "readmany/no-end": "AgentError bad_response | lecture interrompue | 0 | {}",
  },
  refusal: {
    "refusal/error/absent":
      'AgentError http_412 | modified | 412 | {message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/null":
      'AgentError http_412 | modified | 412 | {error:null,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/str":
      'AgentError abc | modified | 412 | {error:"abc",message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/numstr":
      'AgentError 7 | modified | 412 | {error:"7",message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/emptystr":
      'AgentError http_412 | modified | 412 | {error:"",message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/int":
      'AgentError 7 | modified | 412 | {error:7,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/neg":
      'AgentError -3 | modified | 412 | {error:-3,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/zero":
      'AgentError http_412 | modified | 412 | {error:0,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/one":
      'AgentError 1 | modified | 412 | {error:1,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/float":
      'AgentError 1.5 | modified | 412 | {error:1.5,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/intfloat":
      'AgentError 7 | modified | 412 | {error:7,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/true":
      'AgentError True | modified | 412 | {error:true,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/false":
      'AgentError http_412 | modified | 412 | {error:false,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/big":
      'AgentError 9007199254740993 | modified | 412 | {error:9007199254740993n,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/negbig":
      'AgentError -9007199254740993 | modified | 412 | {error:-9007199254740993n,message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/arr":
      'AgentError http_412 | modified | 412 | {error:[],message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/arr1":
      'AgentError [7] | modified | 412 | {error:[7],message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/obj":
      'AgentError http_412 | modified | 412 | {error:{},message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/error/obj1":
      'AgentError {\'a\': 1} | modified | 412 | {error:{a:1},message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/absent":
      'AgentError changed |  | 412 | {error:"changed",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/null":
      'AgentError changed |  | 412 | {error:"changed",message:null,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/str":
      'AgentError changed | abc | 412 | {error:"changed",message:"abc",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/numstr":
      'AgentError changed | 7 | 412 | {error:"changed",message:"7",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/emptystr":
      'AgentError changed |  | 412 | {error:"changed",message:"",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/int":
      'AgentError changed | 7 | 412 | {error:"changed",message:7,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/neg":
      'AgentError changed | -3 | 412 | {error:"changed",message:-3,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/zero":
      'AgentError changed |  | 412 | {error:"changed",message:0,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/one":
      'AgentError changed | 1 | 412 | {error:"changed",message:1,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/float":
      'AgentError changed | 1.5 | 412 | {error:"changed",message:1.5,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/intfloat":
      'AgentError changed | 7 | 412 | {error:"changed",message:7,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/true":
      'AgentError changed | True | 412 | {error:"changed",message:true,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/false":
      'AgentError changed |  | 412 | {error:"changed",message:false,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/big":
      'AgentError changed | 9007199254740993 | 412 | {error:"changed",message:9007199254740993n,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/negbig":
      'AgentError changed | -9007199254740993 | 412 | {error:"changed",message:-9007199254740993n,mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/arr":
      'AgentError changed |  | 412 | {error:"changed",message:[],mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/arr1":
      'AgentError changed | [7] | 412 | {error:"changed",message:[7],mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/obj":
      'AgentError changed |  | 412 | {error:"changed",message:{},mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/message/obj1":
      'AgentError changed | {\'a\': 1} | 412 | {error:"changed",message:{a:1},mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/mtime_ns/absent":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",sha256:"ab"}',
    "refusal/mtime_ns/null":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:null,sha256:"ab"}',
    "refusal/mtime_ns/str":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:"abc",sha256:"ab"}',
    "refusal/mtime_ns/numstr":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:"7",sha256:"ab"}',
    "refusal/mtime_ns/emptystr":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:"",sha256:"ab"}',
    "refusal/mtime_ns/int":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:7,sha256:"ab"}',
    "refusal/mtime_ns/neg":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:-3,sha256:"ab"}',
    "refusal/mtime_ns/zero":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:0,sha256:"ab"}',
    "refusal/mtime_ns/one":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:1,sha256:"ab"}',
    "refusal/mtime_ns/float":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:1.5,sha256:"ab"}',
    "refusal/mtime_ns/intfloat":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:7,sha256:"ab"}',
    "refusal/mtime_ns/true":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:true,sha256:"ab"}',
    "refusal/mtime_ns/false":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:false,sha256:"ab"}',
    "refusal/mtime_ns/big":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:9007199254740993n,sha256:"ab"}',
    "refusal/mtime_ns/negbig":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:-9007199254740993n,sha256:"ab"}',
    "refusal/mtime_ns/arr":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:[],sha256:"ab"}',
    "refusal/mtime_ns/arr1":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:[7],sha256:"ab"}',
    "refusal/mtime_ns/obj":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:{},sha256:"ab"}',
    "refusal/mtime_ns/obj1":
      'AgentError changed | modified | 412 | {error:"changed",message:"modified",mtime_ns:{a:1},sha256:"ab"}',
    "refusal/long-error/xxxx100":
      'AgentError xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx | modified | 412 | {error:"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/long-error/__pr9":
      'AgentError __proto__ | modified | 412 | {error:"__proto__",message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/long-error/\u00e9\u00e9\u00e9\u00e970":
      'AgentError \u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9 | modified | 412 | {error:"\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9\u00e9",message:"modified",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/long-message/600":
      'AgentError changed | xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx | 409 | {error:"changed",message:"xxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxxx",mtime_ns:1764000000123456789n,sha256:"ab"}',
    "refusal/body/": "AgentError http_500 |  | 500 | {}",
    "refusal/body/nope": "AgentError http_500 |  | 500 | {}",
    "refusal/body/[1]": "AgentError http_500 |  | 500 | {}",
    "refusal/body/{": "AgentError http_500 |  | 500 | {}",
    "refusal/body/1": "AgentError http_500 |  | 500 | {}",
    "refusal/body/null": "AgentError http_500 |  | 500 | {}",
    "refusal/body-over-64k": "AgentError http_500 |  | 500 | {}",
    "refusal/own-__proto__": 'AgentError e |  | 400 | {error:"e",__proto__:{error:"x"}}',
    "refusal/status-404-no-error": 'AgentError http_404 | m | 404 | {message:"m"}',
    "refusal/job-not-running-data":
      'AgentError job_not_running | fini | 409 | {error:"job_not_running",message:"fini",state:"exited"}',
  },
  raw: {
    "raw/hello/0": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/1": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/2": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/3": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/4": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/5": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/6": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/7": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/8": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/9": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/10": 'ok {agent:"elpis",version:"v-test"}',
    "raw/hello/11": 'ok {agent:"elpis",version:"v-test"}',
    "raw/write/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/write/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/write/2": "ok {__proto__:{x:1},a:1}",
    "raw/write/3": "ok {}",
    "raw/write/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/write/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/append/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/append/2": "ok {__proto__:{x:1},a:1}",
    "raw/append/3": "ok {}",
    "raw/append/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/append/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/fsop-du/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/fsop-du/2": "ok {__proto__:{x:1},a:1}",
    "raw/fsop-du/3": "ok {}",
    "raw/fsop-du/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/fsop-du/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/extract/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/extract/2": "ok {__proto__:{x:1},a:1}",
    "raw/extract/3": "ok {}",
    "raw/extract/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/extract/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/changes-begin/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/changes-begin/2": "ok {__proto__:{x:1},a:1}",
    "raw/changes-begin/3": "ok {}",
    "raw/changes-begin/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/changes-begin/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/jobs-start/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/jobs-start/2": "ok {__proto__:{x:1},a:1}",
    "raw/jobs-start/3": "ok {}",
    "raw/jobs-start/4": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/5": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/6": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/7": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/8": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/9": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/10": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-start/11": "AgentError bad_response | objet JSON attendu | 0 | {}",
    "raw/jobs-kill/0": 'ok {id:"abc",complete:true,files:3,size:1,mtime_ns:1764000000123456789n,x:null}',
    "raw/jobs-kill/1": 'ok {size:1,ino:9007199254740993n,neg:-9007199254740993n,f:0.5,s:"7",b:true}',
    "raw/jobs-kill/2": "ok {__proto__:{x:1},a:1}",
    "raw/jobs-kill/3": "ok {}",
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
    "append-size/size/absent": "ok 0",
    "append-size/size/null": "ok 0",
    "append-size/size/str": "ErreurPython ValueError | invalid literal for int() with base 10: 'abc'",
    "append-size/size/numstr": "ok 7",
    "append-size/size/emptystr": "ok 0",
    "append-size/size/int": "ok 7",
    "append-size/size/neg": "ok -3",
    "append-size/size/zero": "ok 0",
    "append-size/size/one": "ok 1",
    "append-size/size/float": "ok 1",
    "append-size/size/intfloat": "ok 7",
    "append-size/size/true": "ok 1",
    "append-size/size/false": "ok 0",
    "append-size/size/big": "ok 9007199254740992",
    "append-size/size/negbig": "ok -9007199254740992",
    "append-size/size/arr": "ok 0",
    "append-size/size/arr1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'list'",
    "append-size/size/obj": "ok 0",
    "append-size/size/obj1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'dict'",
  },
  clear: {
    "clear/removed/absent": "ok 0",
    "clear/removed/null": "ok 0",
    "clear/removed/str": "ErreurPython ValueError | invalid literal for int() with base 10: 'abc'",
    "clear/removed/numstr": "ok 7",
    "clear/removed/emptystr": "ok 0",
    "clear/removed/int": "ok 7",
    "clear/removed/neg": "ok -3",
    "clear/removed/zero": "ok 0",
    "clear/removed/one": "ok 1",
    "clear/removed/float": "ok 1",
    "clear/removed/intfloat": "ok 7",
    "clear/removed/true": "ok 1",
    "clear/removed/false": "ok 0",
    "clear/removed/big": "ok 9007199254740992",
    "clear/removed/negbig": "ok -9007199254740992",
    "clear/removed/arr": "ok 0",
    "clear/removed/arr1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'list'",
    "clear/removed/obj": "ok 0",
    "clear/removed/obj1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'dict'",
    "clear/failed/absent": "ok 3",
    "clear/failed/null": "ok 3",
    "clear/failed/str": "ok 3",
    "clear/failed/numstr": "ok 3",
    "clear/failed/emptystr": "ok 3",
    "clear/failed/int": "ok 3",
    "clear/failed/neg": "ok 3",
    "clear/failed/zero": "ok 3",
    "clear/failed/one": "ok 3",
    "clear/failed/float": "ok 3",
    "clear/failed/intfloat": "ok 3",
    "clear/failed/true": "ok 3",
    "clear/failed/false": "ok 3",
    "clear/failed/big": "ok 3",
    "clear/failed/negbig": "ok 3",
    "clear/failed/arr": "ok 3",
    "clear/failed/arr1": "ok 3",
    "clear/failed/obj": "ok 3",
    "clear/failed/obj1": "ok 3",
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
    "stat-mtime/mtime_ns/true": "ok 1e-9",
    "stat-mtime/mtime_ns/false": "ok 0",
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
    "stat-mtime/entry-not-object": "ErreurPython AttributeError | 'int' object has no attribute 'get'",
    "stat-mtime/entry-null": "ErreurPython AttributeError | 'NoneType' object has no attribute 'get'",
    "stat-mtime/refusal": "ok null",
  },
  repos: {
    "repos/path/absent": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/null": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/str": "ok []",
    "repos/path/numstr": "ok []",
    "repos/path/emptystr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/int": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/neg": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/zero": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/one": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/float": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/intfloat": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/true": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/false": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/big": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/negbig": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/arr": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/arr1": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/obj": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/path/obj1": "AgentError bad_response | chemin hors de la liste demand\u00e9e | 0 | {}",
    "repos/kind/absent": "ok []",
    "repos/kind/null": "ok []",
    "repos/kind/str": "ok []",
    "repos/kind/numstr": "ok []",
    "repos/kind/emptystr": "ok []",
    "repos/kind/int": "ok []",
    "repos/kind/neg": "ok []",
    "repos/kind/zero": "ok []",
    "repos/kind/one": "ok []",
    "repos/kind/float": "ok []",
    "repos/kind/intfloat": "ok []",
    "repos/kind/true": "ok []",
    "repos/kind/false": "ok []",
    "repos/kind/big": "ok []",
    "repos/kind/negbig": "ok []",
    "repos/kind/arr": "ok []",
    "repos/kind/arr1": "ok []",
    "repos/kind/obj": "ok []",
    "repos/kind/obj1": "ok []",
    "repos/mixed": 'ok ["a","b"]',
  },
  git: {
    "git/returncode/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/str": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/numstr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/emptystr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/int":
      'ok {returncode:7,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/neg":
      'ok {returncode:-3,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/zero":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/one":
      'ok {returncode:1,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/float": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/intfloat":
      'ok {returncode:7,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/true":
      'ok {returncode:1,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/false":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/big":
      'ok {returncode:9007199254740992,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/negbig":
      'ok {returncode:-9007199254740992,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode/arr": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/arr1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/obj": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/returncode/obj1": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/timed_out/absent":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/null":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/str":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/numstr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/emptystr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/int":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/neg":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/zero":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/one":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/float":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/intfloat":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/true":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/false":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/big":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/negbig":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/arr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/arr1":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/timed_out/obj":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/timed_out/obj1":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:true,duration_ms:12}',
    "git/truncated/absent":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/null":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/str":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/numstr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/emptystr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/int":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/neg":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/zero":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/one":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/float":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/intfloat":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/true":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/false":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/big":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/negbig":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/arr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/arr1":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/truncated/obj":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/truncated/obj1":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:false,duration_ms:12}',
    "git/stdout/absent": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/null": "AgentError bad_response | r\u00e9sultat git mal form\u00e9 | 0 | {}",
    "git/stdout/str":
      'ok {returncode:0,stdout:"ab",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/stdout/numstr":
      'ok {returncode:0,stdout:"7",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/stdout/emptystr":
      'ok {returncode:0,stdout:"",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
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
      'ok {returncode:0,stdout:"ou",stderr:"ab",truncated:false,timed_out:false,duration_ms:12}',
    "git/stderr/numstr":
      'ok {returncode:0,stdout:"ou",stderr:"7",truncated:false,timed_out:false,duration_ms:12}',
    "git/stderr/emptystr":
      'ok {returncode:0,stdout:"ou",stderr:"",truncated:false,timed_out:false,duration_ms:12}',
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
    "git/duration_ms/absent":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/null":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/str": "ErreurPython ValueError | invalid literal for int() with base 10: 'abc'",
    "git/duration_ms/numstr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:7}',
    "git/duration_ms/emptystr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/int":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:7}',
    "git/duration_ms/neg":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:-3}',
    "git/duration_ms/zero":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/one":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:1}',
    "git/duration_ms/float":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:1}',
    "git/duration_ms/intfloat":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:7}',
    "git/duration_ms/true":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:1}',
    "git/duration_ms/false":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/big":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:9007199254740992}',
    "git/duration_ms/negbig":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:-9007199254740992}',
    "git/duration_ms/arr":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/arr1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'list'",
    "git/duration_ms/obj":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration_ms/obj1":
      "ErreurPython TypeError | int() argument must be a string, a bytes-like object or a real number, not 'dict'",
    "git/returncode-value/-1":
      'ok {returncode:-1,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode-value/124":
      'ok {returncode:124,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode-value/9007199254740993":
      'ok {returncode:9007199254740992,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode-value/1e3":
      'ok {returncode:1000,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/returncode-value/2.0":
      'ok {returncode:2,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    'git/duration-value/"12"':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    'git/duration-value/" 12 "':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    'git/duration-value/"1_0"':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:10}',
    'git/duration-value/"1.5"': "ErreurPython ValueError | invalid literal for int() with base 10: '1.5'",
    'git/duration-value/"0x1"': "ErreurPython ValueError | invalid literal for int() with base 10: '0x1'",
    'git/duration-value/"+5"':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:5}',
    "git/duration-value/1e3":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:1000}',
    "git/duration-value/-0":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:0}',
    "git/duration-value/9007199254740993":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:9007199254740992}',
    "git/duration-value/1e400": "ErreurPython OverflowError | cannot convert float infinity to integer",
    'git/flags-value/"false"':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:true,duration_ms:12}',
    'git/flags-value/"0"':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:true,duration_ms:12}',
    'git/flags-value/"no"':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:true,duration_ms:12}',
    "git/flags-value/[0]":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:true,duration_ms:12}',
    'git/flags-value/{"a":0}':
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:true,timed_out:true,duration_ms:12}',
    "git/flags-value/0.0":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/flags-value/-0":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/own-__proto__":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
    "git/own-constructor":
      'ok {returncode:0,stdout:"ou",stderr:"er",truncated:false,timed_out:false,duration_ms:12}',
  },
  "changes-end": {
    "changes-end/done/absent": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/null": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/str":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:"abc",total:1,complete:true}]',
    "changes-end/done/numstr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:"7",total:1,complete:true}]',
    "changes-end/done/emptystr": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/int":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:7,total:1,complete:true}]',
    "changes-end/done/neg":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:-3,total:1,complete:true}]',
    "changes-end/done/zero": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/one":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:1,total:1,complete:true}]',
    "changes-end/done/float":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:1.5,total:1,complete:true}]',
    "changes-end/done/intfloat":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:7,total:1,complete:true}]',
    "changes-end/done/true":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:true}]',
    "changes-end/done/false": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/big":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:9007199254740993n,total:1,complete:true}]',
    "changes-end/done/negbig":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:-9007199254740993n,total:1,complete:true}]',
    "changes-end/done/arr": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/arr1":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:[7],total:1,complete:true}]',
    "changes-end/done/obj": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-end/done/obj1":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:{a:1},total:1,complete:true}]',
    "changes-end/total/absent":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,complete:true}]',
    "changes-end/total/null":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:null,complete:true}]',
    "changes-end/total/str":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:"abc",complete:true}]',
    "changes-end/total/numstr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:"7",complete:true}]',
    "changes-end/total/emptystr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:"",complete:true}]',
    "changes-end/total/int":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:7,complete:true}]',
    "changes-end/total/neg":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:-3,complete:true}]',
    "changes-end/total/zero":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:0,complete:true}]',
    "changes-end/total/one":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:true}]',
    "changes-end/total/float":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1.5,complete:true}]',
    "changes-end/total/intfloat":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:7,complete:true}]',
    "changes-end/total/true":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:true,complete:true}]',
    "changes-end/total/false":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:false,complete:true}]',
    "changes-end/total/big":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:9007199254740993n,complete:true}]',
    "changes-end/total/negbig":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:-9007199254740993n,complete:true}]',
    "changes-end/total/arr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:[],complete:true}]',
    "changes-end/total/arr1":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:[7],complete:true}]',
    "changes-end/total/obj":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:{},complete:true}]',
    "changes-end/total/obj1":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:{a:1},complete:true}]',
    "changes-end/complete/absent":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1}]',
    "changes-end/complete/null":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:null}]',
    "changes-end/complete/str":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:"abc"}]',
    "changes-end/complete/numstr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:"7"}]',
    "changes-end/complete/emptystr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:""}]',
    "changes-end/complete/int":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:7}]',
    "changes-end/complete/neg":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:-3}]',
    "changes-end/complete/zero":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:0}]',
    "changes-end/complete/one":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:1}]',
    "changes-end/complete/float":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:1.5}]',
    "changes-end/complete/intfloat":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:7}]',
    "changes-end/complete/true":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:true}]',
    "changes-end/complete/false":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:false}]',
    "changes-end/complete/big":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:9007199254740993n}]',
    "changes-end/complete/negbig":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:-9007199254740993n}]',
    "changes-end/complete/arr":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:[]}]',
    "changes-end/complete/arr1":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:[7]}]',
    "changes-end/complete/obj":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:{}}]',
    "changes-end/complete/obj1":
      'ok [[{path:"a.txt",change:"modified",before:{b64:"eA=="},after:{state:"absent"}}],{done:true,total:1,complete:{a:1}}]',
    "changes-line/path/absent": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/null": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/str":
      'ok [[{path:"abc",change:"modified",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/path/numstr":
      'ok [[{path:"7",change:"modified",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/path/emptystr": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/int": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/neg": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/zero": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/one": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/float": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/intfloat": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/true": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/false": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/big": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/negbig": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/arr": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/arr1": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/obj": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/path/obj1": "AgentError bad_response | chemin de relev\u00e9 invalide | 0 | {}",
    "changes-line/change/absent":
      'ok [[{path:"a.txt",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/null":
      'ok [[{path:"a.txt",change:null,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/str":
      'ok [[{path:"a.txt",change:"abc",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/numstr":
      'ok [[{path:"a.txt",change:"7",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/emptystr":
      'ok [[{path:"a.txt",change:"",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/int":
      'ok [[{path:"a.txt",change:7,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/neg":
      'ok [[{path:"a.txt",change:-3,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/zero":
      'ok [[{path:"a.txt",change:0,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/one":
      'ok [[{path:"a.txt",change:1,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/float":
      'ok [[{path:"a.txt",change:1.5,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/intfloat":
      'ok [[{path:"a.txt",change:7,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/true":
      'ok [[{path:"a.txt",change:true,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/false":
      'ok [[{path:"a.txt",change:false,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/big":
      'ok [[{path:"a.txt",change:9007199254740993n,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/negbig":
      'ok [[{path:"a.txt",change:-9007199254740993n,before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/arr":
      'ok [[{path:"a.txt",change:[],before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/arr1":
      'ok [[{path:"a.txt",change:[7],before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/obj":
      'ok [[{path:"a.txt",change:{},before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/change/obj1":
      'ok [[{path:"a.txt",change:{a:1},before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/absent":
      'ok [[{path:"a.txt",change:"modified",after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/null":
      'ok [[{path:"a.txt",change:"modified",before:null,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/str":
      'ok [[{path:"a.txt",change:"modified",before:"abc",after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/numstr":
      'ok [[{path:"a.txt",change:"modified",before:"7",after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/emptystr":
      'ok [[{path:"a.txt",change:"modified",before:"",after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/int":
      'ok [[{path:"a.txt",change:"modified",before:7,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/neg":
      'ok [[{path:"a.txt",change:"modified",before:-3,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/zero":
      'ok [[{path:"a.txt",change:"modified",before:0,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/one":
      'ok [[{path:"a.txt",change:"modified",before:1,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/float":
      'ok [[{path:"a.txt",change:"modified",before:1.5,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/intfloat":
      'ok [[{path:"a.txt",change:"modified",before:7,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/true":
      'ok [[{path:"a.txt",change:"modified",before:true,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/false":
      'ok [[{path:"a.txt",change:"modified",before:false,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/big":
      'ok [[{path:"a.txt",change:"modified",before:9007199254740993n,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/negbig":
      'ok [[{path:"a.txt",change:"modified",before:-9007199254740993n,after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/arr":
      'ok [[{path:"a.txt",change:"modified",before:[],after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/arr1":
      'ok [[{path:"a.txt",change:"modified",before:[7],after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/obj":
      'ok [[{path:"a.txt",change:"modified",before:{},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/before/obj1":
      'ok [[{path:"a.txt",change:"modified",before:{a:1},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/after/absent":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"}}],{done:true,total:1,complete:true}]',
    "changes-line/after/null":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:null}],{done:true,total:1,complete:true}]',
    "changes-line/after/str":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:"abc"}],{done:true,total:1,complete:true}]',
    "changes-line/after/numstr":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:"7"}],{done:true,total:1,complete:true}]',
    "changes-line/after/emptystr":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:""}],{done:true,total:1,complete:true}]',
    "changes-line/after/int":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:7}],{done:true,total:1,complete:true}]',
    "changes-line/after/neg":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:-3}],{done:true,total:1,complete:true}]',
    "changes-line/after/zero":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:0}],{done:true,total:1,complete:true}]',
    "changes-line/after/one":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:1}],{done:true,total:1,complete:true}]',
    "changes-line/after/float":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:1.5}],{done:true,total:1,complete:true}]',
    "changes-line/after/intfloat":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:7}],{done:true,total:1,complete:true}]',
    "changes-line/after/true":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:true}],{done:true,total:1,complete:true}]',
    "changes-line/after/false":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:false}],{done:true,total:1,complete:true}]',
    "changes-line/after/big":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:9007199254740993n}],{done:true,total:1,complete:true}]',
    "changes-line/after/negbig":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:-9007199254740993n}],{done:true,total:1,complete:true}]',
    "changes-line/after/arr":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:[]}],{done:true,total:1,complete:true}]',
    "changes-line/after/arr1":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:[7]}],{done:true,total:1,complete:true}]',
    "changes-line/after/obj":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{}}],{done:true,total:1,complete:true}]',
    "changes-line/after/obj1":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{a:1}}],{done:true,total:1,complete:true}]',
    "changes-line/kind/absent":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="}}],{done:true,total:1,complete:true}]',
    "changes-line/kind/null":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:null}],{done:true,total:1,complete:true}]',
    "changes-line/kind/str":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:"abc"}],{done:true,total:1,complete:true}]',
    "changes-line/kind/numstr":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:"7"}],{done:true,total:1,complete:true}]',
    "changes-line/kind/emptystr":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:""}],{done:true,total:1,complete:true}]',
    "changes-line/kind/int":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:7}],{done:true,total:1,complete:true}]',
    "changes-line/kind/neg":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:-3}],{done:true,total:1,complete:true}]',
    "changes-line/kind/zero":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:0}],{done:true,total:1,complete:true}]',
    "changes-line/kind/one":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:1}],{done:true,total:1,complete:true}]',
    "changes-line/kind/float":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:1.5}],{done:true,total:1,complete:true}]',
    "changes-line/kind/intfloat":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:7}],{done:true,total:1,complete:true}]',
    "changes-line/kind/true":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:true}],{done:true,total:1,complete:true}]',
    "changes-line/kind/false":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:false}],{done:true,total:1,complete:true}]',
    "changes-line/kind/big":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:9007199254740993n}],{done:true,total:1,complete:true}]',
    "changes-line/kind/negbig":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:-9007199254740993n}],{done:true,total:1,complete:true}]',
    "changes-line/kind/arr":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:[]}],{done:true,total:1,complete:true}]',
    "changes-line/kind/arr1":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:[7]}],{done:true,total:1,complete:true}]',
    "changes-line/kind/obj":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:{}}],{done:true,total:1,complete:true}]',
    "changes-line/kind/obj1":
      'ok [[{path:"a.txt",change:"modified",before:{state:"absent"},after:{b64:"eA=="},kind:{a:1}}],{done:true,total:1,complete:true}]',
    "changes/error-line": "AgentError not_found | expired | 0 | {}",
    "changes/too-many": "AgentError bad_response | plus de fichiers que demand\u00e9 | 0 | {}",
    "changes/no-end": "AgentError bad_response | relev\u00e9 interrompu | 0 | {}",
    "changes/own-__proto__": 'ok [[{path:"a",__proto__:{done:true}}],{done:true,total:1,complete:true}]',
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
    "jobs-status/jobs/arr1": "ok []",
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
    "jobs-list/jobs/arr1": "ok []",
    "jobs-list/jobs/obj": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-list/jobs/obj1": "AgentError bad_response | liste de jobs attendue | 0 | {}",
    "jobs-card/id/absent": "ok []",
    "jobs-card/id/null": "ok []",
    "jobs-card/id/str": "ok []",
    "jobs-card/id/numstr": "ok []",
    "jobs-card/id/emptystr": "ok []",
    "jobs-card/id/int": "ok []",
    "jobs-card/id/neg": "ok []",
    "jobs-card/id/zero": "ok []",
    "jobs-card/id/one": "ok []",
    "jobs-card/id/float": "ok []",
    "jobs-card/id/intfloat": "ok []",
    "jobs-card/id/true": "ok []",
    "jobs-card/id/false": "ok []",
    "jobs-card/id/big": "ok []",
    "jobs-card/id/negbig": "ok []",
    "jobs-card/id/arr": "ok []",
    "jobs-card/id/arr1": "ok []",
    "jobs-card/id/obj": "ok []",
    "jobs-card/id/obj1": "ok []",
    "jobs-card/state/absent": 'ok [{id:"j-0000000a",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/null":
      'ok [{id:"j-0000000a",state:null,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/str":
      'ok [{id:"j-0000000a",state:"abc",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/numstr":
      'ok [{id:"j-0000000a",state:"7",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/emptystr":
      'ok [{id:"j-0000000a",state:"",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/int": 'ok [{id:"j-0000000a",state:7,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/neg": 'ok [{id:"j-0000000a",state:-3,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/zero": 'ok [{id:"j-0000000a",state:0,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/one": 'ok [{id:"j-0000000a",state:1,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/float":
      'ok [{id:"j-0000000a",state:1.5,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/intfloat":
      'ok [{id:"j-0000000a",state:7,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/true":
      'ok [{id:"j-0000000a",state:true,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/false":
      'ok [{id:"j-0000000a",state:false,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/big":
      'ok [{id:"j-0000000a",state:9007199254740993n,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/negbig":
      'ok [{id:"j-0000000a",state:-9007199254740993n,pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/arr": 'ok [{id:"j-0000000a",state:[],pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/arr1": 'ok [{id:"j-0000000a",state:[7],pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/obj": 'ok [{id:"j-0000000a",state:{},pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/state/obj1":
      'ok [{id:"j-0000000a",state:{a:1},pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/absent": 'ok [{id:"j-0000000a",state:"running",alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/null":
      'ok [{id:"j-0000000a",state:"running",pid:null,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/str":
      'ok [{id:"j-0000000a",state:"running",pid:"abc",alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/numstr":
      'ok [{id:"j-0000000a",state:"running",pid:"7",alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/emptystr":
      'ok [{id:"j-0000000a",state:"running",pid:"",alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/int":
      'ok [{id:"j-0000000a",state:"running",pid:7,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/neg":
      'ok [{id:"j-0000000a",state:"running",pid:-3,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/zero":
      'ok [{id:"j-0000000a",state:"running",pid:0,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/one":
      'ok [{id:"j-0000000a",state:"running",pid:1,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/float":
      'ok [{id:"j-0000000a",state:"running",pid:1.5,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/intfloat":
      'ok [{id:"j-0000000a",state:"running",pid:7,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/true":
      'ok [{id:"j-0000000a",state:"running",pid:true,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/false":
      'ok [{id:"j-0000000a",state:"running",pid:false,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/big":
      'ok [{id:"j-0000000a",state:"running",pid:9007199254740993n,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/negbig":
      'ok [{id:"j-0000000a",state:"running",pid:-9007199254740993n,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/arr":
      'ok [{id:"j-0000000a",state:"running",pid:[],alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/arr1":
      'ok [{id:"j-0000000a",state:"running",pid:[7],alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/obj":
      'ok [{id:"j-0000000a",state:"running",pid:{},alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/pid/obj1":
      'ok [{id:"j-0000000a",state:"running",pid:{a:1},alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/absent": 'ok [{id:"j-0000000a",state:"running",pid:42,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/null":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:null,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/str":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:"abc",runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/numstr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:"7",runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/emptystr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:"",runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/int":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:7,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/neg":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:-3,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/zero":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:0,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/one":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:1,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/float":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:1.5,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/intfloat":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:7,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/true":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/false":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:false,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/big":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:9007199254740993n,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/negbig":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:-9007199254740993n,runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/arr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:[],runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/arr1":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:[7],runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/obj":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:{},runtime_s:1.5,exit_code:null}]',
    "jobs-card/alive/obj1":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:{a:1},runtime_s:1.5,exit_code:null}]',
    "jobs-card/runtime_s/absent": 'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,exit_code:null}]',
    "jobs-card/runtime_s/null":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:null,exit_code:null}]',
    "jobs-card/runtime_s/str":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:"abc",exit_code:null}]',
    "jobs-card/runtime_s/numstr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:"7",exit_code:null}]',
    "jobs-card/runtime_s/emptystr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:"",exit_code:null}]',
    "jobs-card/runtime_s/int":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:7,exit_code:null}]',
    "jobs-card/runtime_s/neg":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:-3,exit_code:null}]',
    "jobs-card/runtime_s/zero":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:0,exit_code:null}]',
    "jobs-card/runtime_s/one":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1,exit_code:null}]',
    "jobs-card/runtime_s/float":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/runtime_s/intfloat":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:7,exit_code:null}]',
    "jobs-card/runtime_s/true":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:true,exit_code:null}]',
    "jobs-card/runtime_s/false":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:false,exit_code:null}]',
    "jobs-card/runtime_s/big":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:9007199254740993n,exit_code:null}]',
    "jobs-card/runtime_s/negbig":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:-9007199254740993n,exit_code:null}]',
    "jobs-card/runtime_s/arr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:[],exit_code:null}]',
    "jobs-card/runtime_s/arr1":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:[7],exit_code:null}]',
    "jobs-card/runtime_s/obj":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:{},exit_code:null}]',
    "jobs-card/runtime_s/obj1":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:{a:1},exit_code:null}]',
    "jobs-card/exit_code/absent": 'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5}]',
    "jobs-card/exit_code/null":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs-card/exit_code/str":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:"abc"}]',
    "jobs-card/exit_code/numstr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:"7"}]',
    "jobs-card/exit_code/emptystr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:""}]',
    "jobs-card/exit_code/int":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:7}]',
    "jobs-card/exit_code/neg":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:-3}]',
    "jobs-card/exit_code/zero":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:0}]',
    "jobs-card/exit_code/one":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:1}]',
    "jobs-card/exit_code/float":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:1.5}]',
    "jobs-card/exit_code/intfloat":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:7}]',
    "jobs-card/exit_code/true":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:true}]',
    "jobs-card/exit_code/false":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:false}]',
    "jobs-card/exit_code/big":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:9007199254740993n}]',
    "jobs-card/exit_code/negbig":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:-9007199254740993n}]',
    "jobs-card/exit_code/arr":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:[]}]',
    "jobs-card/exit_code/arr1":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:[7]}]',
    "jobs-card/exit_code/obj":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:{}}]',
    "jobs-card/exit_code/obj1":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:{a:1}}]',
    "jobs-id/j-0000000a": 'ok [{id:"j-0000000a"}]',
    "jobs-id/j-0000000A": "ok []",
    "jobs-id/j-0000000": "ok []",
    "jobs-id/j-00000000a": "ok []",
    "jobs-id/j-0000000g": "ok []",
    "jobs-id/ j-0000000a": "ok []",
    "jobs-id/j-0000000a\\n": "ok []",
    "jobs-id/J-0000000a": "ok []",
    "jobs/elements-not-objects":
      'ok [{id:"j-0000000a",state:"running",pid:42,alive:true,runtime_s:1.5,exit_code:null}]',
    "jobs/card-own-__proto__": 'ok [{id:"j-0000000a",__proto__:{id:"x"}}]',
  },
  "jobs-watch": {
    "watch-end/done/absent": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/null": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/str":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/numstr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/emptystr": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/neg":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/zero": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/float":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/true":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/false": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/negbig":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/arr": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/arr1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/done/obj": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-end/done/obj1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/last_seq/absent": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/null": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/str": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/numstr": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/emptystr": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:7,running:1,reset:false}}',
    "watch-end/last_seq/neg": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/zero":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:0,running:1,reset:false}}',
    "watch-end/last_seq/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:1,running:1,reset:false}}',
    "watch-end/last_seq/float": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:7,running:1,reset:false}}',
    "watch-end/last_seq/true": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/false": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:9007199254740992,running:1,reset:false}}',
    "watch-end/last_seq/negbig": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/arr": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/arr1": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/obj": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/last_seq/obj1": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/absent": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/null": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/str": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/numstr": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/emptystr": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:7,reset:false}}',
    "watch-end/running/neg":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:-3,reset:false}}',
    "watch-end/running/zero":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:0,reset:false}}',
    "watch-end/running/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/running/float": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:7,reset:false}}',
    "watch-end/running/true": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/false": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:9007199254740992,reset:false}}',
    "watch-end/running/negbig":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:-9007199254740992,reset:false}}',
    "watch-end/running/arr": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/arr1": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/obj": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/running/obj1": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-end/reset/absent":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/null":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/str":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/numstr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/emptystr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/neg":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/zero":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/float":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/true":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:true}}',
    "watch-end/reset/false":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/negbig":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/arr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/arr1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/obj":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-end/reset/obj1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/seq/absent": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/null": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/str": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/numstr": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/emptystr":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/int":
      'ok {events:[{seq:7,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/seq/neg": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/zero": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/one":
      'ok {events:[{seq:1,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/seq/float": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/intfloat":
      'ok {events:[{seq:7,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/seq/true": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/false": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/big":
      'ok {events:[{seq:9007199254740992,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/seq/negbig": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/arr": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/arr1": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/obj": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/seq/obj1": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/absent":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/null": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/str": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/numstr":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/emptystr":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/int": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/neg": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/zero": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/one": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/float":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/intfloat":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/true": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/false":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/big": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/negbig":
      "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/arr": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/arr1": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/obj": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/job_id/obj1": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-event/trigger/absent":
      'ok {events:[{seq:3,job_id:"j-0000000a",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/null":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:null,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/str":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"abc",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/numstr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"7",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/emptystr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:7,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/neg":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:-3,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/zero":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:0,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:1,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/float":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:1.5,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:7,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/true":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:true,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/false":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:false,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:9007199254740993n,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/negbig":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:-9007199254740993n,state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/arr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:[],state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/arr1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:[7],state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/obj":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:{},state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/trigger/obj1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:{a:1},state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/absent":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/null":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:null,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/str":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"abc",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/numstr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"7",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/emptystr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:7,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/neg":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:-3,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/zero":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:0,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:1,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/float":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:1.5,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:7,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/true":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:true,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/false":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:false,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:9007199254740993n,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/negbig":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:-9007199254740993n,exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/arr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:[],exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/arr1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:[7],exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/obj":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:{},exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/state/obj1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:{a:1},exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/absent":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited"}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/null":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:null}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/str":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:"abc"}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/numstr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:"7"}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/emptystr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:""}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/int":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:7}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/neg":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:-3}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/zero":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/one":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:1}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/float":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:1.5}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/intfloat":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:7}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/true":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:true}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/false":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:false}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/big":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:9007199254740993n}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/negbig":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:-9007199254740993n}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/arr":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:[]}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/arr1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:[7]}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/obj":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:{}}],done:{last_seq:4,running:1,reset:false}}',
    "watch-event/exit_code/obj1":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:{a:1}}],done:{last_seq:4,running:1,reset:false}}',
    "watch-job-id/j-0000000a":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-job-id/j-zzzzzzzz": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-job-id/j-0000000": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-job-id/J-0000000A": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-seq/0": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-seq/-1": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-seq/9007199254740993":
      'ok {events:[{seq:9007199254740992,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-seq/3.0":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0}],done:{last_seq:4,running:1,reset:false}}',
    "watch-seq/3.5": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-seq/true": "AgentError bad_response | \u00e9v\u00e9nement de job mal form\u00e9 | 0 | {}",
    "watch-last-seq/0": "ok {events:[],done:{last_seq:0,running:1,reset:false}}",
    "watch-last-seq/-1": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-last-seq/9007199254740993":
      "ok {events:[],done:{last_seq:9007199254740992,running:1,reset:false}}",
    "watch-last-seq/4.0": "ok {events:[],done:{last_seq:4,running:1,reset:false}}",
    "watch-last-seq/4.5": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch-last-seq/true": "AgentError bad_response | bilan de veille mal form\u00e9 | 0 | {}",
    "watch/error-line": "AgentError internal | m | 0 | {}",
    "watch/no-end": "AgentError bad_response | veille interrompue | 0 | {}",
    "watch/event-own-__proto__":
      'ok {events:[{seq:3,job_id:"j-0000000a",trigger:"exit",state:"exited",exit_code:0,x:{__proto__:{seq:9}}}],done:{last_seq:4,running:1,reset:false}}',
  },
  archive: {
    "archive-start/start/absent": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/null": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/str":
      'ok {debut:{start:"abc",files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/numstr":
      'ok {debut:{start:"7",files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/emptystr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/int":
      'ok {debut:{start:7,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/neg":
      'ok {debut:{start:-3,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/zero": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/one":
      'ok {debut:{start:1,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/float":
      'ok {debut:{start:1.5,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/intfloat":
      'ok {debut:{start:7,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/true":
      'ok {debut:{start:true,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/false": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/big":
      'ok {debut:{start:9007199254740993n,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/negbig":
      'ok {debut:{start:-9007199254740993n,files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/arr": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/arr1":
      'ok {debut:{start:[7],files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-start/start/obj": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive-start/start/obj1":
      'ok {debut:{start:{a:1},files:1},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/entry/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/entry/null": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"abc",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/entry/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"7",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/entry/emptystr": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/int": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/neg": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/zero": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/one": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/float": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/intfloat": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/true": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/false": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/big": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/negbig": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/arr": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/arr1": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/obj": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/entry/obj1": "AgentError bad_response | nom d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/absent": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/null": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/str": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/numstr": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/emptystr": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/int": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/neg": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/zero": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/one": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/float": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/intfloat": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/true": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/false": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/big": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/negbig": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/arr": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/arr1": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/obj": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/kind/obj1": "AgentError bad_response | genre d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/absent":
      "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive-entry/size/null": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/str": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/numstr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/emptystr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/size/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/zero": "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive-entry/size/one": "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive-entry/size/float": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/size/true": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/false": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/big": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/negbig": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/arr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/arr1": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/obj": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/size/obj1": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:0,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/null": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/str": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/numstr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/emptystr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:7,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:-3,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:0,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:1,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/float": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:7,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/true": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/false": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:9007199254740993n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:-9007199254740993n,mode:420},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mtime_ns/arr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/arr1": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/obj": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mtime_ns/obj1": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:0},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mode/null": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/str": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/numstr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/emptystr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:7},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mode/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:0},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mode/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:1},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mode/float": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:7},buf("abc")],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-entry/mode/true": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/false": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/big": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/negbig": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/arr": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/arr1": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/obj": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-entry/mode/obj1": "AgentError bad_response | valeur d'entr\u00e9e invalide | 0 | {}",
    "archive-end/done/absent": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/null": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/emptystr": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/zero": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/float":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/true":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/false": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/arr": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/arr1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/done/obj": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-end/done/obj1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/null":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/emptystr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:7,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/float":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:7,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/true":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/false":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:9007199254740993n,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/arr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/arr1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/obj":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/files/obj1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/null":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/emptystr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:7,bytes:3,omitted:0}}',
    "archive-end/dirs/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:1,bytes:3,omitted:0}}',
    "archive-end/dirs/float":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:7,bytes:3,omitted:0}}',
    "archive-end/dirs/true":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/false":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:9007199254740993n,bytes:3,omitted:0}}',
    "archive-end/dirs/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/arr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/arr1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/obj":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/dirs/obj1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/bytes/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/null":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/emptystr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:7,omitted:0}}',
    "archive-end/bytes/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:1,omitted:0}}',
    "archive-end/bytes/float":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:7,omitted:0}}',
    "archive-end/bytes/true":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/false":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:9007199254740993n,omitted:0}}',
    "archive-end/bytes/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/arr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/arr1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/obj":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/bytes/obj1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}}',
    "archive-end/truncated/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/null":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/emptystr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/float":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/true":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:true,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/false":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/arr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/arr1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/obj":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/truncated/obj1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/absent":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/null":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/str":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/numstr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/emptystr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/int":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:7}}',
    "archive-end/omitted/neg":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/zero":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/one":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:1}}',
    "archive-end/omitted/float":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/intfloat":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:7}}',
    "archive-end/omitted/true":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/false":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/big":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:9007199254740993n}}',
    "archive-end/omitted/negbig":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/arr":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/arr1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/obj":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/omitted/obj1":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive-end/skipped/absent":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/null":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/str":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/numstr":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/emptystr":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/int":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/neg":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/zero":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/one":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/float":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/intfloat":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/true":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/false":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/big":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/negbig":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/arr":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/arr1":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/obj":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-end/skipped/obj1":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}",
    "archive-error/error/absent": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive-error/error/null": "AgentError None | m | 0 | {}",
    "archive-error/error/str": "AgentError abc | m | 0 | {}",
    "archive-error/error/numstr": "AgentError 7 | m | 0 | {}",
    "archive-error/error/emptystr": "AgentError  | m | 0 | {}",
    "archive-error/error/int": "AgentError 7 | m | 0 | {}",
    "archive-error/error/neg": "AgentError -3 | m | 0 | {}",
    "archive-error/error/zero": "AgentError 0 | m | 0 | {}",
    "archive-error/error/one": "AgentError 1 | m | 0 | {}",
    "archive-error/error/float": "AgentError 1.5 | m | 0 | {}",
    "archive-error/error/intfloat": "AgentError 7 | m | 0 | {}",
    "archive-error/error/true": "AgentError True | m | 0 | {}",
    "archive-error/error/false": "AgentError False | m | 0 | {}",
    "archive-error/error/big": "AgentError 9007199254740993 | m | 0 | {}",
    "archive-error/error/negbig": "AgentError -9007199254740993 | m | 0 | {}",
    "archive-error/error/arr": "AgentError [] | m | 0 | {}",
    "archive-error/error/arr1": "AgentError [7] | m | 0 | {}",
    "archive-error/error/obj": "AgentError {} | m | 0 | {}",
    "archive-error/error/obj1": "AgentError {'a': 1} | m | 0 | {}",
    "archive-error/message/absent": "AgentError too_large |  | 0 | {}",
    "archive-error/message/null": "AgentError too_large |  | 0 | {}",
    "archive-error/message/str": "AgentError too_large | abc | 0 | {}",
    "archive-error/message/numstr": "AgentError too_large | 7 | 0 | {}",
    "archive-error/message/emptystr": "AgentError too_large |  | 0 | {}",
    "archive-error/message/int": "AgentError too_large | 7 | 0 | {}",
    "archive-error/message/neg": "AgentError too_large | -3 | 0 | {}",
    "archive-error/message/zero": "AgentError too_large |  | 0 | {}",
    "archive-error/message/one": "AgentError too_large | 1 | 0 | {}",
    "archive-error/message/float": "AgentError too_large | 1.5 | 0 | {}",
    "archive-error/message/intfloat": "AgentError too_large | 7 | 0 | {}",
    "archive-error/message/true": "AgentError too_large | True | 0 | {}",
    "archive-error/message/false": "AgentError too_large |  | 0 | {}",
    "archive-error/message/big": "AgentError too_large | 9007199254740993 | 0 | {}",
    "archive-error/message/negbig": "AgentError too_large | -9007199254740993 | 0 | {}",
    "archive-error/message/arr": "AgentError too_large |  | 0 | {}",
    "archive-error/message/arr1": "AgentError too_large | [7] | 0 | {}",
    "archive-error/message/obj": "AgentError too_large |  | 0 | {}",
    "archive-error/message/obj1": "AgentError too_large | {'a': 1} | 0 | {}",
    "archive/start-missing-frame": "AgentError bad_response | d\u00e9but d'archive attendu | 0 | {}",
    "archive/more-bytes-than-announced":
      "AgentError bad_response | plus d'octets que la taille annonc\u00e9e | 0 | {}",
    "archive/progress-and-incomplete-frames":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[{progress:true,files:1,dirs:0,bytes:1,current:"a"},{incomplete:"a",code:"changed",bytes:1}],fin:{done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive/interrupted": "AgentError bad_response | archive interrompue | 0 | {}",
    "archive/skipped-items":
      'ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[{path:"",error:""},{path:"5",error:""},{path:"pppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppp",error:"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"},{path:"[\'a\']",error:"True"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}}',
    "archive/bad-trame-kind": "AgentError bad_response | trame invalide | 0 | {}",
    "archive/own-__proto__-end":
      "ok {debut:{start:true,files:1,dirs:0,bytes:3,truncated:false},vus:[],fin:{done:true,skipped:[],truncated:false,files:0,dirs:0,bytes:0,omitted:0}}",
  },
  direct: {
    "entry/entry/absent": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/null": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/str": 'ok {entry:"abc",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "entry/entry/numstr": 'ok {entry:"7",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "entry/entry/emptystr": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/int": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/neg": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/zero": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/one": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/float": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/intfloat": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/true": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/false": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/big": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/negbig": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/arr": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/arr1": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/obj": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/entry/obj1": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/kind/absent": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/null": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/str": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/numstr": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/emptystr": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/int": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/neg": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/zero": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/one": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/float": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/intfloat": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/true": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/false": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/big": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/negbig": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/arr": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/arr1": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/obj": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/kind/obj1": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry/size/absent": 'ok {entry:"a.txt",kind:"file",size:0,mtime_ns:1764000000123456789n,mode:420}',
    "entry/size/null": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/str": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/numstr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/emptystr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/int": 'ok {entry:"a.txt",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420}',
    "entry/size/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/zero": 'ok {entry:"a.txt",kind:"file",size:0,mtime_ns:1764000000123456789n,mode:420}',
    "entry/size/one": 'ok {entry:"a.txt",kind:"file",size:1,mtime_ns:1764000000123456789n,mode:420}',
    "entry/size/float": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/intfloat": 'ok {entry:"a.txt",kind:"file",size:7,mtime_ns:1764000000123456789n,mode:420}',
    "entry/size/true": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/false": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/big": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/negbig": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/arr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/arr1": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/obj": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/size/obj1": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/absent": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:0,mode:420}',
    "entry/mtime_ns/null": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/str": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/numstr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/emptystr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/int": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:7,mode:420}',
    "entry/mtime_ns/neg": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:-3,mode:420}',
    "entry/mtime_ns/zero": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:0,mode:420}',
    "entry/mtime_ns/one": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1,mode:420}',
    "entry/mtime_ns/float": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/intfloat": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:7,mode:420}',
    "entry/mtime_ns/true": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/false": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/big": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:9007199254740993n,mode:420}',
    "entry/mtime_ns/negbig": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:-9007199254740993n,mode:420}',
    "entry/mtime_ns/arr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/arr1": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/obj": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mtime_ns/obj1": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/absent": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:0}',
    "entry/mode/null": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/str": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/numstr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/emptystr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/int": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:7}',
    "entry/mode/neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/zero": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:0}',
    "entry/mode/one": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:1}',
    "entry/mode/float": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/intfloat": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:7}',
    "entry/mode/true": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/false": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/big": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/negbig": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/arr": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/arr1": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/obj": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/mode/obj1": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-name/a1": 'ok {entry:"a",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "entry-name/a/b3": 'ok {entry:"a/b",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "entry-name//a2": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/../a4": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a/../b6": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a//b4": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/0": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-name/a\\u0008":
      'ok {entry:"a\\\\u0000b",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "entry-name/\u00e9\u00e9\u00e9\u00e9\u00e9\u00e92049":
      "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry-kind/dir": 'ok {entry:"a.txt",kind:"dir",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "entry-kind/link": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry-kind/other": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry-kind/File": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry-kind/missing": "AgentError bad_response | genre d'entr\u00e9e invalide",
    "entry-limit/size-at-limit":
      'ok {entry:"a.txt",kind:"file",size:100,mtime_ns:1764000000123456789n,mode:420}',
    "entry-limit/size-over-limit": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-no-limit-big": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-no-limit-2^50":
      'ok {entry:"a.txt",kind:"file",size:1125899906842624,mtime_ns:1764000000123456789n,mode:420}',
    "entry-limit/size-huge": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/size-over-2^100": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mode-7777": 'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:4095}',
    "entry-limit/mode-over": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry-limit/mode-neg": "AgentError bad_response | valeur d'entr\u00e9e invalide",
    "entry/own-__proto__": "AgentError bad_response | nom d'entr\u00e9e invalide",
    "entry/extra-keys-dropped":
      'ok {entry:"a.txt",kind:"file",size:3,mtime_ns:1764000000123456789n,mode:420}',
    "bilan/done/absent":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/null":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/str":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/numstr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/emptystr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/int":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/neg":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/zero":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/one":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/float":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/intfloat":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/true":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/false":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/big":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/negbig":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/arr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/arr1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/obj":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/done/obj1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/files/absent":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/null":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/str":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/numstr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/emptystr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/int":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:7,dirs:0,bytes:3,omitted:0}',
    "bilan/files/neg":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/zero":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/one":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/files/float":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/intfloat":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:7,dirs:0,bytes:3,omitted:0}',
    "bilan/files/true":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/false":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/big":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:9007199254740993n,dirs:0,bytes:3,omitted:0}',
    "bilan/files/negbig":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/arr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/arr1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/obj":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/files/obj1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:0,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/absent":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/null":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/str":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/numstr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/emptystr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/int":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:7,bytes:3,omitted:0}',
    "bilan/dirs/neg":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/zero":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/one":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:1,bytes:3,omitted:0}',
    "bilan/dirs/float":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/intfloat":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:7,bytes:3,omitted:0}',
    "bilan/dirs/true":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/false":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/big":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:9007199254740993n,bytes:3,omitted:0}',
    "bilan/dirs/negbig":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/arr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/arr1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/obj":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/dirs/obj1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/bytes/absent":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/null":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/str":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/numstr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/emptystr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/int":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:7,omitted:0}',
    "bilan/bytes/neg":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/zero":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/one":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:1,omitted:0}',
    "bilan/bytes/float":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/intfloat":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:7,omitted:0}',
    "bilan/bytes/true":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/false":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/big":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:9007199254740993n,omitted:0}',
    "bilan/bytes/negbig":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/arr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/arr1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/obj":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/bytes/obj1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:0,omitted:0}',
    "bilan/truncated/absent":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/null":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/str":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/numstr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/emptystr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/int":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/neg":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/zero":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/one":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/float":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/intfloat":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/true":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:true,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/false":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/big":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/negbig":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/arr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/arr1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/obj":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/truncated/obj1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/absent":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/null":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/str":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/numstr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/emptystr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/int":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:7}',
    "bilan/omitted/neg":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/zero":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/one":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:1}',
    "bilan/omitted/float":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/intfloat":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:7}',
    "bilan/omitted/true":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/false":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/big":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:9007199254740993n}',
    "bilan/omitted/negbig":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/arr":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/arr1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/obj":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/omitted/obj1":
      'ok {done:true,skipped:[{path:"p",error:"changed"}],truncated:false,files:1,dirs:0,bytes:3,omitted:0}',
    "bilan/skipped/absent": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/null": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/str": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/numstr": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/emptystr": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/int": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/neg": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/zero": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/one": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/float": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/intfloat": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/true": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/false": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/big": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/negbig": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/arr": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/arr1": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/obj": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/skipped/obj1": "ok {done:true,skipped:[],truncated:false,files:1,dirs:0,bytes:3,omitted:0}",
    "bilan/own-__proto__": "ok {done:true,skipped:[],truncated:false,files:0,dirs:0,bytes:0,omitted:0}",
    "bilan/1001-skipped": "ok 1000",
    "bilan/skipped-text-bounds":
      'ok [{path:"pppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppppp",error:"eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"},{path:"",error:""},{path:"x",error:"1.5"},{path:"",error:""}]',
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

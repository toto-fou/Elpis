// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/characterization-readers.test.ts — how the package reads its environment variables, the `_meta` of a call, token claims, delegation grants, introspection replies and error overrides; one table per source, form to outcome. */
import type { Dict } from "@elpis/common";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { JetonAcces } from "../src/contexte";
import { jetonDelegue, VerificateurJetons } from "../src/jetons";
import { famillesCachees } from "../src/portee";
import { ClientBrut, outilsGit, outilsMemoire, outilsTodo } from "./aides";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const setEnv = (name: string, value: string | undefined): void => {
  vi.stubEnv(name, value);
};
const loadBoite = async (): Promise<typeof import("../src/boite")> => {
  vi.resetModules();
  return import("../src/boite");
};

describe("environment variables", () => {
  /** Length kept by `clipText` of a long text, which is the text budget. */
  const keptLength = (clip: (t: string, n?: number | null) => string): number =>
    clip("x".repeat(30_000)).indexOf("\n…[");

  const TEXT_BUDGET: [string | undefined, number][] = [
    [undefined, 6000],
    ["", 6000],
    ["  ", 6000],
    ["1500", 1500],
    [" 1500 ", 1500],
    ["+1500", 1500],
    ["0", 1],
    ["-4", 1],
    ["abc", 6000],
    ["12.5", 6000],
    ["1_500", 1500],
  ];
  it.each(TEXT_BUDGET)("TOOL_TEXT_BUDGET %j", async (value, expected) => {
    setEnv("TOOL_TEXT_BUDGET", value);
    const { clipText } = await loadBoite();
    expect(keptLength((t) => clipText(t))).toBe(expected);
  });

  const HEARTBEAT: [string | undefined, number][] = [
    [undefined, 15],
    ["", 0],
    ["  ", 15],
    ["30", 30],
    [" 2.5 ", 2.5],
    ["0", 0],
    ["-5", -5],
    ["1e1", 10],
    ["abc", 15],
    ["nan", Number.NaN],
    ["inf", Number.POSITIVE_INFINITY],
    ["1_5", 15],
  ];
  it.each(HEARTBEAT)("ELPIS_TOOL_HEARTBEAT_S %j", async (value, expected) => {
    setEnv("ELPIS_TOOL_HEARTBEAT_S", value);
    const { HEARTBEAT_S } = await loadBoite();
    expect(HEARTBEAT_S).toBe(expected);
  });

  const PAGE_SIZE: [string | undefined, number][] = [
    [undefined, 100],
    ["", 100],
    ["2", 2],
    [" 2 ", 2],
    ["0", 1],
    ["-3", 1],
    ["abc", 100],
    ["2.5", 100],
  ];
  it.each(PAGE_SIZE)("LOCAL_MCP_LIST_PAGE_SIZE %j", async (value, expected) => {
    setEnv("LOCAL_MCP_LIST_PAGE_SIZE", value);
    vi.resetModules();
    const { ServeurOutils: Server } = await import("../src/serveur");
    const { ouvrirEnMemoire: open } = await import("../src/memoire");
    const s = new Server({ version: "9.9.9", limiteDebit: null, limiteConcurrence: null });
    s.enregistrerFamille("todo", outilsTodo([]));
    s.enregistrerFamille("memory", outilsMemoire());
    s.enregistrerFamille("git", outilsGit());
    const c = await open(s);
    try {
      const b = new ClientBrut(c.transport);
      await b.demarrer();
      await b.initialiser();
      const tools = ((await b.requete("tools/list"))["result"] as Dict)["tools"] as Dict[];
      expect(tools.length).toBe(Math.min(expected, 12));
    } finally {
      await c.fermer();
    }
  });
});

const meta = (value: unknown): Parameters<Awaited<typeof import("../src/boite")>["readMetaField"]>[0] => ({
  meta: { f: value },
});

describe("readMetaField", () => {
  const FORMS: [string, unknown, string | null][] = [
    ["text", "abc", "abc"],
    ["padded text", " abc ", " abc "],
    ["empty text", "", null],
    ["blank text", " ", " "],
    ["null", null, null],
    ["integer", 5, "5"],
    ["zero", 0, null],
    ["true", true, "True"],
    ["false", false, null],
    ["list", ["a"], "['a']"],
    ["empty list", [], null],
    ["object", { a: 1 }, "{'a': 1}"],
  ];
  it.each(FORMS)("%s", async (_label, value, expected) => {
    const { readMetaField } = await loadBoite();
    expect(readMetaField(meta(value), "f")).toBe(expected);
  });
  it("absent field, absent meta, own and inherited names", async () => {
    const { readMetaField } = await loadBoite();
    expect(readMetaField({ meta: {} }, "f")).toBeNull();
    expect(readMetaField({ meta: null }, "f")).toBeNull();
    expect(readMetaField(null, "f")).toBeNull();
    expect(readMetaField({ meta: {} }, "constructor")).toBeNull();
    expect(readMetaField({ meta: {} }, "__proto__")).toBeNull();
  });
});

const access = (claims: Dict, clientId = "cid"): JetonAcces => ({
  token: "t",
  client_id: clientId,
  scopes: [],
  expires_at: null,
  claims,
});

describe("tokenIdentity", () => {
  const FORMS: [string, Dict, string | null][] = [
    ["client token", { username: "alice", trusted_meta: false }, "alice"],
    ["service token", { trusted_meta: true }, null],
    ["service token with a name", { username: "alice", trusted_meta: true }, null],
    ["no name: the client id", { trusted_meta: false }, "cid"],
    ["empty name: the client id", { username: "", trusted_meta: false }, "cid"],
    ["claims empty", {}, "cid"],
    ["trusted_meta as a text", { username: "alice", trusted_meta: "yes" }, null],
    ["trusted_meta as a number", { username: "alice", trusted_meta: 1 }, null],
    ["trusted_meta as the text false", { username: "alice", trusted_meta: "false" }, null],
    ["trusted_meta as null", { username: "alice", trusted_meta: null }, "alice"],
    ["trusted_meta as zero", { username: "alice", trusted_meta: 0 }, "alice"],
    ["name as a number", { username: 5 }, "5"],
    ["name as a list", { username: ["a"] }, "['a']"],
    ["name as null", { username: null }, "cid"],
  ];
  it.each(FORMS)("%s", async (_label, claims, expected) => {
    const { tokenIdentity } = await loadBoite();
    const { avecJeton: withToken } = await import("../src/contexte");
    expect(withToken(access(claims), () => tokenIdentity())).toBe(expected);
  });
  it("no token", async () => {
    const { tokenIdentity } = await loadBoite();
    expect(tokenIdentity()).toBeNull();
  });
});

describe("famillesCachees", () => {
  const hidden = (claims: Dict): string[] => [...famillesCachees(claims, null)].sort();
  const ALL = hidden({ client_kind: "tools" });
  const without = (...kept: string[]): string[] => ALL.filter((f) => !kept.includes(f));

  const FORMS: [string, Dict, string[]][] = [
    ["no families", {}, []],
    ["list of two", { families: ["git", "fs"] }, without("git", "fs")],
    ["empty list", { families: [] }, []],
    ["empty list, delegated", { families: [], delegated: true }, ALL],
    ["empty list, delegated as a text", { families: [], delegated: "yes" }, ALL],
    ["empty list, delegated as one", { families: [], delegated: 1 }, ALL],
    ["empty list, delegated as the text false", { families: [], delegated: "false" }, ALL],
    ["empty list, delegated as zero", { families: [], delegated: 0 }, []],
    ["tools kind without families", { client_kind: "tools" }, ALL],
    ["tools kind, list", { client_kind: "tools", families: ["git"] }, without("git")],
    ["tools kind, empty list", { client_kind: "tools", families: [] }, ALL],
    ["text instead of a list", { families: "git" }, []],
    ["text instead of a list, tools kind", { families: "git", client_kind: "tools" }, ALL],
    ["numbers in the list", { families: [5, "git"] }, without("git")],
    ["null in the list", { families: [null, "git"] }, without("git")],
    ["object instead of a list", { families: { git: 1 } }, []],
  ];
  it.each(FORMS)("%s", (_label, claims, expected) => {
    expect(hidden(claims)).toEqual(expected);
  });
});

describe("jetonDelegue", () => {
  const read = (grant: Dict): Dict => ({ ...jetonDelegue("dlg_x", grant) }) as unknown as Dict;
  const FORMS: [string, Dict, { client_id: string; claims: Dict }][] = [
    [
      "complete",
      { sub: "alice", uid: 3, kind: "tools", families: ["git"] },
      {
        client_id: "tools:alice",
        claims: { username: "alice", client_kind: "tools", user_id: 3, families: ["git"] },
      },
    ],
    [
      "other kind",
      { sub: "carl", uid: 4, kind: "oauth", families: [] },
      {
        client_id: "oauth:carl",
        claims: { username: "carl", client_kind: "oauth", user_id: 4, families: [] },
      },
    ],
    [
      "absent fields",
      { sub: "dan" },
      { client_id: ":dan", claims: { username: "dan", client_kind: "", user_id: 0, families: [] } },
    ],
    [
      "null sub",
      { sub: null, uid: 0, kind: "tools" },
      { client_id: "tools:", claims: { username: "", client_kind: "tools", user_id: 0, families: [] } },
    ],
    [
      "uid as text",
      { sub: "eve", uid: "7", kind: "tools", families: [] },
      { client_id: "tools:eve", claims: { username: "eve", client_kind: "tools", user_id: 7, families: [] } },
    ],
    [
      "uid unreadable",
      { sub: "eve", uid: "x", kind: "tools", families: [] },
      { client_id: "tools:eve", claims: { username: "eve", client_kind: "tools", user_id: 0, families: [] } },
    ],
    [
      "uid as a fraction",
      { sub: "eve", uid: 2.7, kind: "tools", families: [] },
      { client_id: "tools:eve", claims: { username: "eve", client_kind: "tools", user_id: 2, families: [] } },
    ],
    [
      "families null",
      { sub: "eve", uid: 1, kind: "tools", families: null },
      { client_id: "tools:eve", claims: { username: "eve", client_kind: "tools", user_id: 1, families: [] } },
    ],
    [
      "families as text",
      { sub: "eve", uid: 1, kind: "tools", families: "git" },
      { client_id: "tools:eve", claims: { username: "eve", client_kind: "tools", user_id: 1, families: [] } },
    ],
    [
      "families with numbers",
      { sub: "eve", uid: 1, kind: "tools", families: [5, "git"] },
      {
        client_id: "tools:eve",
        claims: { username: "eve", client_kind: "tools", user_id: 1, families: ["5", "git"] },
      },
    ],
    [
      "sub as a number",
      { sub: 5, uid: 1, kind: "tools", families: [] },
      { client_id: "tools:5", claims: { username: "5", client_kind: "tools", user_id: 1, families: [] } },
    ],
  ];
  it.each(FORMS)("%s", (_label, grant, expected) => {
    const token = read(grant);
    expect(token["client_id"]).toBe(expected.client_id);
    expect(token["claims"]).toMatchObject({
      ...expected.claims,
      trusted_meta: false,
      delegated: true,
      scopes: ["local-tools"],
    });
  });
});

describe("introspection reply of a remote host", () => {
  const verify = async (reply: unknown): Promise<JetonAcces | null> => {
    const v = new VerificateurJetons({
      table: new Map(),
      introspection: { actif: true, introspectToken: () => Promise.resolve(reply as { username: unknown }) },
    });
    return v.verifier("ept_remote");
  };
  const FORMS: [string, unknown, { client_id: string; families: unknown } | null][] = [
    [
      "complete",
      { username: "carl", kind: "tools", families: ["git"] },
      { client_id: "tools:carl", families: ["git"] },
    ],
    ["no families", { username: "carl", kind: "tools" }, { client_id: "tools:carl", families: [] }],
    [
      "families null",
      { username: "carl", kind: "tools", families: null },
      { client_id: "tools:carl", families: [] },
    ],
    [
      "families as text",
      { username: "carl", kind: "tools", families: "git" },
      { client_id: "tools:carl", families: [] },
    ],
    [
      "families with a number",
      { username: "carl", kind: "tools", families: [5] },
      { client_id: "tools:carl", families: ["5"] },
    ],
    ["other kind", { username: "carl", kind: "vision" }, null],
    ["no kind", { username: "carl" }, null],
    ["kind as a number", { username: "carl", kind: 5 }, null],
    ["kind as the text tools in a list", { username: "carl", kind: ["tools"] }, null],
    ["empty name", { username: " ", kind: "tools" }, null],
    ["name as a number", { username: 5, kind: "tools" }, null],
    ["reply is null", null, null],
    ["reply is a text", "carl", null],
  ];
  it.each(FORMS)("%s", async (_label, reply, expected) => {
    const token = await verify(reply);
    if (expected === null) expect(token).toBeNull();
    else {
      expect(token?.client_id).toBe(expected.client_id);
      expect(token?.claims["families"]).toEqual(expected.families);
    }
  });
});

describe("the service token of a table", () => {
  const FORMS: [string, unknown, boolean][] = [
    ["true", true, true],
    ["false", false, false],
    ["absent", undefined, false],
    ["one", 1, true],
    ["zero", 0, false],
    ["text yes", "yes", true],
    ["text false", "false", true],
    ["empty text", "", false],
    ["null", null, false],
    ["empty list", [], false],
    ["object", { a: 1 }, true],
  ];
  it.each(FORMS)("trusted_meta %s", async (_label, value, trusted) => {
    const claims: Dict = { client_id: "elpis-app", scopes: ["local-tools"] };
    if (value !== undefined) claims["trusted_meta"] = value;
    const table = new Map<string, Dict>([["tok-service", claims]]);
    const { delegationToken } = await import("@elpis/mcp");
    const v = new VerificateurJetons({ table, maintenant: () => 1_000_000 });
    const grant = delegationToken({ username: "alice", kind: "tools" }, "tok-service", { now: 1_000_000 });
    expect((await v.verifier(grant)) !== null).toBe(trusted);
  });
});

describe("error text overrides", () => {
  const FORMS: [string, unknown, { message: string; fix?: string }][] = [
    ["both texts", { message: "M", fix: "F" }, { message: "M", fix: "F" }],
    ["message only", { message: "M" }, { message: "M" }],
    ["empty message", { message: "", fix: "F" }, { message: "orig", fix: "F" }],
    ["message as a number", { message: 5 }, { message: 5 as unknown as string }],
    ["message as true", { message: true }, { message: true as unknown as string }],
    ["fix as a list", { fix: ["a"] }, { message: "orig", fix: ["a"] as unknown as string }],
    ["not an object", "text", { message: "orig" }],
    ["null", null, { message: "orig" }],
    ["list", [1], { message: "orig" }],
  ];
  it.each(FORMS)("%s", async (_label, override, expected) => {
    const { brancherSurchargesErreurs, err } = await loadBoite();
    brancherSurchargesErreurs(() => override);
    try {
      const e = err("some_code", "orig");
      expect(e["message"]).toBe(expected.message);
      expect(e["fix"]).toEqual(expected.fix);
    } finally {
      brancherSurchargesErreurs(null);
    }
  });
  it("fix and next_action of the call", async () => {
    const { err } = await loadBoite();
    const FIX: [unknown, unknown][] = [
      ["do this", "do this"],
      ["", undefined],
      [null, undefined],
      [undefined, undefined],
    ];
    for (const [fix, expected] of FIX) {
      const e = err("c", "m", { fix: fix as string, next_action: fix as string });
      expect(e["fix"], JSON.stringify(fix)).toBe(expected);
      expect(e["next_action"], JSON.stringify(fix)).toBe(expected);
    }
  });
});

describe("clipText", () => {
  const FORMS: [string, unknown, string][] = [
    ["short text", "abc", "abc"],
    ["null", null, ""],
    ["undefined", undefined, ""],
    ["number", 5, "5"],
    ["true", true, "True"],
    ["list", [1], "[1]"],
  ];
  it.each(FORMS)("%s", async (_label, value, expected) => {
    const { clipText } = await loadBoite();
    expect(clipText(value)).toBe(expected);
  });
});

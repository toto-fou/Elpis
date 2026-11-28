// SPDX-License-Identifier: MIT
/** packages/mcp-tools/test/characterization-readers.test.ts — how the package reads its environment variables, the `_meta` of a call, token claims, delegation grants, introspection replies and error overrides; one table per source, form to outcome. */
import type { Dict } from "@elpis/common";
import type * as Boite from "../src/boite";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { JetonAcces } from "../src/contexte";
import { jetonDelegue, VerificateurJetons } from "../src/jetons";
import type { IdentiteJeton } from "../src/jetons";
import { delegatedGrantSchema, parseTokenClaims } from "../src/token-claims-schema";
import type { TokenClaims } from "../src/token-claims-schema";
import { famillesCachees } from "../src/portee";
import { ClientBrut, outilsGit, outilsMemoire, outilsTodo } from "./aides";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const setEnv = (name: string, value: string | undefined): void => {
  vi.stubEnv(name, value);
};
const loadBoite = async (): Promise<typeof Boite> => {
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
    ["1_500", 6000],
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
    ["nan", 15],
    ["inf", 15],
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

const meta = (value: unknown): Parameters<typeof Boite.readMetaField>[0] => ({
  meta: { f: value },
});

describe("readMetaField", () => {
  const FORMS: [string, unknown, string | null][] = [
    ["text", "abc", "abc"],
    ["padded text", " abc ", " abc "],
    ["empty text", "", null],
    ["blank text", " ", " "],
    ["null", null, null],
    ["integer", 5, null],
    ["zero", 0, null],
    ["true", true, null],
    ["false", false, null],
    ["list", ["a"], null],
    ["empty list", [], null],
    ["object", { a: 1 }, null],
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

const access = (claims: TokenClaims, clientId = "cid"): JetonAcces => ({
  token: "t",
  client_id: clientId,
  scopes: [],
  expires_at: null,
  claims,
});

describe("tokenIdentity", () => {
  const FORMS: [string, TokenClaims, string | null][] = [
    ["client token", { username: "alice", trusted_meta: false }, "alice"],
    ["service token", { trusted_meta: true }, null],
    ["service token with a name", { username: "alice", trusted_meta: true }, null],
    ["no name: the client id", { trusted_meta: false }, "cid"],
    ["empty name: the client id", { username: "", trusted_meta: false }, "cid"],
    ["claims empty", {}, "cid"],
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
  it.each([
    ["trusted_meta as a text", { username: "alice", trusted_meta: "yes" }],
    ["trusted_meta as a number", { username: "alice", trusted_meta: 1 }],
    ["trusted_meta as null", { username: "alice", trusted_meta: null }],
    ["name as a number", { username: 5 }],
    ["name as a list", { username: ["a"] }],
    ["name as null", { username: null }],
  ])("claims of another type are refused: %s", (_label, claims) => {
    expect(() => parseTokenClaims(claims)).toThrow("token claims unreadable");
  });
});

describe("famillesCachees", () => {
  const hidden = (claims: TokenClaims): string[] => [...famillesCachees(claims, null)].sort();
  const ALL = hidden({ client_kind: "tools" });
  const without = (...kept: string[]): string[] => ALL.filter((f) => !kept.includes(f));

  const FORMS: [string, TokenClaims, string[]][] = [
    ["no families", {}, []],
    ["list of two", { families: ["git", "fs"] }, without("git", "fs")],
    ["empty list", { families: [] }, []],
    ["empty list, delegated", { families: [], delegated: true }, ALL],
    ["empty list, not delegated", { families: [], delegated: false }, []],
    ["tools kind without families", { client_kind: "tools" }, ALL],
    ["tools kind, list", { client_kind: "tools", families: ["git"] }, without("git")],
    ["tools kind, empty list", { client_kind: "tools", families: [] }, ALL],
  ];
  it.each(FORMS)("%s", (_label, claims, expected) => {
    expect(hidden(claims)).toEqual(expected);
  });
  it.each([
    ["delegated as a text", { families: [], delegated: "yes" }],
    ["delegated as one", { families: [], delegated: 1 }],
    ["text instead of a list", { families: "git" }],
    ["numbers in the list", { families: [5, "git"] }],
    ["null in the list", { families: [null, "git"] }],
    ["object instead of a list", { families: { git: 1 } }],
  ])("claims of another type are refused: %s", (_label, claims) => {
    expect(() => parseTokenClaims(claims)).toThrow("token claims unreadable");
  });
});

type DelegatedGrantInput = Parameters<typeof jetonDelegue>[1];

describe("jetonDelegue", () => {
  const FORMS: [string, DelegatedGrantInput, { client_id: string; claims: Dict }][] = [
    [
      "tools kind",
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
      "empty kind",
      { sub: "dan", uid: 0, kind: "", families: [] },
      { client_id: ":dan", claims: { username: "dan", client_kind: "", user_id: 0, families: [] } },
    ],
  ];
  it.each(FORMS)("%s", (_label, grant, expected) => {
    const token = jetonDelegue("dlg_x", grant);
    expect(token.client_id).toBe(expected.client_id);
    expect(token.claims).toEqual({
      ...expected.claims,
      trusted_meta: false,
      delegated: true,
      scopes: ["local-tools"],
    });
  });
  it.each([
    ["absent fields", { sub: "dan" }],
    ["null sub", { sub: null, uid: 0, kind: "tools", families: [] }],
    ["uid as text", { sub: "eve", uid: "7", kind: "tools", families: [] }],
    ["uid as a fraction", { sub: "eve", uid: 2.7, kind: "tools", families: [] }],
    ["families null", { sub: "eve", uid: 1, kind: "tools", families: null }],
    ["families as text", { sub: "eve", uid: 1, kind: "tools", families: "git" }],
    ["families with a number", { sub: "eve", uid: 1, kind: "tools", families: [5, "git"] }],
    ["sub as a number", { sub: 5, uid: 1, kind: "tools", families: [] }],
  ])("a grant that is not what delegationToken signs is refused: %s", (_label, grant) => {
    expect(delegatedGrantSchema.safeParse(grant).success).toBe(false);
  });
});

describe("introspection reply of a remote host", () => {
  const verify = async (reply: IdentiteJeton | null): Promise<JetonAcces | null> => {
    const v = new VerificateurJetons({
      table: new Map(),
      introspection: { actif: true, introspectToken: () => Promise.resolve(reply) },
    });
    return v.verifier("ept_remote");
  };
  const FORMS: [string, IdentiteJeton | null, { client_id: string; families: string[] } | null][] = [
    [
      "complete",
      { username: "carl", kind: "tools", families: ["git"] },
      { client_id: "tools:carl", families: ["git"] },
    ],
    [
      "no families",
      { username: "carl", kind: "tools", families: [] },
      { client_id: "tools:carl", families: [] },
    ],
    ["other kind", { username: "carl", kind: "vision", families: [] }, null],
    ["no kind", { username: "carl", kind: "", families: [] }, null],
    ["blank name", { username: " ", kind: "tools", families: [] }, null],
    ["no reply", null, null],
  ];
  it.each(FORMS)("%s", async (_label, reply, expected) => {
    const token = await verify(reply);
    if (expected === null) expect(token).toBeNull();
    else {
      expect(token?.client_id).toBe(expected.client_id);
      expect(token?.claims.families).toEqual(expected.families);
    }
  });
});

describe("the service token of a table", () => {
  const FORMS: [string, boolean | undefined, boolean][] = [
    ["true", true, true],
    ["false", false, false],
    ["absent", undefined, false],
  ];
  it.each(FORMS)("trusted_meta %s", async (_label, value, trusted) => {
    const claims: TokenClaims = { client_id: "elpis-app", scopes: ["local-tools"] };
    if (value !== undefined) claims.trusted_meta = value;
    const table = new Map<string, TokenClaims>([["tok-service", claims]]);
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
    ["message as a number", { message: 5 }, { message: "orig" }],
    ["message as true", { message: true }, { message: "orig" }],
    ["fix as a list", { fix: ["a"] }, { message: "orig" }],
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
  it("short text is kept as it is", async () => {
    const { clipText } = await loadBoite();
    expect(clipText("abc")).toBe("abc");
    expect(clipText("")).toBe("");
  });
});

// SPDX-License-Identifier: MIT
/** packages/mcp/test/characterization-leftovers.test.ts — how the package reads a delegated client, a call's `_meta` username, a shared server's public id, the handshake variable and a non-Error failure; one table per source, form to outcome. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { delegationToken, messageErreur, sharedId, verifyDelegation } from "../src";
import { utilisateurDuMeta } from "../src/pool";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

const KEY = "service-token-0123456789";
const NOW = 1_000_000;

describe("delegationToken", () => {
  const read = (client: Parameters<typeof delegationToken>[0]): unknown => {
    const claims = verifyDelegation(delegationToken(client, KEY, { now: NOW }), KEY, { now: NOW });
    return claims === null
      ? null
      : { sub: claims["sub"], uid: claims["uid"], kind: claims["kind"], families: claims["families"] };
  };
  const FORMS: [string, Parameters<typeof delegationToken>[0], unknown][] = [
    [
      "complete",
      { username: "alice", user_id: 3, kind: "tools", families: ["git", "fs"] },
      { sub: "alice", uid: 3, kind: "tools", families: ["git", "fs"] },
    ],
    ["username only", { username: "alice" }, { sub: "alice", uid: 0, kind: "", families: [] }],
    ["empty username", { username: "" }, null],
    ["blank username", { username: "  " }, null],
    ["no username", {}, null],
    ["user id zero", { username: "a", user_id: 0 }, { sub: "a", uid: 0, kind: "", families: [] }],
    ["user id text", { username: "a", user_id: "7" }, { sub: "a", uid: 7, kind: "", families: [] }],
    ["user id fraction", { username: "a", user_id: 2.7 }, { sub: "a", uid: 2, kind: "", families: [] }],
    ["user id null", { username: "a", user_id: null }, { sub: "a", uid: 0, kind: "", families: [] }],
    ["families null", { username: "a", families: null }, { sub: "a", uid: 0, kind: "", families: [] }],
    [
      "families with a number",
      { username: "a", families: [5, "git"] },
      { sub: "a", uid: 0, kind: "", families: ["5", "git"] },
    ],
    ["empty families", { username: "a", families: [] }, { sub: "a", uid: 0, kind: "", families: [] }],
  ];
  it.each(FORMS)("%s", (_label, client, expected) => {
    expect(read(client)).toEqual(expected);
  });
  it("a number as the username is its text", () => {
    expect(read({ username: 5 as unknown as string })).toEqual({ sub: "5", uid: 0, kind: "", families: [] });
  });
  it("a user id that is not a number is refused when signing", () => {
    expect(() => read({ username: "a", user_id: "x" as unknown as number })).toThrow(
      "invalid literal for int()",
    );
  });
  it("families given as text are its characters", () => {
    expect(read({ username: "a", families: "git" as unknown as string[] })).toEqual({
      sub: "a",
      uid: 0,
      kind: "",
      families: ["g", "i", "t"],
    });
  });
  it("families given as an object are its keys", () => {
    expect(read({ username: "a", families: { git: 1 } as unknown as string[] })).toEqual({
      sub: "a",
      uid: 0,
      kind: "",
      families: ["git"],
    });
  });
});

describe("the username of a call's _meta", () => {
  const FORMS: [string, unknown, string | null][] = [
    ["text", "alice", "alice"],
    ["empty", "", null],
    ["blank", " ", " "],
    ["null", null, null],
    ["number", 5, "5"],
    ["zero", 0, null],
    ["true", true, "True"],
    ["list", ["a"], "['a']"],
  ];
  it.each(FORMS)("%s", (_label, value, expected) => {
    expect(utilisateurDuMeta({ username: value })).toBe(expected);
  });
  it("absent meta or field", () => {
    expect(utilisateurDuMeta(null)).toBeNull();
    expect(utilisateurDuMeta(undefined)).toBeNull();
    expect(utilisateurDuMeta({})).toBeNull();
  });
});

describe("sharedId", () => {
  const FORMS: [unknown, number | null][] = [
    ["shared:3", 3],
    ["shared: 3 ", 3],
    ["shared:+3", 3],
    ["shared:-3", -3],
    ["shared:03", 3],
    ["shared:", null],
    ["shared:x", null],
    ["shared:1.5", null],
    ["shared:1_000", 1000],
    ["shared:٣", 3],
    ["shared:99999999999999999999", 1e20],
    ["3", null],
    ["Shared:3", null],
    [3, null],
    [null, null],
    [["shared:3"], null],
  ];
  it.each(FORMS)("%j", (value, expected) => {
    expect(sharedId(value)).toBe(expected);
  });
});

describe("MCP_HANDSHAKE_TIMEOUT_S", () => {
  const FORMS: [string | undefined, number | "throws"][] = [
    [undefined, 30],
    ["45", 45],
    [" 45 ", 45],
    ["2.5", 2.5],
    ["", "throws"],
    ["abc", "throws"],
    ["nan", Number.NaN],
    ["inf", Number.POSITIVE_INFINITY],
    ["1_0", 10],
  ];
  it.each(FORMS)("%j", async (value, expected) => {
    vi.stubEnv("MCP_HANDSHAKE_TIMEOUT_S", value);
    vi.resetModules();
    const load = async (): Promise<number> => (await import("../src/pool")).MCP_HANDSHAKE_TIMEOUT_S;
    if (expected === "throws") await expect(load()).rejects.toThrow();
    else expect(await load()).toBe(expected);
  });
});

describe("messageErreur", () => {
  it("an Error gives its message", () => {
    expect(messageErreur(new Error("boom"))).toBe("boom");
  });
  it("a text gives itself", () => {
    expect(messageErreur("boom")).toBe("boom");
  });
});

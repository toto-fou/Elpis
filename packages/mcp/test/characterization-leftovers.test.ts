// SPDX-License-Identifier: MIT
/** packages/mcp/test/characterization-leftovers.test.ts — how the package reads a delegated client, a call's `_meta` username, a shared server's public id, the handshake variable and a non-Error failure; one table per source, form to outcome. */
import { afterEach, describe, expect, it, vi } from "vitest";

import { delegationToken, messageErreur, sharedId, verifyDelegation } from "../src";
import { metaText } from "../src/pool";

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
    ["empty families", { username: "a", families: [] }, { sub: "a", uid: 0, kind: "", families: [] }],
  ];
  it.each(FORMS)("%s", (_label, client, expected) => {
    expect(read(client)).toEqual(expected);
  });
});

describe("the username of a call's _meta", () => {
  const FORMS: [string, unknown, string | null][] = [
    ["text", "alice", "alice"],
    ["empty", "", null],
    ["blank", " ", " "],
    ["null", null, null],
    ["number", 5, null],
    ["zero", 0, null],
    ["true", true, null],
    ["list", ["a"], null],
  ];
  it.each(FORMS)("%s", (_label, value, expected) => {
    expect(metaText({ username: value }, "username")).toBe(expected);
  });
  it("absent meta or field", () => {
    expect(metaText(null, "username")).toBeNull();
    expect(metaText(undefined, "username")).toBeNull();
    expect(metaText({}, "username")).toBeNull();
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
    ["shared:1_000", null],
    ["shared:٣", null],
    ["shared:99999999999999999999", null],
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
  const FORMS: [string | undefined, number][] = [
    [undefined, 30],
    ["45", 45],
    [" 45 ", 45],
    ["2.5", 2.5],
    ["", 30],
    ["abc", 30],
    ["nan", 30],
    ["inf", 30],
    ["1_0", 30],
  ];
  it.each(FORMS)("%j", async (value, expected) => {
    vi.stubEnv("MCP_HANDSHAKE_TIMEOUT_S", value);
    vi.resetModules();
    const load = async (): Promise<number> => (await import("../src/pool")).MCP_HANDSHAKE_TIMEOUT_S;
    expect(await load()).toBe(expected);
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

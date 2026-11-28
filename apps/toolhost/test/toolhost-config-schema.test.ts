// SPDX-License-Identifier: MIT
/** apps/toolhost/test/toolhost-config-schema.test.ts — `toolhost.json` read key by key: the forms each key accepts, what counts as unset, what is reported unreadable and the value a protection takes then, and a proof over arbitrary content. */
import { describe, expect, it } from "vitest";

import { parseToolhostFile } from "../src/toolhost-config-schema";
import { arbitraryValue, seeded } from "./seeded";

function read(raw: unknown) {
  const file = parseToolhostFile(raw);
  if (file === null) throw new Error("not an object");
  return file;
}

describe("toolhost.json schema", () => {
  it("reads the real forms", () => {
    const file = read({
      bind: { host: "0.0.0.0", port: "8080", transport: "sse", transports: ["http", "sse", 5] },
      token_file: "tok",
      families: ["fs", 7],
      sandbox_dir: "sb",
      db_path: "d.db",
      app_url: "http://c",
      assets: { pw_dir: "/p", desktop_dir: "/d" },
      identity_max_skew_s: " 2 ",
      familles_natives: [],
      mcp_upstream: "http://x",
    });
    expect(file).toEqual({
      host: "0.0.0.0",
      port: 8080,
      transport: "sse",
      transports: ["http", "sse"],
      tokenFile: "tok",
      families: { kind: "list", names: ["fs"], skippedItems: 1 },
      nativeFamiliesDeclared: true,
      sandboxDir: "sb",
      dbPath: "d.db",
      appUrl: "http://c",
      pwDir: "/p",
      desktopDir: "/d",
      identityMaxSkewS: 2,
      upstream: true,
      upstreamSse: false,
      unreadable: [],
    });
  });

  it("absent, null and blank text are unset and never reported", () => {
    for (const unset of [undefined, null, "", "  "]) {
      const file = read({
        bind: { host: unset, port: unset },
        token_file: unset,
        identity_max_skew_s: unset,
      });
      expect([file.host, file.port, file.tokenFile, file.identityMaxSkewS]).toEqual([
        undefined,
        undefined,
        undefined,
        60,
      ]);
      expect(file.unreadable).toEqual([]);
    }
    expect(read({ families: "" }).families).toEqual({ kind: "text", text: "" });
    expect(read({ families: null }).families).toBeUndefined();
  });

  it("a form a key does not accept is reported by its path; a protection then takes its restrictive value", () => {
    const file = read({
      bind: { host: 5, port: "x", transport: [], transports: "http" },
      token_file: true,
      families: 5,
      app_url: {},
      assets: "x",
      identity_max_skew_s: "nan",
      mcp_upstream: 1,
    });
    expect(file.unreadable).toEqual(
      expect.arrayContaining([
        "assets",
        "bind.host",
        "bind.port",
        "bind.transport",
        "bind.transports",
        "token_file",
        "families",
        "app_url",
        "identity_max_skew_s",
        "mcp_upstream",
      ]),
    );
    expect([file.host, file.port, file.transports, file.families, file.upstream]).toEqual([
      "127.0.0.1",
      undefined,
      undefined,
      { kind: "unreadable" },
      false,
    ]);
    expect(file.identityMaxSkewS).toBe(1);
  });

  it("a fraction on an integer key reads as its integer part", () => {
    const file = read({ bind: { port: 80.5 }, identity_max_skew_s: 2.5 });
    expect([file.port, file.identityMaxSkewS]).toEqual([80, 2]);
  });

  it("a content that is not an object is refused", () => {
    for (const raw of [null, [], "x", 5, true]) expect(parseToolhostFile(raw)).toBeNull();
  });

  it("proof: arbitrary content never throws, is not mutated, and gives a typed view or a refusal", () => {
    const random = seeded(2812);
    for (let i = 0; i < 10_000; i++) {
      const raw = arbitraryValue(random);
      const before = JSON.stringify(raw);
      const file = parseToolhostFile(raw);
      expect(JSON.stringify(raw)).toBe(before);
      if (file === null) continue;
      if (file.port !== undefined) expect(Number.isSafeInteger(file.port)).toBe(true);
      expect(Number.isSafeInteger(file.identityMaxSkewS)).toBe(true);
      for (const name of file.transports ?? []) expect(typeof name).toBe("string");
    }
  });
});

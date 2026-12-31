// SPDX-License-Identifier: MIT
/** packages/sandbox/test/protections.test.ts — protections of an open profile (metadata, local network, host): how config.json is read, and where they apply. */
import { describe, expect, it } from "vitest";

import { protectionsDe } from "../src/index";
import type { ProfilReseau } from "../src/index";
import { profilReseauDepuis } from "../src/test";

const open = (extra: Record<string, unknown> = {}): ProfilReseau =>
  profilReseauDepuis({ id: "open", name: "O", mode: "bridge", ...extra }, () => undefined);
const boxes = (v: unknown): boolean[] => {
  const p = open({ block_metadata: v, block_lan: v, block_host: v });
  return [p.block_metadata, p.block_lan, p.block_host];
};

describe("boxes of a profile", () => {
  it.each([[true], [1], ["oui"], [[1]]])("checked (%j): read true", (v) => {
    expect(boxes(v)).toEqual([true, true, true]);
  });

  it.each([[false], [0]])("not checked (%j): read false", (v) => {
    expect(boxes(v)).toEqual([false, false, false]);
  });

  it.each([[null], [undefined]])("not written (%j): checked", (v) => {
    expect(boxes(v)).toEqual([true, true, true]);
  });

  it.each([["false"], ["0"], [" no "]])("written off as a config.json boolean (%j): unchecked", (v) => {
    expect(boxes(v)).toEqual([false, false, false]);
  });

  it.each([[[]], [{}], [2], ["vrai"], [""], [" "], ["\ufefffalse"]])(
    "not a boolean (%j): checked, the restrictive value",
    (v) => {
      expect(boxes(v)).toEqual([true, true, true]);
    },
  );
});

describe("protectionsDe", () => {
  it("fields absent: every one", () => {
    expect(protectionsDe(open())).toEqual(["metadata", "lan", "host"]);
  });

  it("in the order metadata, local network, host, for an open profile only", () => {
    expect(protectionsDe(open({ block_lan: false }))).toEqual(["metadata", "host"]);
    expect(protectionsDe(open({ block_metadata: 0, block_host: false }))).toEqual(["lan"]);
    expect(protectionsDe(open({ block_metadata: 1, block_lan: 1, block_host: 1 }))).toEqual([
      "metadata",
      "lan",
      "host",
    ]);
    for (const mode of ["none", "allowlist_ip"] as const)
      expect(protectionsDe({ mode, block_metadata: true, block_lan: true, block_host: true })).toEqual([]);
  });
});

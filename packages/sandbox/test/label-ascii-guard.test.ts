// SPDX-License-Identifier: MIT
/** packages/sandbox/test/label-ascii-guard.test.ts — a non-ASCII label text is refused, never hashed into a different value. */
import { describe, expect, it } from "vitest";

import { asciiLabelText, etiquetteDomaines, netcfgHash } from "../src/profils";
import type { ProfilReseau } from "../src/profils";

describe("sandbox label ASCII guard", () => {
  it("passes printable ASCII through", () => {
    expect(asciiLabelText('{"a":["1.2.3.4"]}')).toBe('{"a":["1.2.3.4"]}');
  });
  it("refuses non-ASCII and control characters", () => {
    expect(() => asciiLabelText('{"é":[]}')).toThrow(RangeError);
    expect(() => asciiLabelText("a\nb")).toThrow(RangeError);
  });
  it("refuses a non-ASCII domain in the resolved label and in the hash", () => {
    expect(() => etiquetteDomaines({ "bücher.example": ["1.2.3.4"] })).toThrow(RangeError);
    const p = {
      mode: "bridge",
      ips: [],
      domains: ["bücher.example"],
      ports: [],
      dns: [],
    } as unknown as ProfilReseau;
    expect(() => netcfgHash(p)).toThrow(RangeError);
  });
});

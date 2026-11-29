// SPDX-License-Identifier: MIT
/** packages/security/test/ssrf-embedded-ipv4.test.ts — an IPv6 literal that carries an IPv4 (NAT64, IPv4-compatible, 6to4, Teredo) is judged by that IPv4, in both guard modes. */
import { describe, expect, it } from "vitest";

import { blockRemoteUrlReason } from "../src/ssrf";

// host, blocked when only critical addresses count, blocked in the strict mode
const CASES: readonly (readonly [string, boolean, boolean])[] = [
  ["64:ff9b::7f00:1", true, true],
  ["64:ff9b::a9fe:a9fe", true, true],
  ["64:ff9b::a00:1", false, true],
  ["64:ff9b::5db8:d822", false, false],
  ["::7f00:1", true, true],
  ["::a9fe:a9fe", true, true],
  ["::a00:1", false, true],
  ["::5db8:d822", false, false],
  ["2002:7f00:1::1", true, true],
  ["2002:a9fe:a9fe::1", true, true],
  ["2002:5db8:d822::1", false, true],
  ["2001:0:7f00:1::1", true, true],
  ["2001:0:5db8:d822:0:0:80ff:fffe", true, true],
  ["2001:0:5db8:d822:0:0:a247:2ddd", false, true],
];

describe("IPv6 literals carrying an IPv4", () => {
  it.each(CASES)("%s", async (host, criticalBlocked, strictBlocked) => {
    const url = `http://[${host}]/`;
    const options = { allowSchemes: ["http"] };
    const critical = await blockRemoteUrlReason(url, { ...options, criticalOnly: true });
    const strict = await blockRemoteUrlReason(url, options);
    expect([critical !== null, strict !== null]).toEqual([criticalBlocked, strictBlocked]);
  });
});

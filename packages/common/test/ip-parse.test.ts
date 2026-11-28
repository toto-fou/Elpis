// SPDX-License-Identifier: MIT
/** packages/common/test/ip-parse.test.ts — address and network parsing over a seeded corpus of 6,420 IP-like strings (boundaries, wrapped IPv4, zones, numeric and Unicode forms), recorded from CPython 3.13 behaviour. */
import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

import {
  adresseIpOuNul,
  estBoucleIp,
  estGlobaleIp,
  estLienLocalIp,
  estMulticastIp,
  estNonSpecifieeIp,
  estPriveeIp,
  estReserveeIp,
  ipv4Mappee,
  parseNetwork,
  texteIp,
} from "../src/adresse-ip";
import type { AdresseIp } from "../src/adresse-ip";

/** [input, [version, hex value, zone] | null, canonical text ("=" for the input), predicate letters, mapped IPv4, [version, hex network, prefix] | null]. */
type Row = [
  string,
  [number, string, string | null] | null,
  string | null,
  string | null,
  string | null,
  [number, string, number] | null,
];

const ROWS = JSON.parse(
  readFileSync(new URL("./ip-parse.golden.json", import.meta.url), "utf-8"),
) as readonly Row[];

const PREDICATES = [
  estPriveeIp,
  estGlobaleIp,
  estBoucleIp,
  estLienLocalIp,
  estNonSpecifieeIp,
  estMulticastIp,
  estReserveeIp,
];

function prefixLength(mask: bigint): number {
  let n = 0;
  for (let m = mask; m > 0n; m >>= 1n) n += Number(m & 1n);
  return n;
}

/** The row the functions give for `s`. */
function rowOf(s: string): Row {
  const a: AdresseIp | null = adresseIpOuNul(s);
  const r = parseNetwork(s);
  const m = a === null ? null : ipv4Mappee(a);
  const text = a === null ? null : texteIp(a);
  return [
    s,
    a === null ? null : [a.version, a.valeur.toString(16), a.zone],
    text === s ? "=" : text,
    a === null ? null : PREDICATES.map((p, i) => (p(a) ? "PGLKUMR".charAt(i) : "-")).join(""),
    m === null ? null : texteIp(m),
    r === null ? null : [r.version, r.adresse.toString(16), prefixLength(r.masque)],
  ];
}

describe("IP parsing golden", () => {
  it("every input gives the recorded address, text, predicates and network", () => {
    const differences = ROWS.filter((row) => JSON.stringify(rowOf(row[0])) !== JSON.stringify(row)).map(
      (row) => `${JSON.stringify(row)} -> ${JSON.stringify(rowOf(row[0]))}`,
    );
    expect(differences.slice(0, 20)).toEqual([]);
  });

  it("a prefix is read as its digits, however many, within the family's bounds", () => {
    const padded = (n: string): string => `${"0".repeat(5000)}${n}`;
    expect(parseNetwork(`10.1.2.3/${padded("8")}`)).toEqual({
      version: 4,
      adresse: 0x0a000000n,
      masque: 0xff000000n,
    });
    expect(parseNetwork(`fe80::1/${padded("64")}`)?.masque).toBe(((1n << 64n) - 1n) << 64n);
    expect(parseNetwork(`10.1.2.3/${padded("33")}`)).toBeNull();
    expect(parseNetwork(`10.1.2.3/${"9".repeat(5000)}`)).toBeNull();
  });

  it("the corpus holds accepted and refused forms of both families and networks", () => {
    expect(ROWS.length).toBeGreaterThanOrEqual(6000);
    const versions = ROWS.map((r) => r[1]?.[0] ?? 0);
    expect(versions.filter((v) => v === 4).length).toBeGreaterThan(1000);
    expect(versions.filter((v) => v === 6).length).toBeGreaterThan(3000);
    expect(versions.filter((v) => v === 0).length).toBeGreaterThan(2000);
    expect(ROWS.filter((r) => (r[1]?.[2] ?? null) !== null).length).toBeGreaterThan(150);
    expect(ROWS.filter((r) => r[0].includes("/") && r[5] !== null).length).toBeGreaterThan(300);
  });
});

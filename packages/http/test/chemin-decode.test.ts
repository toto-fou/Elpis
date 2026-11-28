// SPDX-License-Identifier: MIT
/** packages/http/test/chemin-decode.test.ts — `cheminDecode` (gates of relay and preview decide on it): 5,000 deterministic paths pinned by digest, literal rows, same as the relay's own formula. */
import { createHash } from "node:crypto";

import { percentDecode } from "@elpis/common";
import type { FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";

import { cheminDecode, decouperCible } from "../src/url";

const requete = (originalUrl: string): FastifyRequest => ({ originalUrl }) as unknown as FastifyRequest;

const FRAGMENTS = [
  "a",
  "b",
  "..",
  ".",
  "%2e",
  "%2E",
  "%2e%2e",
  "%252e",
  "%252e%252e",
  "%2f",
  "%2F",
  "%5c",
  "%00",
  "%0a",
  "%0A",
  "",
  "é",
  "%C3%A9",
  "%c3%a9",
  "%E2%82%AC",
  "%ff",
  "%c3",
  "%",
  "%4",
  "%zz",
  "%25",
  "%2525",
  "+",
  " ",
  "x?y",
  "a#b",
  "%3F",
  "%23",
  "日本",
  "😀",
  "%F0%9F%98%80",
  "%ED%A0%80",
  "%C0%AF",
  "api",
  "terminal",
  "preview",
  "pv",
  "8080",
  "tok-en",
  "a%2fb",
  "a%2Fb%2e%2e",
  "\u0000",
  "~",
  "%7e",
  ";x=1",
  "a b",
];
const PREFIXES = [
  "/",
  "/api/",
  "/api/sandbox/pv/",
  "/api/terminal/",
  "/preview/",
  "//",
  "/a/../",
  "http://h/",
  "https://h:8/x/",
  "x",
];
const SUFFIXES = ["", "?q=1", "?%2e%2e", "#frag", "?a#b", "/", "//", "/?x=%2f"];

function corpus(): string[] {
  let etat = 123456789;
  const alea = (n: number): number => {
    etat = (Math.imul(etat, 1664525) + 1013904223) >>> 0;
    return etat % n;
  };
  const out: string[] = [];
  for (let i = 0; i < 5000; i++) {
    const n = 1 + alea(6);
    let chemin = PREFIXES[alea(PREFIXES.length)] as string;
    for (let k = 0; k < n; k++) {
      chemin += FRAGMENTS[alea(FRAGMENTS.length)] as string;
      if (k < n - 1) chemin += alea(5) === 0 ? "%2f" : "/";
    }
    out.push(chemin + (SUFFIXES[alea(SUFFIXES.length)] as string));
  }
  return out;
}

describe("cheminDecode", () => {
  it("literal rows: encoded slashes, dots, double encoding, unicode, empty segments", () => {
    const lignes: [string, string][] = [
      ["/a/b", "/a/b"],
      ["/a%2fb", "/a/b"],
      ["/a%2Fb", "/a/b"],
      ["/%2e%2e/x", "/../x"],
      ["/%2E/x", "/./x"],
      ["/%252e/x", "/%2e/x"],
      ["/a//b/", "/a//b/"],
      ["/%C3%A9", "/é"],
      ["/é", "/é"],
      ["/%ff", "/�"],
      ["/%zz", "/%zz"],
      ["/%4", "/%4"],
      ["/a%0Ab", "/a\nb"],
      ["/a?x=%2f", "/a"],
      ["/a#b%2f", "/a"],
      ["http://h/p%2fq?z", "/p/q"],
      ["http://h", ""],
      ["*", ""],
      ["/%F0%9F%98%80", "/😀"],
      ["/%ED%A0%80", "/���"],
      ["/a+b", "/a+b"],
      ["/%5c", "/\\"],
      ["/%00", "/\u0000"],
    ];
    expect(lignes.map(([u]) => cheminDecode(requete(u)))).toEqual(lignes.map(([, d]) => d));
  });

  it("5,000 paths: output digest pinned, and the relay formula gives the same text", () => {
    const chemins = corpus();
    expect(new Set(chemins).size).toBeGreaterThan(3500);
    const sorties = chemins.map((u) => cheminDecode(requete(u)));
    const relais = chemins.map((u) => percentDecode(decouperCible(u).chemin));
    expect(relais).toEqual(sorties);
    const empreinte = createHash("sha256").update(JSON.stringify(sorties)).digest("hex");
    expect(empreinte).toBe("317e26a3deea0cef54a9dc6cd4b1c77aac92eab158241ac6499e1770225b9387");
  });
});

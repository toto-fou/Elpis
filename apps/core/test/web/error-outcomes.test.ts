// SPDX-License-Identifier: MIT
/** apps/core/test/web/error-outcomes.test.ts — the rewrite of a localhost URL from the environment when the URL or the client host does not read. */
import { describe, expect, it } from "vitest";

import { reecrireUrlLocale } from "../../src/web/urls-publiques";

const requete = (entetes: Record<string, string>, hoteClient?: string) => ({
  entete: (nom: string): string | undefined => entetes[nom],
  hoteClient,
  schema: "http",
});

describe("reecrireUrlLocale", () => {
  it("a localhost URL takes the host the client used", () => {
    expect(reecrireUrlLocale("http://localhost:3000/x", requete({ host: "elpis.lan:8443" }))).toBe(
      "http://elpis.lan:3000/x",
    );
  });

  it.each([
    ["an unparsable bracket", "http://[::1"],
    ["a port that is not a number", "http://localhost:abc/x"],
    ["a port out of range", "http://localhost:99999/x"],
  ])("%s gives an empty rewrite without raising", (_n, url) => {
    expect(reecrireUrlLocale(url, requete({ host: "elpis.lan" }))).toBe("");
  });

  it("a URL that is not local is returned as it is, even when it does not read as a port", () => {
    expect(reecrireUrlLocale("http://exemple.org:abc/x", requete({ host: "elpis.lan" }))).toBe(
      "http://exemple.org:abc/x",
    );
  });

  it("a localhost URL with no usable client host gives an empty rewrite", () => {
    expect(reecrireUrlLocale("http://localhost:3000/x", requete({ host: "localhost:8000" }))).toBe("");
  });
});

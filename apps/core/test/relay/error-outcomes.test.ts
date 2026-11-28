// SPDX-License-Identifier: MIT
/** apps/core/test/relay/error-outcomes.test.ts — the preview-token check on a signature that is not ASCII, and the URL readers whose catch also names the Python-shaped class. */
import { ErreurPython, hostname, port, urlsplit, urlunsplit } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { checkPreviewToken, makePreviewToken, previewPathUid } from "../../src/relay/apercu";
import { isLoopback } from "../../src/relay/hotes";
import { normalizeHost } from "../../src/git/detection";
import { FauxToolhost, JETON, monterBanc } from "./aides";
import type { Banc } from "./aides";

let banc: Banc;
let hote: FauxToolhost;
let restaurer: () => void;

beforeEach(async () => {
  hote = await new FauxToolhost().demarrer();
  banc = await monterBanc();
  banc.manifeste(
    { main: { url: hote.url, token: JETON, relay: true } },
    { strategy: "single", host: "main" },
  );
  restaurer = surchargerConfig({ SESSION_SECRET: "secret-error-outcomes" });
});

afterEach(async () => {
  restaurer();
  await banc.fermer();
  await hote.arreter();
});

describe("a preview token whose signature holds a non-ASCII character", () => {
  it("checkPreviewToken and previewPathUid raise the TypeError of the Python-shaped class", () => {
    const [jeton] = makePreviewToken(1);
    const faux = `${jeton.slice(0, -1)}é`;
    for (const appel of [() => checkPreviewToken(faux), () => previewPathUid(`/api/sandbox/pv/${faux}/a`)]) {
      let levee: unknown;
      try {
        appel();
      } catch (e) {
        levee = e;
      }
      expect(levee).toBeInstanceOf(ErreurPython);
      expect([(levee as ErreurPython).type, (levee as ErreurPython).message]).toEqual([
        "TypeError",
        "comparing strings with non-ASCII characters is not supported",
      ]);
    }
  });

  it("a wrong ASCII signature, a wrong shape or a wrong owner is a plain refusal, not a raise", () => {
    const [jeton] = makePreviewToken(1);
    expect(checkPreviewToken(`${jeton.slice(0, -1)}0`)).toBeNull();
    expect(checkPreviewToken("a-b-c")).toBeNull();
    expect(checkPreviewToken(jeton)).toBe(1);
  });

  it("the HTTP request answers 500 and nothing reaches the host", async () => {
    const [jeton] = makePreviewToken(1);
    const faux = encodeURIComponent(`${jeton.slice(0, -1)}é`);
    const r = await banc.app.inject({ method: "GET", url: `/api/sandbox/pv/${faux}/a.css` });
    expect([r.statusCode, r.headers["content-type"], r.body]).toEqual([
      500,
      "text/plain; charset=utf-8",
      "Internal Server Error",
    ]);
    expect(hote.requetes).toHaveLength(0);
  });

  it("a wrong ASCII signature on the same path answers the 403 expired-preview refusal", async () => {
    const [jeton] = makePreviewToken(1);
    const r = await banc.app.inject({ method: "GET", url: `/api/sandbox/pv/${jeton.slice(0, -1)}0/a.css` });
    expect([r.statusCode, r.body]).toEqual([403, '{"detail": "Aper\\u00e7u expir\\u00e9 : rechargez-le"}']);
  });
});

describe("the URL readers fail with RangeError only", () => {
  const ATTENDU: Record<string, string[]> = {
    "http://[::1": ["RangeError", "RangeError", "RangeError"],
    "http://a]b/": ["RangeError", "RangeError", "RangeError"],
    "http://[::1]x/": ["RangeError", "RangeError", "RangeError"],
    "http://h:99999/": ["-", "RangeError", "-"],
    "http://h:abc/": ["-", "RangeError", "-"],
  };
  const MAUVAISES = Object.keys(ATTENDU);

  /** Class name of what `lire` raises, `"-"` when it returns. */
  const leve = (lire: () => unknown): string => {
    try {
      lire();
      return "-";
    } catch (e) {
      return e instanceof Error ? e.constructor.name : typeof e;
    }
  };

  it.each(MAUVAISES)("%s: urlsplit, port and normalizeHost raise RangeError or nothing", (url) => {
    const classes = [
      leve(() => urlsplit(url)),
      leve(() => port(urlsplit(url))),
      leve(() => normalizeHost(url)),
    ];
    expect(classes).toEqual(ATTENDU[url]);
    expect(isLoopback(url)).toBe(false);
  });

  it("the helpers that read a good URL do not raise", () => {
    const u = urlsplit("http://[::1]:8080/x");
    expect([hostname(u), port(u), urlunsplit(u)]).toEqual(["::1", 8080, "http://[::1]:8080/x"]);
    expect(() => normalizeHost("https://Exemple.org:443/a")).not.toThrow();
  });
});

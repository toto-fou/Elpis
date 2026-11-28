// SPDX-License-Identifier: MIT
/** apps/core/test/relay/error-outcomes.test.ts — the preview-token check on a signature that is not ASCII, and the URL readers whose catch also names the Python-shaped class. */
import { hostname, port, urlsplit, urlunsplit } from "@elpis/common";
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

describe("a preview token whose signature is not in the canonical form", () => {
  it("is refused as a wrong signature, whatever the characters", () => {
    const [jeton] = makePreviewToken(1);
    const bon = jeton.slice(0, -32);
    for (const sig of [
      "é".repeat(32),
      `${"a".repeat(31)}é`,
      "A".repeat(32),
      "a".repeat(31),
      "a".repeat(33),
      "",
    ])
      expect(
        [checkPreviewToken(`${bon}${sig}`), previewPathUid(`/api/sandbox/pv/${bon}${sig}/a`)],
        sig,
      ).toEqual([null, null]);
    expect(checkPreviewToken(jeton)).toBe(1);
  });

  it("the HTTP request answers the 403 expired-preview refusal and nothing reaches the host", async () => {
    const [jeton] = makePreviewToken(1);
    for (const bout of [encodeURIComponent("é"), "0"]) {
      const r = await banc.app.inject({
        method: "GET",
        url: `/api/sandbox/pv/${jeton.slice(0, -1)}${bout}/a.css`,
      });
      expect([r.statusCode, r.body]).toEqual([403, '{"detail": "Aper\\u00e7u expir\\u00e9 : rechargez-le"}']);
    }
    expect(hote.requetes).toHaveLength(0);
  });

  it("fuzz: a token is accepted only when the owner, the expiry and the signature are the issued ones", () => {
    const options = { secret: "secret-fuzz", maintenant: 1_000 };
    const [jeton, exp] = makePreviewToken(7, 3600, options);
    const [uid, , sig] = jeton.split("-") as [string, string, string];
    let graine = 11;
    const suivant = (): number => (graine = (graine * 1103515245 + 12345) % 2147483648);
    const alphabet = ["0", "1", "9", "a", "f", "A", "é", "-", " ", "+", "\u0660", "x"];
    const piece = (base: string): string => {
      const t = [...base];
      for (let k = suivant() % 3; k > 0; k--)
        t[suivant() % (t.length + 1)] = alphabet[suivant() % alphabet.length] ?? "";
      return t.join("");
    };
    for (let i = 0; i < 3000; i++) {
      const [a, b, c] = [piece(uid), piece(String(exp)), piece(sig)];
      const accepte = checkPreviewToken(`${a}-${b}-${c}`, options) !== null;
      expect(accepte, `${a}-${b}-${c}`).toBe(a === uid && b === String(exp) && c === sig);
    }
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

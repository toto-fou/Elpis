// SPDX-License-Identifier: MIT
/** apps/core/test/relay/error-outcomes.test.ts — the preview-token check on a signature that is not ASCII, and the URL readers whose catch also names the Python-shaped class. */
import { hostname, port, urlsplit, urlunsplit } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { checkPreviewToken, makePreviewToken, previewPathUid } from "../../src/relay/apercu";
import { isLoopback } from "../../src/relay/hotes";
import { FauxToolhost, JETON, monterBanc } from "./aides";
import type { Banc } from "./aides";

const compare = vi.hoisted(() => ({ calls: [] as [Buffer, Buffer][] }));
vi.mock("@elpis/security", async () => {
  const real = await vi.importActual<{ egauxEnTempsConstant: (a: Buffer, b: Buffer) => boolean }>(
    "@elpis/security",
  );
  return {
    ...real,
    egauxEnTempsConstant: (a: Buffer, b: Buffer): boolean => {
      compare.calls.push([a, b]);
      return real.egauxEnTempsConstant(a, b);
    },
  };
});

let bench: Banc;
let host: FauxToolhost;
let restore: () => void;

beforeEach(async () => {
  host = await new FauxToolhost().demarrer();
  bench = await monterBanc();
  bench.manifeste(
    { main: { url: host.url, token: JETON, relay: true } },
    { strategy: "single", host: "main" },
  );
  restore = surchargerConfig({ SESSION_SECRET: "secret-error-outcomes" });
});

afterEach(async () => {
  restore();
  await bench.fermer();
  await host.arreter();
});

describe("a preview token whose signature is not in the canonical form", () => {
  it("is refused as a wrong signature, whatever the characters", () => {
    const [token] = makePreviewToken(1);
    const good = token.slice(0, -32);
    for (const sig of [
      "é".repeat(32),
      `${"a".repeat(31)}é`,
      "A".repeat(32),
      "a".repeat(31),
      "a".repeat(33),
      "",
    ])
      expect(
        [checkPreviewToken(`${good}${sig}`), previewPathUid(`/api/sandbox/pv/${good}${sig}/a`)],
        sig,
      ).toEqual([null, null]);
    expect(checkPreviewToken(token)).toBe(1);
  });

  it("the signature is compared by the constant-time comparison, on two texts of the same length, and only when its form is right", () => {
    const [token] = makePreviewToken(1);
    compare.calls.length = 0;
    expect(checkPreviewToken(token)).toBe(1);
    expect(compare.calls.map(([a, b]) => [a.length, b.length])).toEqual([[32, 32]]);
    compare.calls.length = 0;
    expect(checkPreviewToken(`${token.slice(0, -1)}é`)).toBeNull();
    expect(compare.calls).toEqual([]);
  });

  it("the HTTP request answers the 403 expired-preview refusal and nothing reaches the host", async () => {
    const [token] = makePreviewToken(1);
    // A hex digit other than the signature's last one, so the altered token never equals the issued one.
    const digit = token.endsWith("0") ? "1" : "0";
    for (const tail of [encodeURIComponent("é"), digit]) {
      const r = await bench.app.inject({
        method: "GET",
        url: `/api/sandbox/pv/${token.slice(0, -1)}${tail}/a.css`,
      });
      expect([r.statusCode, r.body]).toEqual([403, '{"detail":"Aperçu expiré : rechargez-le"}']);
    }
    expect(host.requetes).toHaveLength(0);
  });

  it("fuzz: a token is accepted only when the owner, the expiry and the signature are the issued ones", () => {
    const options = { secret: "secret-fuzz", maintenant: 1_000 };
    const [token, exp] = makePreviewToken(7, 3600, options);
    const [uid, , sig] = token.split("-") as [string, string, string];
    let seed = 11;
    const next = (): number => (seed = (seed * 1103515245 + 12345) % 2147483648);
    const alphabet = ["0", "1", "9", "a", "f", "A", "é", "-", " ", "+", "\u0660", "x"];
    const mutate = (base: string): string => {
      const t = [...base];
      for (let k = next() % 3; k > 0; k--)
        t[next() % (t.length + 1)] = alphabet[next() % alphabet.length] ?? "";
      return t.join("");
    };
    for (let i = 0; i < 3000; i++) {
      const [a, b, c] = [mutate(uid), mutate(String(exp)), mutate(sig)];
      const accepted = checkPreviewToken(`${a}-${b}-${c}`, options) !== null;
      expect(accepted, `${a}-${b}-${c}`).toBe(a === uid && b === String(exp) && c === sig);
    }
  });
});

describe("the URL readers fail with RangeError only", () => {
  const EXPECTED: Record<string, string[]> = {
    "http://[::1": ["RangeError", "RangeError"],
    "http://a]b/": ["RangeError", "RangeError"],
    "http://[::1]x/": ["RangeError", "RangeError"],
    "http://h:99999/": ["-", "RangeError"],
    "http://h:abc/": ["-", "RangeError"],
  };
  const BAD_URLS = Object.keys(EXPECTED);

  /** Class name of what `read` raises, `"-"` when it returns. */
  const raises = (read: () => unknown): string => {
    try {
      read();
      return "-";
    } catch (e) {
      return e instanceof Error ? e.constructor.name : typeof e;
    }
  };

  it.each(BAD_URLS)("%s: urlsplit and port raise RangeError or nothing", (url) => {
    const classNames = [raises(() => urlsplit(url)), raises(() => port(urlsplit(url)))];
    expect(classNames).toEqual(EXPECTED[url]);
    expect(isLoopback(url)).toBe(false);
  });

  it("the helpers that read a good URL do not raise", () => {
    const u = urlsplit("http://[::1]:8080/x");
    expect([hostname(u), port(u), urlunsplit(u)]).toEqual(["::1", 8080, "http://[::1]:8080/x"]);
  });
});

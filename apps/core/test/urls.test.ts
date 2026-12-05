// SPDX-License-Identifier: MIT
/** apps/core/test/urls.test.ts — the path rewritten before routing and the JSON body of a reply. */
import { describe, expect, it } from "vitest";

import { serialiserReponse, urlCommeUvicorn } from "@elpis/http";

describe("chemin réécrit avant le routage et corps JSON des réponses", () => {
  it("urlCommeUvicorn : seul le chemin est décodé puis réencodé ; requête et fragment restent tels quels", () => {
    expect(urlCommeUvicorn("/f/abc?v=%ff#%zz")).toBe("/f/abc?v=%ff#%zz");
    expect(urlCommeUvicorn("/f/a%2Fb?v=%2F#x")).toBe("/f/a/b?v=%2F#x");
    expect(urlCommeUvicorn("/f/%ff%zz%")).toBe("/f/%EF%BF%BD%25zz%25");
    expect(urlCommeUvicorn("/f/%3F%23%25%20")).toBe("/f/%3F%23%25%20");
    expect(urlCommeUvicorn("/f/caf%E9#a?b")).toBe("/f/caf%EF%BF%BD#a?b");
  });

  it("serialiserReponse: NaN and ±Infinity are written null, a lone surrogate is escaped, a bigint or a cycle throws", () => {
    expect(serialiserReponse({ a: [1, { b: NaN }] })).toBe('{"a":[1,{"b":null}]}');
    expect(serialiserReponse([Infinity])).toBe("[null]");
    expect(serialiserReponse({ toJSON: () => ({ x: -Infinity }) })).toBe('{"x":null}');
    expect(serialiserReponse({ x: "\ud800" })).toBe('{"x":"\\ud800"}');
    expect(serialiserReponse({ x: "\\\ud800" })).toBe('{"x":"\\\\\\ud800"}');
    expect(() => serialiserReponse({ x: 10n })).toThrow(TypeError);
    expect(serialiserReponse({ x: "\\ud800", n: null, d: new Date(0) })).toBe(
      '{"x":"\\\\ud800","n":null,"d":"1970-01-01T00:00:00.000Z"}',
    );
    expect(serialiserReponse(undefined)).toBe("null");
    const cycle: Record<string, unknown> = {};
    cycle.moi = cycle;
    expect(() => serialiserReponse(cycle)).toThrow(TypeError);
  });
});

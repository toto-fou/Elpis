// SPDX-License-Identifier: MIT
/** packages/security/test/identity-pins.test.ts — identity envelopes: what the signer writes for fixed inputs and which signed bodies the verifier accepts or refuses. */
import { describe, expect, it } from "vitest";

import { creerIdentite, sign, signClaims, verify, verifyClaims } from "../src/identite";
import { BODIES, envelope, KEY, NOW } from "./pin-identity-cases";

/** Envelopes written by the previous version (ASCII-escaped JSON, `N.0` times): they still verify while versions mix. */
const LEGACY = {
  ascii:
    "eyJjaGF0X2lkIjoiYy0xIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJsYW4iLCJyb2xlcyI6WyJhZG1pbiIsInVzZXIiXSwidHMiOjE3NjQwMDAwMDAuNSwidHlwIjoiaWRlbnRpdGUiLCJ1c2VyX2lkIjo3LCJ1c2VybmFtZSI6Imh1Z28ifQ.ev9PPI_6Nsj1vgrm-a68_EAD5vs4mahVlkvDfhxJFeM",
  nonAscii:
    "eyJjaGF0X2lkIjoiIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJpc29sYXRlZCIsInJvbGVzIjpbXSwidHMiOjE3NjQwMDAwMDAuNSwidHlwIjoiaWRlbnRpdGUiLCJ1c2VyX2lkIjo4LCJ1c2VybmFtZSI6IlpvXHUwMGViIFx1NjVlNVx1NjcyYyBcdWQ4M2RcdWRlMDAifQ.bP8TwZ9tqc0Od5fCnr7AmQ66B5fSxlkSoEah781MUkY",
  integralTs:
    "eyJjaGF0X2lkIjoiYy0xIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJsYW4iLCJyb2xlcyI6WyJhZG1pbiIsInVzZXIiXSwidHMiOjE3NjQwMDAwMDAuMCwidHlwIjoiaWRlbnRpdGUiLCJ1c2VyX2lkIjo3LCJ1c2VybmFtZSI6Imh1Z28ifQ.heOYU-rqfeO_ox7sRwDBcq2hy1XKbFsFPGT2LTHrYF4",
  claims:
    "eyJhdWQiOiJlbHBpcy1tY3AiLCJuIjoxLjUsInNjb3BlcyI6WyJhIiwiYiJdLCJ0cyI6MTc2NDAwMDAwMC41LCJ1c2VyX2lkIjo3LCJ1c2VybmFtZSI6Imh1Z28ifQ.3mNqhXCSQ3D9ysmlLwiG3MHtj1YLZBK5UP5KVkTdNOs",
  claimsNonAscii:
    "eyJhdWQiOiJlbHBpcy1tY3AiLCJuYW1lIjoiXHUwMGU5XHVkODNkXHVkZTAwIiwidHMiOjE3NjQwMDAwMDAuNX0.DO4rgSq4NDWAGdyNXw_wk5lSMg-yhDK5VC7Lx2RwfUU",
  loneSurrogate:
    "eyJhdWQiOiJlbHBpcy1tY3AiLCJuYW1lIjoiYVx1ZDgwMCIsInRzIjoxNzY0MDAwMDAwLjV9.h8Q2BGCZRwBvgcmTWcnXpgQrhAY6WnEBdIk8Xjf2GPc",
  bigint:
    "eyJhdWQiOiJlbHBpcy1tY3AiLCJuIjoxMTgwNTkxNjIwNzE3NDExMzAzNDI0LCJ0cyI6MTc2NDAwMDAwMC41fQ.yuD049Mxe_ftxC8n2yFQmOFfpAPzkQBrstpL24TNqVg",
};

const SIGNED = {
  ascii:
    "eyJjaGF0X2lkIjoiYy0xIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJsYW4iLCJyb2xlcyI6WyJhZG1pbiIsInVzZXIiXSwidHMiOjE3NjQwMDAwMDAuNSwidHlwIjoiaWRlbnRpdGUiLCJ1c2VyX2lkIjo3LCJ1c2VybmFtZSI6Imh1Z28ifQ.ev9PPI_6Nsj1vgrm-a68_EAD5vs4mahVlkvDfhxJFeM",
  nonAscii:
    "eyJjaGF0X2lkIjoiIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJpc29sYXRlZCIsInJvbGVzIjpbXSwidHMiOjE3NjQwMDAwMDAuNSwidHlwIjoiaWRlbnRpdGUiLCJ1c2VyX2lkIjo4LCJ1c2VybmFtZSI6Ilpvw6sg5pel5pysIPCfmIAifQ.gewBo_BK0W21ceBftrFv5oeF5ccACDPpludl-etuGw4",
  integralTs:
    "eyJjaGF0X2lkIjoiYy0xIiwiaXNfYWRtaW4iOmZhbHNlLCJuZXR3b3JrX3Byb2ZpbGVfaWQiOiJsYW4iLCJyb2xlcyI6WyJhZG1pbiIsInVzZXIiXSwidHMiOjE3NjQwMDAwMDAsInR5cCI6ImlkZW50aXRlIiwidXNlcl9pZCI6NywidXNlcm5hbWUiOiJodWdvIn0.h1dTUWNkW-Gbxeusanqf7SRZm0hqCJJWMo4XDCSJZDw",
  claimsNonAscii:
    "eyJhdWQiOiJlbHBpcy1tY3AiLCJuYW1lIjoiw6nwn5iAIiwidHMiOjE3NjQwMDAwMDAuNX0.W52N8h8lbUMgUL1Ua_TnLT4Y_nLKNsPw1ksbxvCXh7Q",
  claims:
    "eyJhdWQiOiJlbHBpcy1tY3AiLCJuIjoxLjUsInNjb3BlcyI6WyJhIiwiYiJdLCJ0cyI6MTc2NDAwMDAwMC41LCJ1c2VyX2lkIjo3LCJ1c2VybmFtZSI6Imh1Z28ifQ.3mNqhXCSQ3D9ysmlLwiG3MHtj1YLZBK5UP5KVkTdNOs",
};

const hugo = creerIdentite({
  user_id: 7,
  username: "hugo",
  roles: ["admin", "user"],
  network_profile_id: "lan",
  chat_id: "c-1",
});

/** What the verifier returns for each body in BODIES: null (refused) or the JSON of what it returned. */
const VERIFIED: Record<string, string | null> = {
  "other key order, integer ts":
    '{"user_id":7,"username":"hugo","roles":[],"network_profile_id":"","chat_id":"","is_admin":false,"forced_network_profile_id":null}',
  "ts float":
    '{"user_id":7,"username":"hugo","roles":[],"network_profile_id":"","chat_id":"","is_admin":false,"forced_network_profile_id":null}',
  "ts numeric string": null,
  "ts numeric string with spaces": null,
  "ts string nan": null,
  "ts string inf": null,
  "ts string hex": null,
  "ts string empty": null,
  "ts string text": null,
  "ts true": null,
  "ts null": null,
  "ts missing": null,
  "ts array": null,
  "ts object": null,
  "ts overflow to Infinity": null,
  "ts at the skew edge (+60)":
    '{"user_id":7,"username":"hugo","roles":[],"network_profile_id":"","chat_id":"","is_admin":false,"forced_network_profile_id":null}',
  "ts past the skew edge": null,
  "ts below the skew edge": null,
  "body is an array": null,
  "body is a string": null,
  "body is not JSON": null,
  "other type": null,
  "type is not a string": null,
  "audience carried, identity verifier": null,
  "audience matches": '{"ts":1764000000.5,"aud":"elpis-mcp","x":1}',
  "audience differs": null,
  "audience missing": null,
  "audience is a number": null,
  "audience empty asked empty": '{"ts":1764000000.5,"aud":"","x":1}',
  "audience matches, ts string": null,
};

describe("signer output for fixed inputs", () => {
  it("an ASCII identity at a fractional time", () => {
    expect(sign(hugo, KEY, { now: NOW })).toBe(SIGNED.ascii);
  });
  it("claims with an audience", () => {
    const claims = { user_id: 7, username: "hugo", scopes: ["a", "b"], n: 1.5 };
    expect(signClaims(claims, KEY, { aud: "elpis-mcp", now: NOW })).toBe(SIGNED.claims);
  });
  it("a non-ASCII username", () => {
    const id = creerIdentite({
      user_id: 8,
      username: "Zoë 日本 😀",
      roles: [],
      network_profile_id: "isolated",
      chat_id: "",
    });
    expect(sign(id, KEY, { now: NOW })).toBe(SIGNED.nonAscii);
  });
  it("an integral time", () => {
    expect(sign(hugo, KEY, { now: 1764000000 })).toBe(SIGNED.integralTs);
  });
  it("non-ASCII claims", () => {
    expect(signClaims({ name: "é😀" }, KEY, { aud: "elpis-mcp", now: NOW })).toBe(SIGNED.claimsNonAscii);
  });
});

describe("verifier outcomes for signed bodies", () => {
  for (const c of BODIES) {
    it(c.label, () => {
      const e = envelope(c.body);
      const got =
        c.aud === null ? verify(e, KEY, { now: NOW }) : verifyClaims(e, KEY, { now: NOW, aud: c.aud });
      expect(got === null ? null : JSON.stringify(got)).toBe(VERIFIED[c.label]);
    });
  }

  it("a boolean ts or a string ts is refused whatever the clock says", () => {
    expect(verify(envelope('{"ts":true,"username":"hugo","user_id":7}'), KEY, { now: 1 })).toBeNull();
    expect(
      verify(envelope('{"ts":"nan","username":"hugo","user_id":7}'), KEY, { now: 1764000000 }),
    ).toBeNull();
  });
  it("envelopes written by the previous version still verify", () => {
    for (const e of [LEGACY.ascii, LEGACY.nonAscii, LEGACY.integralTs])
      expect(verify(e, KEY, { now: NOW })).not.toBeNull();
    expect(verify(LEGACY.nonAscii, KEY, { now: NOW })?.username).toBe("Zoë 日本 😀");
    for (const e of [LEGACY.claims, LEGACY.claimsNonAscii, LEGACY.loneSurrogate, LEGACY.bigint])
      expect(verifyClaims(e, KEY, { now: NOW, aud: "elpis-mcp" })).not.toBeNull();
  });
  it("a claim with no JSON form, or a non-finite signing time, is not signed", () => {
    for (const claim of [undefined, () => 1, Symbol("x"), { toJSON: () => undefined }])
      expect(() => signClaims({ c: claim }, KEY, { aud: "elpis-mcp", now: NOW })).toThrow(TypeError);
    expect(() => sign(hugo, KEY, { now: Number.NaN })).toThrow(RangeError);
    expect(() => signClaims({ a: 1 }, KEY, { aud: "x", now: Number.POSITIVE_INFINITY })).toThrow(RangeError);
  });
  it("only own properties count: a prototype carrying aud or ts does not complete a body", () => {
    const proto = Object.prototype as Record<string, unknown>;
    proto["aud"] = "elpis-mcp";
    proto["ts"] = NOW;
    try {
      const e = envelope('{"user_id":7,"username":"hugo"}');
      expect(verifyClaims(e, KEY, { now: NOW, aud: "elpis-mcp" })).toBeNull();
      expect(verify(e, KEY, { now: NOW })).toBeNull();
    } finally {
      delete proto["aud"];
      delete proto["ts"];
    }
  });
  it("a non-finite clock or skew refuses", () => {
    const e = envelope('{"ts":1764000000.5,"username":"hugo","user_id":7}');
    expect(verify(e, KEY, { now: Number.NaN })).toBeNull();
    expect(verify(e, KEY, { now: NOW, maxSkewS: Number.NaN })).toBeNull();
  });
  it("a body that cannot be written as canonical JSON is not signed", () => {
    expect(() => signClaims({ n: Number.NaN }, KEY, { aud: "elpis-mcp", now: NOW })).toThrow(RangeError);
    expect(() => signClaims({ name: "a\ud800" }, KEY, { aud: "elpis-mcp", now: NOW })).toThrow(RangeError);
  });
  it("an envelope that is not signed with the key, or is not base64, is refused", () => {
    expect(
      verify(envelope('{"ts":1764000000.5,"username":"hugo","user_id":7}', "other"), KEY, { now: NOW }),
    ).toBeNull();
    expect(verify("!!.!!", KEY, { now: NOW })).toBeNull();
    expect(verify(null, KEY, { now: NOW })).toBeNull();
    expect(verify(sign(hugo, KEY, { now: NOW }), null, { now: NOW })).toBeNull();
  });
  it("the verifier takes a signature over a body with another key order", () => {
    expect(
      verify(envelope('{"username":"hugo","user_id":7,"ts":1764000000}'), KEY, { now: NOW })?.user_id,
    ).toBe(7);
  });
});

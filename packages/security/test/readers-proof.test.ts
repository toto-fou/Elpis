// SPDX-License-Identifier: MIT
/** packages/security/test/readers-proof.test.ts — 10,000 seeded values per reader of the package: a valid result or exactly the declared refusal, never another throw, input never changed. */
import { encodeUtf8Strict, Utf8EncodeError } from "@elpis/common";
import { parseConfigFile, UNREADABLE } from "@elpis/config";
import { describe, expect, it } from "vitest";

import { Base64DecodeError, urlsafeB64Decode, urlsafeB64Encode } from "../src/base64";
import { hexBytes } from "../src/mots-de-passe";
import { decodeUtf8Strict } from "../src/outils";

const CASES = 10_000;

/** Deterministic generator (mulberry32). */
function seeded(seed: number): () => number {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function bytesOf(random: () => number, max: number): Buffer {
  return Buffer.from(
    Array.from({ length: Math.floor(random() * (max + 1)) }, () => Math.floor(random() * 256)),
  );
}

function textOf(random: () => number, pool: readonly string[], max: number): string {
  let text = "";
  for (let i = Math.floor(random() * (max + 1)); i > 0; i--) text += pool[Math.floor(random() * pool.length)];
  return text;
}

describe("hexBytes", () => {
  it("canonical salts of any case decode to the bytes they were written from", () => {
    const random = seeded(1);
    for (let n = 0; n < CASES; n++) {
      const bytes = bytesOf(random, 32);
      const lower = bytes.toString("hex");
      const mixed = [...lower].map((c) => (random() < 0.5 ? c.toUpperCase() : c)).join("");
      expect(hexBytes(lower)).toEqual(bytes);
      expect(hexBytes(mixed)).toEqual(bytes);
    }
  });

  it("any other text: null, or bytes whose hex is the text in lower case", () => {
    const random = seeded(2);
    const pool = ["0", "7", "a", "F", "g", " ", "\t", "\n", "é", "\u3000", "\ud800"];
    for (let n = 0; n < CASES; n++) {
      const text = textOf(random, pool, 9);
      const read = hexBytes(text);
      if (read !== null) expect(read.toString("hex")).toBe(text.toLowerCase());
      else expect(/^(?:[0-9a-f]{2})*$/iu.test(text)).toBe(false);
    }
  });
});

describe("strict UTF-8", () => {
  it("decode: undefined, or a text whose UTF-8 bytes are the input; the input is not changed", () => {
    const random = seeded(3);
    for (let n = 0; n < CASES; n++) {
      const bytes = bytesOf(random, 12);
      const copy = Buffer.from(bytes);
      const text = decodeUtf8Strict(bytes);
      if (text !== undefined) expect(Buffer.from(text, "utf8")).toEqual(bytes);
      expect(bytes).toEqual(copy);
    }
  });

  it("encode: Utf8EncodeError exactly for the texts that are not well-formed, else bytes that decode back", () => {
    const random = seeded(4);
    for (let n = 0; n < CASES; n++) {
      const units = Array.from({ length: Math.floor(random() * 8) }, () =>
        random() < 0.2 ? 0xd800 + Math.floor(random() * 0x800) : Math.floor(random() * 0x10000),
      );
      const text = String.fromCharCode(...units);
      let bytes: Buffer | undefined;
      try {
        bytes = encodeUtf8Strict(text);
      } catch (e) {
        expect(e).toBeInstanceOf(Utf8EncodeError);
      }
      expect(bytes === undefined).toBe(!text.isWellFormed());
      if (bytes !== undefined) expect(decodeUtf8Strict(bytes)).toBe(text);
    }
  });
});

describe("urlsafeB64Decode", () => {
  it("bytes, or exactly Base64DecodeError; what the encoder writes reads back", () => {
    const random = seeded(5);
    const pool = ["A", "z", "0", "-", "_", "+", "/", "=", "==", " ", "\n", "!", "é"];
    for (let n = 0; n < CASES; n++) {
      const bytes = bytesOf(random, 20);
      expect(urlsafeB64Decode(urlsafeB64Encode(bytes))).toEqual(bytes);
      const text = textOf(random, pool, 12);
      try {
        expect(urlsafeB64Decode(text)).toBeInstanceOf(Buffer);
      } catch (e) {
        expect(e).toBeInstanceOf(Base64DecodeError);
      }
    }
  });
});

describe("app.encryption_key read by the config.json schema", () => {
  it('text exactly as written, "" when unset, else UNREADABLE; never throws; input unchanged', () => {
    const random = seeded(6);
    const pool = ["k", "é", " ", "\n", "\u3000", "\ufeff", "\ud800", "8", "="];
    const scalar = (): unknown => {
      const pick = Math.floor(random() * 9);
      if (pick === 0) return null;
      if (pick === 1) return random() < 0.5;
      if (pick === 2) return Math.floor(random() * 1e6) - 5e5;
      if (pick === 3) return random() * 10;
      return textOf(random, pool, 6);
    };
    const value = (depth: number): unknown => {
      const pick = random();
      if (depth < 2 && pick < 0.1)
        return Array.from({ length: Math.floor(random() * 3) }, () => value(depth + 1));
      if (depth < 2 && pick < 0.2) return { k: value(depth + 1) };
      return scalar();
    };
    for (let n = 0; n < CASES; n++) {
      const absent = random() < 0.05;
      const v = value(0);
      const raw = absent ? { app: {} } : { app: { encryption_key: v } };
      const copy = structuredClone(raw);
      const read = parseConfigFile(raw).file.app.encryption_key;
      const expected = absent || v === null ? "" : typeof v === "string" ? v : UNREADABLE;
      expect(read).toBe(expected);
      expect(raw).toEqual(copy);
    }
  });
});

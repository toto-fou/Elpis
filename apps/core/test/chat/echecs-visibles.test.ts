// SPDX-License-Identifier: MIT
/** apps/core/test/chat/echecs-visibles.test.ts — the turn body parser answers 400 for unreadable JSON and for a body that is not an object. */
import "../moteur-environnement";

import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { corpsDuTour } from "../../src/chat/routes";

const body = (bytes: Uint8Array): { corpsBrut: Buffer } => ({ corpsBrut: Buffer.from(bytes) });
const octets = (s: string): { corpsBrut: Buffer } => body(new TextEncoder().encode(s));

/** The 400 detail `corpsDuTour` answers for `corps`. */
function refusal(corps: { corpsBrut: Buffer }): unknown {
  try {
    corpsDuTour(corps);
  } catch (e) {
    if (e instanceof HttpError && e.statusCode === 400) return e.detail;
    throw e;
  }
  return "accepted";
}

describe("corpsDuTour", () => {
  it("answers 400 for broken JSON and bad UTF-8 (the shared reader), 400 invalid_json for a non-object", () => {
    expect([octets("{broken"), body(Uint8Array.of(0xff, 0xfe, 0x7b)), octets("[1]")].map(refusal)).toEqual([
      "Corps JSON invalide.",
      "Corps JSON invalide.",
      "invalid_json",
    ]);
  });

  it("an empty body is an empty object", () => {
    expect(corpsDuTour(body(new Uint8Array()))).toEqual({});
  });
});

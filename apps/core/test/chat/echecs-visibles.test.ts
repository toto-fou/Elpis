// SPDX-License-Identifier: MIT
/** apps/core/test/chat/echecs-visibles.test.ts — the turn body parser answers 400 only for unreadable JSON and keeps the cause of anything else. */
import "../moteur-environnement";

import { HttpError } from "@elpis/common";
import { describe, expect, it } from "vitest";

import { corpsDuTour } from "../../src/chat/routes";

const octets = (s: string): Uint8Array => new TextEncoder().encode(s);

describe("corpsDuTour", () => {
  it("answers 400 invalid_json for broken JSON, bad UTF-8 and non-objects", () => {
    for (const corps of [octets("{broken"), Uint8Array.of(0xff, 0xfe, 0x7b), octets("[1]")]) {
      expect(() => corpsDuTour(corps)).toThrow(HttpError);
      try {
        corpsDuTour(corps);
      } catch (e) {
        expect((e as HttpError).statusCode).toBe(400);
        expect((e as HttpError).detail).toBe("invalid_json");
      }
    }
  });

  it("an empty body is an empty object", () => {
    expect(corpsDuTour(new Uint8Array())).toEqual({});
  });
});

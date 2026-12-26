// SPDX-License-Identifier: MIT
/** packages/http/test/body-depth.test.ts — a body nested deeper than 1,000 levels is a 422 `too_big` on `body`, never a 500 from a writer. */
import { describe, expect, it } from "vitest";
import { z } from "zod";

import { parseBody, readJsonBody } from "../src/json-body";

const nested = (levels: number): Buffer => Buffer.from(`${"[".repeat(levels)}${"]".repeat(levels)}`);
const req = (corpsBrut: Buffer): { corpsBrut: Buffer } => ({ corpsBrut });

describe("parseBody depth net", () => {
  it("1,000 levels pass, 1,001 and 5,000 are a 422 on body", () => {
    expect(parseBody(req(nested(1000)), z.unknown())).toBeInstanceOf(Array);
    for (const n of [1001, 5000])
      expect(() => parseBody(req(nested(n)), z.unknown())).toThrow(
        expect.objectContaining({
          erreurs: [{ type: "too_big", loc: ["body"], msg: "out of bounds", input: null }],
        }),
      );
  });

  it("readJsonBody applies the same bound for readers that do not use a schema", () => {
    expect(readJsonBody(req(nested(1000)))).toMatchObject({ present: true });
    expect(() => readJsonBody(req(nested(1001)))).toThrow(
      expect.objectContaining({
        erreurs: [{ type: "too_big", loc: ["body"], msg: "out of bounds", input: null }],
      }),
    );
  });
});

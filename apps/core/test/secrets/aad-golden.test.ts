// SPDX-License-Identifier: MIT
/** apps/core/test/secrets/aad-golden.test.ts — golden value of the AES-GCM associated data of a stored secret. */
import { expect, it } from "vitest";

import { aadSecret } from "../../src/secrets/portee";

// Changing this recipe makes every stored secret undecryptable.
it("pins the associated data recipe", () => {
  const out = aadSecret(7, "token", "api_key", {
    scope_json: '{"kind":"user"}',
    policy_json: '{"ask":true}',
    state: "active",
    version: 3,
    username: "alice",
  });
  expect(out).toBe(
    "vault|v2|7|token|api_key|4253203f2f1e4da32819ff4fb3c3ab97734e37eb9c9c332294a8ea7ae8695de4",
  );
});

// SPDX-License-Identifier: MIT
/** apps/core/test/admin/bind-host.test.ts — the bind host chosen at start-up for each stored form of `security.https.enabled`. */
import { describe, expect, it } from "vitest";

import { hotePourConfig } from "../../src/ecoute";

const HOSTS: [unknown, string][] = [
  [true, "127.0.0.1"],
  [false, "0.0.0.0"],
  [undefined, "0.0.0.0"],
  ["false", "127.0.0.1"],
];

describe("bind host and security.https.enabled", () => {
  it("each stored form", () => {
    const shown = HOSTS.map(([form]) =>
      hotePourConfig({ security: { https: form === undefined ? {} : { enabled: form } } }),
    );
    expect(shown).toEqual(HOSTS.map(([, host]) => host));
  });
});

// SPDX-License-Identifier: MIT
/** apps/core/test/admin/config-secret-names.test.ts — the secret-name rule against every key the config.json schema reads: each key it hits is a secret, or a setting listed as holding none. */
import { parseConfigFile } from "@elpis/config";
import { describe, expect, it } from "vitest";

import {
  isSecretKeyName,
  MOTIF_SECRET,
  NOT_SECRET_SETTINGS,
  secretLevel,
} from "../../src/admin/config-secrets";
import { defautsFournisseur } from "../../src/identity/reglages";

/** Secrets the schema reads, a list position written `*`. */
const SCHEMA_SECRETS = [
  "app.encryption_key",
  "app.session_secret",
  "desktop.targets.*.agent_token",
  "image.api_key_enc",
  "llama.api_key",
  "mcp.local_client_tokens",
  "mcp.local_token",
  "metrics.scrape_token",
  "voice.stt.token",
  "voice.tts.token",
];

/** An identity provider as the console stores it under `auth.providers` (its reader has its own schema). */
const PROVIDER = { ...defautsFournisseur(), id: "p", label: "l", issuer: "https://idp.test", client_id: "c" };

/** Every key path of `value`, a list position written `*`. */
function keyPaths(value: unknown, path: readonly string[]): string[][] {
  if (Array.isArray(value)) return value.flatMap((x) => keyPaths(x, [...path, "*"]));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([key, x]) => [[...path, key], ...keyPaths(x, [...path, key])]);
}

describe("secret names of config.json", () => {
  const paths = [
    ...keyPaths(
      parseConfigFile({
        desktop: { targets: [{ name: "m", agent_url: "u" }] },
        executors: { network_profiles: [{ id: "p", name: "n" }] },
        mcp: { local_servers: { "local-tools": {} }, local_client_tokens: { t: "u" } },
      }).file,
      [],
    ),
    ...keyPaths({ auth: { public_url: "", local: { mode: "all" }, providers: [PROVIDER] } }, []),
  ];

  it("every key the readers of config.json read that the rule hits is a secret or a setting listed as holding none", () => {
    const hits = paths
      .filter((p) => {
        const key = p.at(-1) ?? "";
        return isSecretKeyName(key) || MOTIF_SECRET.test(key);
      })
      .map((p) => p.join("."));
    expect(paths.length).toBeGreaterThan(200);
    expect([...new Set(hits)].sort()).toEqual([...SCHEMA_SECRETS, ...NOT_SECRET_SETTINGS].sort());
  });

  it("the rule masks each secret and none of the listed settings", () => {
    for (const p of SCHEMA_SECRETS) expect(secretLevel(p.replace("*", "0").split("."), false), p).toBe(2);
    for (const p of NOT_SECRET_SETTINGS)
      expect(secretLevel(p.replace("*", "0").split("."), false), p).toBe(0);
  });
});

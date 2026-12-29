// SPDX-License-Identifier: MIT
/** apps/core/test/settings/stored-settings-protections.test.ts — the settings that relax a protection never read wider than before: a stored `null`, a non-finite literal, and the gates the readers apply. */
import "../moteur-environnement";

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { readUserSettings } from "@elpis/auth";
import { invalidateConfigCache, overrideConfig } from "@elpis/config";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { resolveNetworkProfileIdFromSettings } from "@elpis/sandbox/shared";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";

import { readAccountSettings } from "../../src/settings/document";
import { invalidateCache } from "../../src/llm/acces-moteurs";
import { prepareTurn } from "../../src/turn/preparation";
import type { DependancesTour } from "../../src/turn/preparation";
import { journalMuet } from "../aides";
import { parseTurnBody } from "../../src/turn/turn-body-schema";

let t: BaseDeTest;
let folder: string;
let restore: () => void;
let uid: number;

beforeAll(() => {
  folder = mkdtempSync(join(tmpdir(), "elpis-protections-"));
  restore = overrideConfig({ CONFIG_JSON_PATH: join(folder, "config.json") });
});
afterAll(() => {
  restore();
  rmSync(folder, { recursive: true, force: true });
});
beforeEach(async () => {
  writeFileSync(join(folder, "config.json"), JSON.stringify({ image: { enabled: true, url: "http://h" } }));
  invalidateConfigCache();
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
  uid = await t.base.insertId(
    "INSERT INTO users(username, pass_salt, pass_hash, created_at, settings_json) VALUES ('alice', 's', 'h', 0, '{}')",
    [],
  );
  invalidateCache(t.base);
});
afterEach(async () => {
  invalidateCache(t.base);
  await t.fermer();
});

const store = (text: string): Promise<unknown> =>
  t.base.run("UPDATE users SET settings_json=? WHERE id=?", [text, uid]);

describe("a stored null on a protection key", () => {
  it("reads off where the previous readers read it off, and as unset where they read it on", async () => {
    // [key, reading of null]: the PUT coerces every key but enable_mcp to a boolean, so only enable_mcp can hold a real null.
    const keys: [string, boolean][] = [
      ["live_shell_enabled", false],
      ["enable_mcp", false],
      ["routine_tool_enabled", true],
      ["image_enabled", true],
      ["image_tool_enabled", true],
      ["jobs_wake", true],
    ];
    for (const [key, expected] of keys) {
      await store(JSON.stringify({ [key]: null }));
      const read = await readUserSettings(t.base, uid);
      expect(read[key as keyof typeof read], key).toBe(expected);
    }
  });

  it("forced_network_profile_id: null and non-text values impose the isolated profile, a cleared imposition (absent key) imposes none", async () => {
    const profile = async (text: string): Promise<string> => {
      await store(text);
      return resolveNetworkProfileIdFromSettings(await readUserSettings(t.base, uid));
    };
    expect(await profile('{"network_profile_id": "web"}')).toBe("web");
    expect(await profile('{"forced_network_profile_id": null, "network_profile_id": "web"}')).toBe(
      "isolated",
    );
    expect(await profile('{"forced_network_profile_id": NaN, "network_profile_id": "web"}')).toBe("isolated");
    expect(await profile('{"forced_network_profile_id": 5, "network_profile_id": "web"}')).toBe("isolated");
    expect(await profile('{"forced_network_profile_id": "lan", "network_profile_id": "web"}')).toBe("lan");
    expect(await profile('{"forced_network_profile_id": "", "network_profile_id": "web"}')).toBe("web");
  });
});

describe("the readers apply the gates", () => {
  const prepare = async (): Promise<boolean> =>
    (
      await prepareTurn(
        { base: t.base } as unknown as DependancesTour,
        parseTurnBody({ messages: [{ role: "user", content: "bonjour" }] }),
        uid,
        "c".repeat(24),
      )
    )[0].liveShellOn;

  it("a turn is prepared with the live shell off when the account turned it off or the value is unreadable", async () => {
    expect(await prepare()).toBe(true);
    for (const stored of [false, null, "x", [], 2]) {
      await store(JSON.stringify({ live_shell_enabled: stored }));
      expect(await prepare(), JSON.stringify(stored)).toBe(false);
    }
    await store(JSON.stringify({ live_shell_enabled: true }));
    expect(await prepare()).toBe(true);
  });

  it("GET image_available is off when the image setting is off or unreadable", async () => {
    const available = async (text: string): Promise<unknown> => {
      await store(text);
      return (await readAccountSettings(t.base, uid, journalMuet, "main"))["image_available"];
    };
    expect(await available("{}")).toBe(true);
    expect(await available('{"image_enabled": true}')).toBe(true);
    expect(await available('{"image_enabled": false}')).toBe(false);
    expect(await available('{"image_enabled": "false"}')).toBe(false);
  });
});

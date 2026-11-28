// SPDX-License-Identifier: MIT
/** apps/core/test/llm/allowed-provider-types.test.ts — the allow-list of provider types read from config.json, and a config read that fails. */
import "./environnement-fournisseurs";

import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

import { invalidateConfigCache, surchargerConfig } from "@elpis/config";
import { afterEach, describe, expect, it, vi } from "vitest";

const failing = vi.hoisted(() => ({ on: false }));

vi.mock("@elpis/config", async (original) => {
  const real = await original<typeof import("@elpis/config")>();
  return {
    ...real,
    configFile: (...args: Parameters<typeof real.configFile>) => {
      if (failing.on) throw new Error("config unreadable");
      return real.configFile(...args);
    },
  };
});

const { allowedProviderTypes } = await import("../../src/llm/connecteurs");

afterEach(() => {
  failing.on = false;
});

function allowed(config: unknown): string[] {
  const dir = mkdtempSync(path.join(tmpdir(), "elpis-allowed-"));
  const file = path.join(dir, "config.json");
  writeFileSync(file, JSON.stringify(config));
  const restore = surchargerConfig({ CONFIG_JSON_PATH: file });
  invalidateConfigCache();
  try {
    return allowedProviderTypes();
  } finally {
    restore();
    invalidateConfigCache();
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("allowed provider types of the config", () => {
  it("a list of text; an item that is not a known provider type is left out, anything else gives none", () => {
    expect(
      allowed({ llm: { allowed_provider_types: ["mistral", "nope", 5, ["openai"], { a: 1 }, "openai"] } }),
    ).toEqual(["mistral", "openai"]);
    expect([
      allowed({ llm: "texte" }),
      allowed({}),
      allowed({ llm: { allowed_provider_types: "openai" } }),
    ]).toEqual([[], [], []]);
  });

  it("a config read that fails opens nothing", () => {
    failing.on = true;
    expect(allowedProviderTypes()).toEqual([]);
  });
});

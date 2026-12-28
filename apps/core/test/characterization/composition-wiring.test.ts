// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/composition-wiring.test.ts — what the composition shares and guards: extension order, shared instances, late-field reads, module list validation, one context per composition. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { initDb } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { forgetAuditConfiguration } from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Composition } from "../../src/composition";
import { composeCore } from "../../src/composition";
import type { CoreContext, CoreModule } from "../../src/core-module";
import { JOBS } from "../../src/core-module";
import { BRIDGE } from "../../src/relay/routes";
import { METRICS_ENGINE } from "../../src/observability/demarrage";
import { oidcConfigurations } from "../../src/identity/oidc/configuration";
import { installerCrochetJournal } from "../../src/journal";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { installerDiffusion } from "../../src/llm/ports";
import { MODULES as CONSOLE_MODULES } from "../../src/modules-admin";
import { MODULES as CHAT_MODULES } from "../../src/modules-main";
import { journalMuet } from "../aides";

const installed = vi.hoisted(() => [] as string[]);

vi.mock("@elpis/auth", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  installerAuth: () => void installed.push("installerAuth"),
}));
vi.mock("../../src/ops/bascule", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  installerMaintenance: () => void installed.push("installerMaintenance"),
}));
vi.mock("../../src/audit-log/auditer", async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  installerRefusGeneriques: () => void installed.push("installerRefusGeneriques"),
}));

let t: BaseDeTest;
let auditIsole: string;
const auditAvant = process.env["ELPIS_AUDIT_DIR"];

beforeAll(() => {
  auditIsole = mkdtempSync(join(tmpdir(), "elpis-audit-wiring-"));
  process.env["ELPIS_AUDIT_DIR"] = auditIsole;
});

afterAll(() => {
  if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
  else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
  forgetAuditConfiguration();
  rmSync(auditIsole, { recursive: true, force: true });
});

beforeEach(async () => {
  installed.length = 0;
  t = ouvrirBaseDeTest("sqlite");
  await initDb(t.base);
});

afterEach(async () => {
  installerCrochetJournal(null);
  installerDiffusion(null);
  installerRelaisModeles(null);
  await t.fermer();
});

const dep = (): DependancesAuth & DependancesJetons => ({
  base: t.base,
  config: () => ({}),
  attributsCookie: () => ({
    cookie_name: "mcpwebui_session",
    same_site: "lax",
    https_only: false,
    max_age: 86400,
  }),
  secret: () => "secret-de-test",
  jetonService: () => "",
  revoquerOauth: async () => 0,
});

const compose = (mode: "main" | "admin", modules: readonly CoreModule[]): Promise<Composition> =>
  composeCore(mode, t.base, journalMuet, dep(), { modules });

/** A module that hands the context of the composition to the test. */
function spy(): { module: CoreModule; ctx: () => CoreContext } {
  let seen: CoreContext | undefined;
  return {
    module: {
      name: "spy",
      wire: {
        jobs: (ctx) => {
          seen = ctx;
        },
      },
    },
    ctx: () => {
      if (seen === undefined) throw new Error("the spy module did not run");
      return seen;
    },
  };
}

describe("composition wiring", () => {
  it("the guards first in both processes, then the MCP bridge and the web previews in the chat alone", async () => {
    const probe = spy();
    const chat = await compose("main", [...CHAT_MODULES, probe.module]);
    const adminConsole = await compose("admin", CONSOLE_MODULES);
    expect([chat.extensions.length, adminConsole.extensions.length]).toEqual([5, 3]);
    for (const { extensions } of [chat, adminConsole]) {
      installed.length = 0;
      for (const extension of extensions.slice(0, 3)) await extension({} as never);
      expect(installed).toEqual(["installerMaintenance", "installerAuth", "installerRefusGeneriques"]);
    }
    const bridge = probe.ctx().require(BRIDGE);
    expect(chat.extensions[3]).toBe(bridge.extension);
    expect(chat.familles).toContain(bridge.famille);
  });

  it("the SSO configurations are one instance for all their readers", async () => {
    const probe = spy();
    await compose("main", [...CHAT_MODULES, probe.module]);
    const ctx = probe.ctx();
    expect(oidcConfigurations(ctx)).toBe(oidcConfigurations(ctx));
  });

  it("two compositions in one process get their own instances", async () => {
    const first = spy();
    const second = spy();
    await compose("main", [...CHAT_MODULES, first.module]);
    await compose("main", [...CHAT_MODULES, second.module]);
    expect(oidcConfigurations(first.ctx())).not.toBe(oidcConfigurations(second.ctx()));
    expect(first.ctx().require(METRICS_ENGINE)).not.toBe(second.ctx().require(METRICS_ENGINE));
  });

  it("a late field read before its stage fails the boot, naming the module and the stage", async () => {
    const early: CoreModule = { name: "early", wire: { auth: (ctx) => void ctx.events } };
    await expect(compose("main", [early])).rejects.toThrow(
      "early at auth: context field 'events' is read before the 'bus' stage",
    );
    const tooSoon: CoreModule = { name: "too-soon", wire: { relay: (ctx) => void ctx.require(JOBS) } };
    await expect(compose("main", [tooSoon])).rejects.toThrow("too-soon at relay: context object 'jobs'");
  });

  it("a published object is required only after it is provided, once", async () => {
    const probe = spy();
    await compose("main", [...CHAT_MODULES, probe.module]);
    expect(() => probe.ctx().provide(BRIDGE, probe.ctx().require(BRIDGE))).toThrow("provided twice");
    const missing: CoreModule = { name: "missing", wire: { auth: (ctx) => void ctx.require(BRIDGE) } };
    await expect(compose("main", [missing])).rejects.toThrow("missing at auth");
  });

  it("refuses a module list with a duplicate name", async () => {
    const a: CoreModule = { name: "same" };
    await expect(compose("main", [a, a])).rejects.toThrow("'same' is listed twice");
  });
});

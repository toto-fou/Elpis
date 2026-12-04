// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/composition-wiring.test.ts — what the composition shares and guards: extension order, shared instances, late-field reads, module list validation, one context per composition. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { oublierConfigurationAudit } from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { Composition } from "../../src/composition";
import { composer } from "../../src/composition";
import type { CoreContext, CoreModule } from "../../src/core-module";
import { BRIDGE } from "../../src/relay/routes";
import { metricsEngine } from "../../src/observability/routes";
import { oidcConfigurations } from "../../src/identity/oidc/configuration";
import { installerCrochetJournal } from "../../src/journal";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { installerDiffusion } from "../../src/llm/ports";
import { CORE_MODULES } from "../../src/modules";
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
let racine: string;
let auditIsole: string;
const auditAvant = process.env["ELPIS_AUDIT_DIR"];

beforeAll(() => {
  auditIsole = mkdtempSync(join(tmpdir(), "elpis-audit-wiring-"));
  process.env["ELPIS_AUDIT_DIR"] = auditIsole;
});

afterAll(() => {
  if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
  else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
  oublierConfigurationAudit();
  rmSync(auditIsole, { recursive: true, force: true });
});

beforeEach(async () => {
  installed.length = 0;
  racine = mkdtempSync(join(tmpdir(), "elpis-wiring-"));
  t = ouvrirBaseDeTest("sqlite");
  await initialiserBase(t.base);
});

afterEach(async () => {
  installerCrochetJournal(null);
  installerDiffusion(null);
  installerRelaisModeles(null);
  await t.fermer();
  rmSync(racine, { recursive: true, force: true });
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
  composer(mode, t.base, journalMuet, dep(), racine, { modules });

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
  it.each(["main", "admin"] as const)(
    "mode %s: extensions in order, the bridge extension last",
    async (mode) => {
      const probe = spy();
      const composition = await compose(mode, [...CORE_MODULES, probe.module]);
      expect(composition.extensions).toHaveLength(4);
      for (const extension of composition.extensions.slice(0, 3)) await extension({} as never);
      expect(installed).toEqual(["installerMaintenance", "installerAuth", "installerRefusGeneriques"]);
      const bridge = probe.ctx().require(BRIDGE);
      expect(composition.extensions.at(-1)).toBe(bridge.extension);
      expect(composition.familles).toContain(bridge.famille);
    },
  );

  it("the SSO configurations and the metrics engine are one instance for all their readers", async () => {
    const probe = spy();
    await compose("main", [...CORE_MODULES, probe.module]);
    const ctx = probe.ctx();
    expect(oidcConfigurations(ctx)).toBe(oidcConfigurations(ctx));
    expect(metricsEngine(ctx)).toBe(metricsEngine(ctx));
  });

  it("two compositions in one process get their own instances", async () => {
    const first = spy();
    const second = spy();
    await compose("main", [...CORE_MODULES, first.module]);
    await compose("main", [...CORE_MODULES, second.module]);
    expect(oidcConfigurations(first.ctx())).not.toBe(oidcConfigurations(second.ctx()));
    expect(metricsEngine(first.ctx())).not.toBe(metricsEngine(second.ctx()));
  });

  it("a late field read before its stage fails the boot, naming the module and the stage", async () => {
    const early: CoreModule = { name: "early", wire: { auth: (ctx) => void ctx.events } };
    await expect(compose("main", [early])).rejects.toThrow(
      "early at auth: context field 'events' is read before the 'bus' stage",
    );
    const tooSoon: CoreModule = { name: "too-soon", wire: { relay: (ctx) => void ctx.jobs } };
    await expect(compose("main", [tooSoon])).rejects.toThrow("too-soon at relay: context field 'jobs'");
  });

  it("a published object is required only after it is provided, once", async () => {
    const probe = spy();
    await compose("main", [...CORE_MODULES, probe.module]);
    expect(() => probe.ctx().provide(BRIDGE, probe.ctx().require(BRIDGE))).toThrow("provided twice");
    const missing: CoreModule = { name: "missing", wire: { auth: (ctx) => void ctx.require(BRIDGE) } };
    await expect(compose("main", [missing])).rejects.toThrow("missing at auth");
  });

  it("refuses a module list with a duplicate name or an empty modes list", async () => {
    const a: CoreModule = { name: "same" };
    await expect(compose("main", [a, a])).rejects.toThrow("'same' is listed twice");
    await expect(compose("main", [{ name: "nobody", modes: [] }])).rejects.toThrow("empty modes list");
  });

  it("the real module list is valid", () => {
    expect(new Set(CORE_MODULES.map((m) => m.name)).size).toBe(CORE_MODULES.length);
  });
});

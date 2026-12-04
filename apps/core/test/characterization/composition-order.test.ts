// SPDX-License-Identifier: MIT
/** apps/core/test/characterization/composition-order.test.ts — freezes the order of the boot side effects of composer() per APP_MODE: port installers, hooks, lifecycle registrations, mounted family order, and the startup failure behaviour. */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { DependancesAuth, DependancesJetons } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { oublierConfigurationAudit } from "@elpis/security";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import { composer } from "../../src/composition";
import { CycleDeVie } from "../../src/cycle";
import { installerCrochetJournal } from "../../src/journal";
import type { Journal } from "../../src/journal";
import { installerRelaisModeles } from "../../src/llm/cache-modeles";
import { installerDiffusion } from "../../src/llm/ports";
import { journalMuet } from "../aides";

const calls = vi.hoisted(() => ({ order: [] as string[], failOn: null as string | null }));

/** Wraps the named exports of a module so each call is recorded (and can be made to fail) before the real one runs. */
function recording<T extends Record<string, unknown>>(mod: T, names: readonly string[]): T {
  const wrapped: Record<string, unknown> = { ...mod };
  for (const name of names) {
    const real = mod[name] as (...args: unknown[]) => unknown;
    wrapped[name] = (...args: unknown[]): unknown => {
      calls.order.push(name);
      if (calls.failOn === name) throw new Error(`injected failure in ${name}`);
      return real(...args);
    };
  }
  return wrapped as T;
}

vi.mock("@elpis/mcp", async (orig) => recording(await orig<Record<string, unknown>>(), ["brancherGardeUrl"]));
vi.mock("../../src/secrets/mcp", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherCoffreMcpDuCore"]),
);
vi.mock("../../src/memory", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["installerComptesMemoire", "installerIndexSessions"]),
);
vi.mock("../../src/skills/ports", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["installerComptesSkills"]),
);
vi.mock("../../src/bureau", async (orig) =>
  recording(await orig<Record<string, unknown>>(), [
    "installerPrimitivesBureau",
    "installerAncres",
    "installerComptesBureau",
  ]),
);
vi.mock("../../src/routines/meneur", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["installerMeneur"]),
);
vi.mock("../../src/routines/planificateur", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["installerPlanificateur"]),
);
vi.mock("../../src/ops/purge-revocations", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherPurgeRevocations"]),
);
vi.mock("../../src/identity/oidc/rechauffement", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["maintenirDecouvertesChaudes"]),
);
vi.mock("../../src/observability/demarrage", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherMoteurMetriques"]),
);
vi.mock("../../src/notifications/envoi", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["installerPublicationNotifications"]),
);
vi.mock("../../src/rag/service", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherIndexationRag"]),
);
vi.mock("../../src/jobs/branchements", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherJobs"]),
);
vi.mock("../../src/observability/journal-acces", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherHistoriqueJournal"]),
);
vi.mock("../../src/llm/branchement", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherLlm", "brancherDiffusionLlm"]),
);
vi.mock("../../src/loop/branchements", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherBoucle"]),
);
vi.mock("../../src/context/branchements", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherContexte"]),
);
vi.mock("../../src/executions/branchements", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherExecutions"]),
);
vi.mock("../../src/turn/branchements", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherTour"]),
);
vi.mock("../../src/observability/branchements", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherObservabilite"]),
);
vi.mock("../../src/tools/mcp/clients", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["brancherOutilsMcp", "brancherInvalidationOutils"]),
);
vi.mock("../../src/voice/ports", async (orig) =>
  recording(await orig<Record<string, unknown>>(), ["installerClientVoix"]),
);
vi.mock("../../src/tools/mcp/en-processus", async (orig) =>
  recording(await orig<Record<string, unknown>>(), [
    "creerServeurEnProcessus",
    "enregistrerFamillesEnProcessus",
  ]),
);

/** Cycle that records every registration, in order, next to the port installers; abort listeners on its signal included. */
class CycleEnregistreur extends CycleDeVie {
  constructor(journal: Journal) {
    super(journal);
    const signal = this.signalArret;
    const real = signal.addEventListener.bind(signal) as (type: string, ...rest: unknown[]) => void;
    (signal as { addEventListener: unknown }).addEventListener = (type: string, ...rest: unknown[]): void => {
      calls.order.push(`abort listener: ${type}`);
      real(type, ...rest);
    };
  }

  override auDemarrage(
    nom: string,
    executer: () => unknown,
    options: { modes?: readonly string[]; arrierePlan?: boolean } = {},
  ): void {
    const modes = options.modes ? ` modes=${options.modes.join(",")}` : "";
    calls.order.push(`startup: ${nom}${modes}${options.arrierePlan ? " background" : ""}`);
    super.auDemarrage(nom, executer as () => Promise<void>, options as never);
  }
  override alArret(nom: string, executer: () => unknown): void {
    calls.order.push(`stop: ${nom}`);
    super.alArret(nom, executer as () => Promise<void>);
  }
}

let t: BaseDeTest;
let racine: string;
let auditIsole: string;
const auditAvant = process.env["ELPIS_AUDIT_DIR"];
const optionalWirings = ["MCP_PREWARM", "BROWSER_CHILD_CLEANUP"] as const;
const optionalAvant = optionalWirings.map((k) => process.env[k]);

beforeAll(() => {
  auditIsole = mkdtempSync(join(tmpdir(), "elpis-audit-order-"));
  process.env["ELPIS_AUDIT_DIR"] = auditIsole;
  // The test setup switches these two off; they only register lifecycle tasks that never run here.
  for (const k of optionalWirings) delete process.env[k];
});

afterAll(() => {
  optionalWirings.forEach((k, i) => {
    const v = optionalAvant[i];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  });
  if (auditAvant === undefined) delete process.env["ELPIS_AUDIT_DIR"];
  else process.env["ELPIS_AUDIT_DIR"] = auditAvant;
  oublierConfigurationAudit();
  rmSync(auditIsole, { recursive: true, force: true });
});

beforeEach(async () => {
  calls.order.length = 0;
  calls.failOn = null;
  racine = mkdtempSync(join(tmpdir(), "elpis-order-"));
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

const composerAvecCycle = (mode: "main" | "admin") =>
  composer(mode, t.base, journalMuet, dep(), racine, { cycle: new CycleEnregistreur(journalMuet) });

describe("composer(): boot side effects", () => {
  it.each(["main", "admin"] as const)(
    "mode %s: order of installers, hooks and lifecycle registrations",
    async (mode) => {
      await composerAvecCycle(mode);
      await expect(`${calls.order.join("\n")}\n`).toMatchFileSnapshot(`./composition-order-${mode}.txt`);
    },
  );

  it.each(["main", "admin"] as const)("mode %s: mounted families, in registration order", async (mode) => {
    const composition = await composerAvecCycle(mode);
    const noms = composition.familles.map((f) => f.nom);
    await expect(`${noms.join("\n")}\n`).toMatchFileSnapshot(`./composition-families-${mode}.txt`);
  });

  it.each(["main", "admin"] as const)("mode %s: extensions and guards", async (mode) => {
    const composition = await composerAvecCycle(mode);
    expect({
      extensions: composition.extensions.length,
      gardes: Object.keys(composition.gardes).sort(),
    }).toMatchSnapshot();
  });
});

describe("composer(): startup failure", () => {
  it("a failing wiring step rejects composer() with its own error and stops the later steps", async () => {
    calls.failOn = "brancherBoucle";
    await expect(composerAvecCycle("main")).rejects.toThrow("injected failure in brancherBoucle");
    expect(calls.order.at(-1)).toBe("brancherBoucle");
    expect(calls.order).not.toContain("brancherContexte");
  });

  it("a failing port installer stops composer() before the lifecycle is wired", async () => {
    calls.failOn = "installerComptesMemoire";
    await expect(composerAvecCycle("admin")).rejects.toThrow("injected failure in installerComptesMemoire");
    expect(calls.order.filter((c) => c.startsWith("startup:") || c.startsWith("stop:"))).toEqual([]);
  });
});

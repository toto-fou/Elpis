// SPDX-License-Identifier: MIT
/** apps/toolhost/test/closed.test.ts — before a tool of the sandbox runs, what the core tells it is closed; nothing told, or told by a client with its own token: untouched; a failure: the tool does not run. Which agent serves the account's pages, the assistant and git. */
import path from "node:path";

import { overrideConfig } from "@elpis/config";
import type { ToolDefinition } from "@elpis/mcp-tools";
import { withToken } from "@elpis/mcp-tools/test";
import {
  bacDuCompte,
  definirFabriqueAgent,
  ExecError,
  resetUserSandboxCache,
  UserSandbox,
} from "@elpis/sandbox";
import { avecIdentite, creerIdentite } from "@elpis/security";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BAC_DU_COMPTE } from "../src/apercu-fichiers";
import { REGISTRY_SANDBOX } from "../src/files/common";
import { AgentClient } from "../src/files";
import { closedFirst } from "../src/mcp/closed";
import { NATIVE_FACTORIES } from "../src/mcp/registry";
import { dossierTemporaire } from "./files/aides";

const BOB = creerIdentite({ user_id: 41, username: "bob" });
let restore: () => void = () => undefined;
let clean: () => void = () => undefined;
/** What happened, in order. */
let seen: unknown[] = [];

beforeEach(() => {
  const [tmp, remove] = dossierTemporaire("elpis-closed-");
  clean = remove;
  restore = overrideConfig({ SANDBOX_DIR: path.join(tmp, "sb") });
  definirFabriqueAgent((sandbox) => new AgentClient(sandbox));
  seen = [];
  vi.spyOn(UserSandbox.prototype, "close").mockImplementation(async function (this: UserSandbox, paths) {
    seen.push([this.containerName, paths]);
  });
});
afterEach(() => {
  vi.restoreAllMocks();
  resetUserSandboxCache(41);
  definirFabriqueAgent(null);
  restore();
  clean();
});

const tool = closedFirst({
  nom: "probe",
  famille: "fs",
  definition: { name: "probe", description: "", inputSchema: { type: "object" } },
  signature: {},
  traiter: () => {
    seen.push("ran");
    return { ok: true };
  },
} as unknown as ToolDefinition);
const run = (meta: Record<string, unknown> | null) =>
  avecIdentite(BOB, async () =>
    (tool.traiter as (...a: unknown[]) => unknown)({}, { meta: meta && { username: "bob", ...meta } }, {}),
  );

describe("closedFirst", () => {
  it("closes what the call is told, then runs it; an empty list gives everything back", async () => {
    expect(await run({ closed: ["/work/app"] })).toEqual({ ok: true });
    await run({ closed: [] });
    expect(seen).toEqual([["elpis-sb-bob", ["/work/app"]], "ran", ["elpis-sb-bob", []], "ran"]);
  });

  it("nothing told, or told by a client with a token of its own: the sandbox is left as it is", async () => {
    await run({});
    await run(null);
    const token = {
      token: "t",
      clientId: "cid",
      scopes: [],
      claims: { username: "bob", trusted_meta: false },
    };
    await withToken(token as never, () => run({ closed: [] }));
    expect(seen).toEqual(["ran", "ran", "ran"]);
  });

  it("what cannot be closed or read keeps the tool from running", async () => {
    vi.mocked(UserSandbox.prototype.close).mockRejectedValueOnce(new Error("no container"));
    for (const closed of [["/work/app"], "/work/app"])
      expect(await run({ closed })).toMatchObject({ ok: false, error: "rules_not_applied" });
    expect(seen).toEqual([]);
    // A sandbox that cannot start says why, as the tool itself would have.
    vi.mocked(UserSandbox.prototype.close).mockRejectedValueOnce(new ExecError("Image still loading."));
    expect(await run({ closed: ["/work/app"] })).toMatchObject({
      message: expect.stringMatching(/as the user's rules ask\. Image still loading\.$/u),
    });
    // Nothing to close: a sandbox that does not answer is for the tool itself to tell.
    vi.mocked(UserSandbox.prototype.close).mockRejectedValueOnce(new Error("no container"));
    expect(await run({ closed: [] })).toEqual({ ok: true });
  });

  it("every tool that works in the sandbox goes through it", async () => {
    const families = Object.entries(NATIVE_FACTORIES).filter(([name]) => name !== "desktop");
    vi.mocked(UserSandbox.prototype.close).mockRejectedValue(new Error("no container"));
    let tools = 0;
    for (const [, make] of families)
      for (const t of make({} as never).outils) {
        tools++;
        const call = t.traiter as (...a: unknown[]) => unknown;
        const meta = { username: "bob", closed: ["/work/app"] };
        expect([t.nom, await avecIdentite(BOB, async () => call({}, { meta }, {}))]).toMatchObject([
          t.nom,
          { error: "rules_not_applied" },
        ]);
      }
    expect(tools).toBeGreaterThan(20);
  });
});

describe("agent of the account's own pages", () => {
  it("theirs once something is closed; the assistant's for what it asked itself, for git where it can write, for the web preview", async () => {
    await avecIdentite(BOB, async () => {
      const sandbox = await bacDuCompte(41, "bob");
      const agent = REGISTRY_SANDBOX.agent;
      expect(await agent(41)).toBe(sandbox.agent);
      vi.spyOn(sandbox, "ownUser").mockReturnValue("10001:10004");
      vi.spyOn(sandbox, "isClosed").mockImplementation((file) => file.startsWith("/work/app"));
      expect(sandbox.ownAgent).not.toBe(sandbox.agent);
      expect(await agent(41)).toBe(sandbox.ownAgent);
      expect(await agent(41, { assistant: true })).toBe(sandbox.agent);
      expect(await agent(41, { git: "other" })).toBe(sandbox.agent);
      expect(await agent(41, { git: "" })).toBe(sandbox.agent);
      expect(await agent(41, { git: "app/lib" })).toBe(sandbox.ownAgent);
      expect(await BAC_DU_COMPTE.agent(41)).toBe(sandbox.agent);
    });
  });
});

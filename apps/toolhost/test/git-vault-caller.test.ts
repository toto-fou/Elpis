// SPDX-License-Identifier: MIT
/** apps/toolhost/test/git-vault-caller.test.ts — caller of a git tool signed as the host signs it (`_meta` of the core loop → identity of the call → callback account): vault policy (sub-agents, routines) applied by the core to the token, its presence and the PR, journal with the conversation and the run, short cache separated per caller (SQLite, PostgreSQL if ELPIS_TEST_PG). */
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser, creerGardes, dependancesParDefaut, installerAuth } from "@elpis/auth";
import type { Dict } from "@elpis/common";
import { surchargerConfig } from "@elpis/config";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest, PG_DE_TEST } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import type { CallbackAccount } from "../src/files";
import {
  avecIdentite,
  configurerCoffre,
  configureAudit,
  fromMeta,
  oublierConfigurationAudit,
} from "@elpis/security";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  appTest,
  buildCallMeta,
  createConnector,
  creerFamilleInterneToolhost,
  getConnector,
  journalMuet as journalCore,
  modifierSecret,
  runChatKey,
} from "@elpis/core/test";
import { callerOf, GitAccount } from "../src/mcp/git/common";
import { ClientRappel } from "../src/rappel";
import { journalMuet } from "./aides";

const ENGINES = PG_DE_TEST ? (["sqlite", "postgres"] as const) : (["sqlite"] as const);
const SVC = "svc-appelant-git";
const REPO_URL = "https://forge.example/o/r.git";

describe.each(ENGINES)("caller of a git tool signed as the host signs it (%s)", (engine) => {
  let t: BaseDeTest;
  let app: FastifyInstance;
  let callback: ClientRappel;
  let folder = "";
  let journal = "";
  let bob = 0;
  let sid = 0;
  let restore: () => void = () => undefined;
  const actor = (): { userId: number; username: string } => ({ userId: bob, username: "bob" });

  /** Security journal events of an action. */
  const events = (action: string): Dict[] =>
    readdirSync(journal)
      .filter((n) => n.endsWith(".jsonl"))
      .flatMap((n) => readFileSync(join(journal, n), "utf8").split("\n"))
      .filter((l) => l.startsWith("{"))
      .map((l) => JSON.parse(l) as Dict)
      .filter((l) => l["action"] === action);

  const useCount = async (): Promise<number> =>
    Number(
      (await t.base.get<{ n: number }>("SELECT use_count AS n FROM vault_secrets WHERE id = ?", [sid]))?.n,
    );

  /** `_meta` set by the core loop for a local call (chat, sub-agent, routine run). */
  const meta = (chatId: string, child: string | null = null): Dict =>
    buildCallMeta({
      isLocal: true,
      username: "bob",
      chatId,
      liveShell: false,
      callId: "call-1",
      runLogTok: "jeton-run",
      userId: bob,
      subagent: child === null ? null : { type: "explore", id: child, read_only: true },
    }) as Dict;

  /** Callback account as the host builds it: call identity set from the `_meta`, caller read by the git family. */
  const account = (m: Dict): CallbackAccount =>
    avecIdentite(fromMeta(m), () =>
      new GitAccount("bob", null, callback, callerOf({ meta: m })).callbackAccount(bob),
    );

  const setPolicy = (p: { subagents: boolean; routines: boolean }): Promise<unknown> =>
    modifierSecret(t.base, bob, sid, { policy: p }, actor());

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-git-appelant-"));
    journal = join(folder, "journal");
    mkdirSync(journal);
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(folder, "absente.key"),
      repli: join(folder, ".vault.key"),
    });
    configureAudit({ service: "main", auditDir: journal, hmacKeyPath: "/nonexistent" });
    restore = surchargerConfig({ LOCAL_MCP_TOKEN: SVC });
    t = ouvrirBaseDeTest(engine);
    await initialiserBase(t.base);
    bob = await createUser(t.base, "bob", "mdp-bob");
    const cid = await createConnector(
      t.base,
      bob,
      "generic",
      "forge.example",
      { token: "tok-appelant", username: "ci" },
      actor(),
    );
    sid = Number((await getConnector(t.base, bob, cid))?.secret_id);
    const auth = { ...dependancesParDefaut(t.base, () => SVC) };
    app = await appTest({
      familles: [creerFamilleInterneToolhost({ auth, journal: journalCore })],
      gardes: creerGardes(auth),
      extensions: [(a) => installerAuth(a, auth)],
    });
    await app.listen({ port: 0, host: "127.0.0.1" });
    callback = new ClientRappel({
      appUrl: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}`,
      jeton: SVC,
      journal: journalMuet,
    });
  });

  afterAll(async () => {
    restore();
    oublierConfigurationAudit();
    app.server.closeAllConnections();
    await app.close();
    await t.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  it("sub-agents and routines refused by the policy: no token (the parent's cached entry is not used), no presence; refusal journaled with the sub-agent and the run; only the chat counts a use", async () => {
    await setPolicy({ subagents: false, routines: false });
    const chat = account(meta("chat-1"));
    const child = account(meta("chat-1#task-a1", "a1"));
    const routine = account(meta(runChatKey(4, 9)));
    const routineChild = account(meta(`${runChatKey(4, 9)}#task-b2`, "b2"));
    expect(chat).toEqual({ user_id: bob, username: "bob", chat_id: "chat-1" });
    expect(child).toMatchObject({ chat_id: "chat-1#task-a1", subagent: { type: "explore", id: "a1" } });
    expect(await callback.gitCredential(chat, REPO_URL)).toMatchObject({
      token: "tok-appelant",
      username: "ci",
    });
    for (const c of [child, routine, routineChild])
      expect(await callback.gitCredential(c, REPO_URL), JSON.stringify(c)).toBeNull();
    expect(await useCount()).toBe(1);
    expect(events("vault.secret.used").at(-1)).toMatchObject({
      user_id: bob,
      details: { usage: "git", chat_id: "chat-1", run: null, subagent: false },
    });
    const refusals = events("vault.secret.refused").slice(-3);
    expect(refusals.map((e) => e["details"])).toEqual([
      expect.objectContaining({
        code: "secret_not_attached",
        chat_id: "chat-1#task-a1",
        run: null,
        subagent: true,
      }),
      expect.objectContaining({
        code: "secret_not_attached",
        chat_id: "routine:4:run:9",
        run: "routine:4:run:9",
        subagent: false,
      }),
      expect.objectContaining({ code: "secret_not_attached", run: "routine:4:run:9", subagent: true }),
    ]);
    expect(await callback.identifiantGitDisponible(chat, REPO_URL)).toBe(true);
    for (const c of [child, routine, routineChild])
      expect(await callback.identifiantGitDisponible(c, REPO_URL)).toBe(false);
    expect(await useCount()).toBe(1);
  });

  it("PR opened for a refused sub-agent: fallback without a token; for the chat: token read (generic connector, no API)", async () => {
    await setPolicy({ subagents: false, routines: false });
    const request = {
      remote_url: REPO_URL,
      head: "agent/x",
      base: "main",
      title: "t",
      body: "",
      draft: true,
    };
    const before = await useCount();
    expect(await callback.ouvrirPr(account(meta("chat-2#task-c3", "c3")), request)).toMatchObject({
      outcome: "fallback",
    });
    expect(await useCount()).toBe(before);
    expect(await callback.ouvrirPr(account(meta("chat-2")), request)).toMatchObject({ outcome: "no_api" });
    expect(await useCount()).toBe(before + 1);
  });

  it("policy that allows them: sub-agent and routine read the token, journal with the sub-agent and the run", async () => {
    await setPolicy({ subagents: true, routines: true });
    callback.viderCache();
    expect((await callback.gitCredential(account(meta("chat-3#task-d4", "d4")), REPO_URL))?.["token"]).toBe(
      "tok-appelant",
    );
    expect(events("vault.secret.used").at(-1)).toMatchObject({ details: { subagent: true, run: null } });
    expect((await callback.gitCredential(account(meta(runChatKey(5, 1))), REPO_URL))?.["token"]).toBe(
      "tok-appelant",
    );
    expect(events("vault.secret.used").at(-1)).toMatchObject({
      details: { subagent: false, run: "routine:5:run:1", chat_id: "routine:5:run:1" },
    });
  });
});

// SPDX-License-Identifier: MIT
/** apps/core/test/git/connector-rows.test.ts — stored git accounts as the server reads them: the columns of a row, a token the vault cannot decrypt, which account serves which repository address (stored form × address asked), the scopes the sandbox Git rule is built from, and the import of the legacy credentials file. */
import { randomBytes } from "node:crypto";

import { createUser } from "@elpis/auth";
import { brancherJournal } from "@elpis/common";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

import {
  userContext,
  createConnector,
  findForHost,
  getConnector,
  listConnectors,
  listConnectorScopes,
  resolveGitCredential,
} from "../../src/git/connectors";
import { importLegacyGitCredentials, saveGitCredential } from "../../src/git/resolver";

interface Seed {
  readonly label: string;
  readonly type: string;
  readonly host: string;
  readonly path?: string;
  readonly apiBase?: string;
  /** Raw column writes after the account is created (the stored form under test). */
  readonly raw?: Readonly<Record<string, string | number | null>>;
}

/** Accounts of the owner, with the stored form each one exercises. */
const SEEDS: readonly Seed[] = [
  { label: "github", type: "github", host: "github.com", path: "" },
  { label: "mixed", type: "gitea", host: "mixed.example", raw: { host: "Mixed.Example" } },
  { label: "dot", type: "gitea", host: "dot.example", raw: { host: "dot.example." } },
  { label: "lan", type: "gitea", host: "git.lan:8443" },
  { label: "gl-all", type: "gitlab", host: "gitlab.acme.io", path: "" },
  { label: "gl-g", type: "gitlab", host: "gitlab.acme.io", path: "g" },
  { label: "gl-sub", type: "gitlab", host: "gitlab.acme.io", path: "g/sub" },
  { label: "generic", type: "generic", host: "gen.example", path: "Org/Repo" },
  { label: "text-secret", type: "github", host: "odd.example", raw: { secret_id: "abc" } },
  { label: "dangling", type: "github", host: "dangling.example", raw: { secret_id: 99999 } },
  { label: "inactive", type: "github", host: "inactive.example", raw: { path: null } },
  { label: "text-dates", type: "github", host: "dates.example", raw: { created_at: "x", last_used: "y" } },
  { label: "plain-api", type: "gitlab", host: "plain.example", apiBase: "http://plain.example/api/v4" },
];

/** Repository addresses asked, in the forms a clone can use. */
const ASKED: readonly string[] = [
  "https://github.com/o/r.git",
  "https://GitHub.com/o/r",
  "https://github.com:443/o/r",
  "https://github.com./o/r",
  "https://u:p@github.com/o/r",
  "git@github.com:o/r.git",
  "http://github.com/o/r",
  "https://mixed.example/o/r",
  "https://Mixed.Example/o/r",
  "https://dot.example/o/r",
  "https://dot.example./o/r",
  "https://git.lan:8443/o/r",
  "https://git.lan/o/r",
  "http://git.lan:8443/o/r",
  "https://gitlab.acme.io/g/sub/r",
  "https://gitlab.acme.io/g/other/r",
  "https://gitlab.acme.io/other/r",
  "https://gitlab.acme.io/g",
  "https://gitlab.acme.io/G/Sub/R",
  "https://gen.example/Org/Repo",
  "https://gen.example/org/repo",
  "https://odd.example/o/r",
  "https://dangling.example/o/r",
  "https://inactive.example/o/r",
  "https://dates.example/o/r",
  "http://plain.example/o/r",
  "https://plain.example/o/r",
];

/** Address asked → label of the account whose token is handed over (`null`: none). */
const SERVED: Readonly<Record<string, string | null>> = {
  "https://github.com/o/r.git": "github",
  "https://GitHub.com/o/r": "github",
  "https://github.com:443/o/r": "github",
  "https://github.com./o/r": null,
  "https://u:p@github.com/o/r": "github",
  "git@github.com:o/r.git": "github",
  "http://github.com/o/r": null,
  "https://mixed.example/o/r": null,
  "https://Mixed.Example/o/r": null,
  "https://dot.example/o/r": null,
  "https://dot.example./o/r": null,
  "https://git.lan:8443/o/r": null,
  "https://git.lan/o/r": null,
  "http://git.lan:8443/o/r": null,
  "https://gitlab.acme.io/g/sub/r": "gl-sub",
  "https://gitlab.acme.io/g/other/r": "gl-g",
  "https://gitlab.acme.io/other/r": "gl-all",
  "https://gitlab.acme.io/g": "gl-g",
  "https://gitlab.acme.io/G/Sub/R": "gl-sub",
  "https://gen.example/Org/Repo": "generic",
  "https://gen.example/org/repo": null,
  "https://odd.example/o/r": null,
  "https://dangling.example/o/r": null,
  "https://inactive.example/o/r": null,
  "https://dates.example/o/r": null,
  "http://plain.example/o/r": null,
  "https://plain.example/o/r": null,
};

describe("stored git accounts: rows, verdicts and scopes", () => {
  let t: BaseDeTest;
  let uid = 0;
  const ids = new Map<string, number>();
  const actor = { userId: 0, username: "alice" };

  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "alice", "mdp-alice", { isAdmin: 0 });
    actor.userId = uid;
    for (const s of SEEDS) {
      const id = await createConnector(
        t.base,
        uid,
        s.type,
        s.host,
        {
          token: `tok-${s.label}`,
          label: s.label,
          ...(s.path === undefined ? { path: s.label } : { path: s.path }),
          ...(s.apiBase === undefined ? {} : { apiBase: s.apiBase }),
        },
        actor,
      );
      ids.set(s.label, id);
      for (const [col, v] of Object.entries(s.raw ?? {}))
        await t.base.run(`UPDATE git_connectors SET ${col} = ? WHERE id = ?`, [v, id]);
    }
  });

  afterAll(async () => t.fermer());

  const labelOf = (id: number | undefined): string | null => [...ids].find(([, v]) => v === id)?.[0] ?? null;

  it("address asked → account served (stored form × address)", async () => {
    const got: Record<string, string | null> = {};
    for (const url of ASKED) {
      const c = await resolveGitCredential(t.base, uid, url, userContext(actor));
      got[url] = c === null ? null : labelOf(c.connector_id);
    }
    expect(got).toEqual(SERVED);
  });

  it("the account of another owner is never served", async () => {
    const other = await createUser(t.base, "bob", "mdp-bob", { isAdmin: 0 });
    for (const url of ASKED)
      expect(await resolveGitCredential(t.base, other, url, userContext(actor)), url).toBeNull();
  });

  it("scopes of the accounts (the sandbox Git rule)", async () => {
    const scopes = (await listConnectorScopes(t.base, uid))
      .map((s) => `${s.host}|${s.path}|${s.exact}`)
      .sort();
    expect(scopes).toEqual([
      "Mixed.Example|mixed|false",
      "dangling.example|dangling|false",
      "dates.example|text-dates|false",
      "dot.example.|dot|false",
      "gen.example|Org/Repo|true",
      "git.lan:8443|lan|false",
      "github.com||false",
      "gitlab.acme.io|g/sub|false",
      "gitlab.acme.io|g|false",
      "gitlab.acme.io||false",
      "inactive.example|inactive|false",
      "plain.example|plain-api|false",
    ]);
  });

  it("public view of the rows and typed columns of a row", async () => {
    const view: Record<string, unknown> = {};
    for (const c of await listConnectors(t.base, uid)) {
      const label = c["label"] as string;
      view[label] = {
        path: c["path"],
        has_token: c["has_token"],
        token_unreadable: c["token_unreadable"],
        created_at: c["created_at"] === null ? null : "number",
        last_used: c["last_used"] === null ? null : "number",
      };
    }
    expect(view).toMatchObject({
      github: {
        path: "",
        has_token: true,
        token_unreadable: false,
        created_at: "number",
        last_used: "number",
      },
      inactive: { path: null, has_token: true, token_unreadable: false },
      dangling: { path: "dangling", has_token: false, token_unreadable: false },
      "text-dates": { created_at: null, last_used: null },
    });
    const row = await getConnector(t.base, uid, ids.get("github") as number);
    expect(row).toMatchObject({ host: "github.com", provider_type: "github", path: "", username: "" });
    expect(typeof row?.id === "number" && typeof row.owner_user_id === "number").toBe(true);
    expect(typeof row?.secret_id).toBe("number");
    expect(view).not.toHaveProperty("text-secret");
    expect(await getConnector(t.base, uid, ids.get("text-secret") as number)).toBeNull();
    expect((await getConnector(t.base, uid, ids.get("dangling") as number))?.secret_id).toBe(99999);
    expect(
      (await findForHost(t.base, uid, { scheme: "https", host: "gitlab.acme.io" })).accounts
        .map((c) => c.path)
        .sort(),
    ).toEqual(["", "g", "g/sub"]);
  });

  it("once the key of the vault has changed, a token is unreadable, not absent; the trace does not hold it", async () => {
    const warn = vi.fn();
    brancherJournal(() => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }));
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    expect((await listConnectors(t.base, uid)).find((c) => c["label"] === "github")).toMatchObject({
      has_token: false,
      token_unreadable: true,
    });
    expect(warn).toHaveBeenCalledWith(
      expect.stringMatching(/\[git\] connector \d+ \(github\.com\) token unreadable/),
    );
    expect(JSON.stringify(warn.mock.calls)).not.toContain("tok-");
  });
});

/** The legacy file forms and what they import: `[name, file text or value, result, accounts created as host|user|type]`. */
const LEGACY: readonly (readonly [string, unknown, number, readonly string[]])[] = [
  ["a provider key with a user", { github: { token: "t", user: "u" } }, 1, ["github.com|u|github"]],
  [
    "provider key in any case",
    { GitLab: { token: "t" }, BitBucket: { token: "t" } },
    2,
    ["gitlab.com||gitlab", "bitbucket.org||bitbucket-cloud"],
  ],
  ["unknown provider key without address", { corp: { token: "t" } }, 0, []],
  [
    "address gives the host and its port, user info dropped",
    { x: { token: "t", url: "https://u:p@Git.Acme.IO:8443/p" } },
    1,
    ["git.acme.io:8443||generic"],
  ],
  ["address that does not read", { github: { token: "t", url: "http://[::1" } }, 0, []],
  [
    "two entries for one server: the first one",
    { gitlab: { token: "a", url: "https://g.lan/x" }, other: { token: "b", url: "https://g.lan/y" } },
    1,
    ["g.lan||gitlab"],
  ],
  ["token is trimmed, never empty", { github: { token: "  t  " } }, 1, ["github.com||github"]],
  ["empty or missing token", { github: { token: "" }, gitlab: {}, bitbucket: { token: null } }, 0, []],
  ["token of the wrong type: number", { github: { token: 5 } }, -1, []],
  ["token of the wrong type: true", { github: { token: true } }, -1, []],
  ["token of the wrong type: list", { github: { token: ["a"] } }, -1, []],
  ["token of the wrong type: object", { github: { token: { a: 1 } } }, -1, []],
  [
    "falsy tokens 0, false, [] (refused: they are not text)",
    { github: { token: 0 }, gitlab: { token: false }, bitbucket: { token: [] } },
    -1,
    [],
  ],
  ["address of the wrong type", { github: { token: "t", url: 5 } }, -1, []],
  ["user as a number (refused)", { github: { token: "t", user: 5 } }, -1, []],
  ["user true (refused)", { github: { token: "t", user: true } }, -1, []],
  ["user false (refused)", { github: { token: "t", user: false } }, -1, []],
  [
    "user null or absent",
    { github: { token: "t", user: null }, gitlab: { token: "t" } },
    2,
    ["github.com||github", "gitlab.com||gitlab"],
  ],
  ["user as a list", { github: { token: "t", user: ["a"] } }, -1, []],
  ["user as an object", { github: { token: "t", user: { a: 1 } } }, -1, []],
  [
    "entries that are not objects are skipped",
    { github: "x", gitlab: 5, bitbucket: null, other: ["a"] },
    0,
    [],
  ],
  [
    "the entry after a good one is bad (nothing is created)",
    { github: { token: "t" }, gitlab: { token: 5 } },
    -1,
    [],
  ],
  ["top level that is not an object", ["a"], 0, []],
  ["empty object", {}, 0, []],
  ["key __proto__ without address", JSON.parse('{"__proto__":{"token":"t"}}') as unknown, 0, []],
];

describe("legacy credentials file: forms → import result", () => {
  let t: BaseDeTest;
  let n = 0;
  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
  });
  afterAll(async () => t.fermer());

  it.each(LEGACY)("%s", async (_name, file, result, created) => {
    const uid = await createUser(t.base, `legacy${n++}`, "mdp-legacy", { isAdmin: 0 });
    const data = Buffer.from(typeof file === "string" ? file : JSON.stringify(file));
    expect(await importLegacyGitCredentials(t.base, uid, data, { userId: uid, username: "x" })).toBe(result);
    const rows = await t.base.all<{ host: string; username: string; provider_type: string }>(
      "SELECT host, username, provider_type FROM git_connectors WHERE owner_user_id = ? ORDER BY id",
      [uid],
    );
    expect(rows.map((r) => `${r.host}|${r.username}|${r.provider_type}`)).toEqual(created);
  });

  it("a file that is not JSON, and a host already present", async () => {
    const uid = await createUser(t.base, `legacy${n++}`, "mdp-legacy", { isAdmin: 0 });
    const actor = { userId: uid, username: "x" };
    expect(await importLegacyGitCredentials(t.base, uid, Buffer.from("{"), actor)).toBe(0);
    await createConnector(t.base, uid, "github", "github.com", { token: "real" }, actor);
    const data = Buffer.from(JSON.stringify({ github: { token: "t" } }));
    expect(await importLegacyGitCredentials(t.base, uid, data, actor)).toBe(0);
    let refused = 0;
    const other = Buffer.from(JSON.stringify({ gitlab: { token: "t" } }));
    expect(
      await importLegacyGitCredentials(t.base, uid, other, actor, {
        admitted: () => Promise.resolve(false),
        onRefused: () => void (refused += 1),
      }),
    ).toBe(0);
    expect(refused).toBe(1);
  });
});

describe("an account row that cannot be read", () => {
  let t: BaseDeTest;
  let uid = 0;
  const actor = { userId: 0, username: "carol" };
  beforeAll(async () => {
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: "/nonexistent/vault.key",
      repli: "/nonexistent/.vault.key",
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "carol", "mdp-carol", { isAdmin: 0 });
    actor.userId = uid;
  });
  afterAll(async () => t.fermer());

  it("blocks every credential of its host (the account it hides could be the more precise one) and keeps the other hosts", async () => {
    const a = await createConnector(t.base, uid, "gitlab", "g.example", { token: "t-all", path: "" }, actor);
    const b = await createConnector(
      t.base,
      uid,
      "gitlab",
      "g.example",
      { token: "t-org", path: "org" },
      actor,
    );
    await createConnector(t.base, uid, "github", "other.example", { token: "t-o", path: "" }, actor);
    const ask = async (url: string): Promise<number | null> =>
      (await resolveGitCredential(t.base, uid, url, userContext(actor)))?.connector_id ?? null;
    expect(await ask("https://g.example/org/r")).toBe(b);
    expect(await ask("https://g.example/x/r")).toBe(a);
    await t.base.run("UPDATE git_connectors SET secret_id = 'abc' WHERE id = ?", [b]);
    expect(await ask("https://g.example/org/r")).toBeNull();
    expect(await ask("https://g.example/x/r")).toBeNull();
    expect(await ask("https://other.example/o/r")).not.toBeNull();
    expect((await findForHost(t.base, uid, { scheme: "https", host: "g.example" })).unreadable).toBe(1);
  });

  it("is never rewritten by a read, and the vault reference stays as stored", async () => {
    const id = await createConnector(t.base, uid, "github", "keep.example", { token: "t" }, actor);
    await t.base.run("UPDATE git_connectors SET secret_id = 'abc' WHERE id = ?", [id]);
    await listConnectors(t.base, uid);
    await listConnectorScopes(t.base, uid);
    await getConnector(t.base, uid, id);
    expect(await t.base.get("SELECT secret_id FROM git_connectors WHERE id = ?", [id])).toEqual({
      secret_id: "abc",
    });
  });

  it("a legacy file never imports a host that holds an account the server cannot read", async () => {
    const id = await createConnector(t.base, uid, "github", "github.com", { token: "t" }, actor);
    await t.base.run("UPDATE git_connectors SET secret_id = 'abc' WHERE id = ?", [id]);
    const data = Buffer.from(JSON.stringify({ github: { token: "x" } }));
    expect(await importLegacyGitCredentials(t.base, uid, data, actor)).toBe(0);
    expect((await t.base.all("SELECT id FROM git_connectors WHERE host = 'github.com'")).length).toBe(1);
  });

  it("saves nothing over a host that holds an unreadable row, and leaves the row as stored", async () => {
    const id = await createConnector(t.base, uid, "gitea", "save.example", { token: "t", path: "" }, actor);
    await t.base.run("UPDATE git_connectors SET secret_id = 'abc' WHERE id = ?", [id]);
    expect(
      await saveGitCredential(t.base, uid, "https://save.example/o/r.git", "u", "new-token", actor, {
        scope: "",
      }),
    ).toBeNull();
    expect(await t.base.get("SELECT secret_id FROM git_connectors WHERE id = ?", [id])).toEqual({
      secret_id: "abc",
    });
    expect((await t.base.all("SELECT id FROM git_connectors WHERE host = 'save.example'")).length).toBe(1);
  });

  it("a legacy file with one refused entry creates nothing, even from the entries before it", async () => {
    const data = Buffer.from(JSON.stringify({ gitlab: { token: "t" }, github: { token: 5 } }));
    expect(await importLegacyGitCredentials(t.base, uid, data, actor)).toBe(-1);
    expect((await t.base.all("SELECT id FROM git_connectors WHERE host = 'gitlab.com'")).length).toBe(0);
  });
});

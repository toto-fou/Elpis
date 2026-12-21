// SPDX-License-Identifier: MIT
/** apps/core/test/git/resolution.test.ts — git credential returned only for the exact host of its connector (port included, URL read as the connection reads it, never in clear to a public host), token read from the vault. */
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { createUser } from "@elpis/auth";
import { initialiserBase } from "@elpis/db";
import { ouvrirBaseDeTest } from "@elpis/db/test";
import type { BaseDeTest } from "@elpis/db/test";
import { configurerCoffre } from "@elpis/security";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { userContext, createConnector, resolveGitCredential } from "../../src/git/connectors";

describe("resolving a git credential: exact host of the connector", () => {
  let t: BaseDeTest;
  let uid = 0;
  let folder = "";
  const actor = { userId: 0, username: "bob" };

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), "elpis-resolution-git-"));
    configurerCoffre({
      cleEnv: randomBytes(32).toString("base64"),
      systeme: join(folder, "absente.key"),
      repli: join(folder, ".vault.key"),
    });
    t = ouvrirBaseDeTest("sqlite");
    await initialiserBase(t.base);
    uid = await createUser(t.base, "bob", "mdp-bob");
    actor.userId = uid;
    const create = (
      type: string,
      host: string,
      fields: { token: string; username?: string; apiBase?: string },
    ) => createConnector(t.base, uid, type, host, fields, actor);
    await create("github", "GitHub.com", { token: "ghp", username: "ci" });
    await create("github", "github.corp.lan", { token: "ghe" });
    await create("gitlab", "gitlab.acme.io", { token: "glp", username: "m" });
    await create("gitea", "10.0.0.42:3000", { token: "tea" });
    await create("gitea", "[fd00::1]:3000", { token: "tea6" });
    await create("gitlab", "gitlab.corp.lan", { token: "lan" });
    await create("gitlab", "git.exemple.org", { token: "clair", apiBase: "http://git.exemple.org/api/v4" });
  });

  afterAll(async () => {
    await t.fermer();
    rmSync(folder, { recursive: true, force: true });
  });

  const token = async (url: string): Promise<string | null> =>
    (await resolveGitCredential(t.base, uid, url, userContext(actor)))?.token ?? null;

  it("registered host: the connector's token, host and API", async () => {
    expect(
      await resolveGitCredential(t.base, uid, "https://github.com/o/r.git", userContext(actor)),
    ).toMatchObject({
      token: "ghp",
      username: "ci",
      host: "github.com",
      api_base: "https://api.github.com",
    });
    expect(await token("git@gitlab.acme.io:g/sous/r.git")).toBe("glp");
    expect(await token("http://10.0.0.42:3000/a/b.git")).toBe("tea");
    expect(await token("http://[FD00::1]:3000/a/b.git")).toBe("tea6");
    expect(await token("https://user@gitlab.acme.io/g/r")).toBe("glp");
  });

  it("no fallback by type: a host never registered gets nothing", async () => {
    for (const url of [
      "https://gitlab.com/x/y",
      "https://gitlab.ailleurs.example/x/y",
      "git@mon-gitlab.example:x/y.git",
      "https://www.github.com/o/r",
    ])
      expect(await token(url), url).toBeNull();
  });

  it("port included: another port or no port does not match, except the default port", async () => {
    expect(await token("http://10.0.0.42/a/b.git")).toBeNull();
    expect(await token("http://10.0.0.42:3001/a/b.git")).toBeNull();
    expect(await token("https://github.com:443/o/r")).toBe("ghp");
    expect(await token("http://github.com:443/o/r")).toBeNull();
  });

  it("repo over http: token only for a local network host or an http API (intended gap)", async () => {
    expect(await token("http://github.com/o/r")).toBeNull();
    expect(await token("HTTP://github.com/o/r")).toBeNull();
    expect(await token("http://gitlab.acme.io/g/r")).toBeNull();
    expect(await token("http://gitlab.corp.lan/g/r")).toBe("lan");
    expect(await token("http://git.exemple.org/g/r")).toBe("clair");
    expect(await token("https://git.exemple.org/g/r")).toBe("clair");
  });

  it("URL whose host read by the connection differs from the detected host: nothing", async () => {
    for (const url of [
      "https://ailleurs.example\\@github.com/o/r",
      "https://ailleurs.example\\@gitlab.acme.io/g/r",
      "https://ailleurs.example#@gitlab.acme.io/g/r",
      "https://ailleurs.example?@gitlab.acme.io/g/r",
      "https://gitlab.acme.io\t/g/r",
      "https://gitlab.acme.io:3x/g/r",
      "https://[fd00::1/a/b",
    ])
      expect(await token(url), JSON.stringify(url)).toBeNull();
  });

  it("last_used set on the returned connector only", async () => {
    await t.base.run("UPDATE git_connectors SET last_used=NULL");
    await token("https://gitlab.com/x/y");
    expect(await t.base.all("SELECT host FROM git_connectors WHERE last_used IS NOT NULL")).toEqual([]);
    await token("https://github.com/o/r");
    expect(await t.base.all("SELECT host FROM git_connectors WHERE last_used IS NOT NULL")).toEqual([
      { host: "github.com" },
    ]);
  });
});

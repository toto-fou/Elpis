// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/git-connectors.test.ts — Git accounts of the user: loading, scopes offered from the URL, type and API address that follow it, what a save sends, refusals and test. */
import { describe, expect, it } from "vitest";

import { SessionManager } from "../../src/features/auth/session";
import { gitTypeName, setupGitConnectors } from "../../src/features/settings/git-connectors";
import { HttpClient } from "../../src/platform/http/client";
import { json } from "../aides";

const ACCOUNT = {
  id: 3,
  owner_user_id: 1,
  provider_type: "github",
  host: "github.com",
  path: "" as string | null,
  api_base: "https://api.github.com",
  label: "",
  username: "",
  token_scheme: "vault",
  created_at: 1790000000,
  updated_at: 1790000000,
  last_used: null,
  has_token: true,
};

function mount(reply: (url: string) => Response = () => json({ ok: true, id: 9 })) {
  const calls: { url: string; method: string; body: Record<string, unknown> }[] = [];
  const toasts: string[] = [];
  const changes = { n: 0 };
  const api = setupGitConnectors(
    { showToast: (m) => toasts.push(m), openConfirm: () => Promise.resolve(true) },
    new HttpClient(new SessionManager(), (url, init) => {
      const body = typeof init?.body === "string" ? (JSON.parse(init.body) as Record<string, unknown>) : {};
      calls.push({ url, method: init?.method ?? "GET", body });
      return Promise.resolve(reply(url));
    }),
    () => changes.n++,
  );
  const form = () => api.gitConnForm.value!;
  /** Fields typed in the form, the URL read as it is typed. */
  const type = (fields: Partial<ReturnType<typeof form>>): void => {
    Object.assign(form(), fields);
    if (fields.repo_url !== undefined) api.readGitConnUrl();
  };
  /** Body of the last save. */
  const saved = (): Record<string, unknown> =>
    calls.filter((c) => c.method === "POST" || c.method === "PUT").at(-1)!.body;
  return { api, calls, toasts, changes, form, type, saved };
}

describe("Git accounts", () => {
  it("accounts and types are loaded; a type has a plain name", async () => {
    const { api } = mount(() => json({ connectors: [ACCOUNT], provider_types: ["github", "gitlab"] }));
    await api.loadGitConnectors();
    expect(api.gitConnectors.value).toHaveLength(1);
    expect(api.gitConnTypes.value).toEqual(["github", "gitlab"]);
    expect(["github", "gitea", "generic", "unknown"].map(gitTypeName)).toEqual([
      "GitHub",
      "Gitea / Forgejo",
      "Autre serveur Git",
      "unknown",
    ]);
  });

  it("a URL offers its scopes as it is typed, the whole server by default; the choice stays while the URL allows it", () => {
    const { api, form, type } = mount();
    api.newGitConnector();
    type({ repo_url: "https://gitlab.lan/a/b" });
    expect(form()).toMatchObject({
      provider_type: "gitlab",
      scope: "gitlab.lan",
      levels: ["gitlab.lan", "gitlab.lan/a", "gitlab.lan/a/b"],
    });
    type({ scope: "gitlab.lan/a" });
    type({ repo_url: "https://gitlab.lan/a" });
    expect(form()).toMatchObject({ scope: "gitlab.lan/a", levels: ["gitlab.lan", "gitlab.lan/a"] });
    type({ repo_url: "https://gitlab.lan" });
    expect(form()).toMatchObject({ scope: "gitlab.lan", levels: ["gitlab.lan"] });
    type({ repo_url: "gitlab.lan/a b" });
    expect(form()).toMatchObject({ scope: "", levels: [] });
  });

  it.each([
    ["https://github.com/acme", ["github.com", "acme"]],
    ["git.lan/acme", ["git.lan", "acme"]],
    ["git.lan:3000/acme/repo", ["git.lan:3000", "acme/repo"]],
    ["git@git.lan:acme/repo.git", ["git.lan", "acme/repo"]],
    ["ssh://git@git.lan:2222/acme/repo", ["git.lan", "acme/repo"]],
  ])("%s: its most precise scope is sent as a server and a path", async (url, [host, path]) => {
    const { api, form, type, saved } = mount();
    api.newGitConnector();
    type({ repo_url: url, token: "t" });
    type({ scope: form().levels.at(-1)! });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ host, path });
  });

  it("the case of a path is ignored but on another Git server; a new type keeps the rank of the choice", () => {
    const { api, form, type } = mount();
    api.newGitConnector();
    type({ repo_url: "https://Git.lan/Team/Tool.git" });
    expect(form().levels).toEqual(["git.lan", "git.lan/team", "git.lan/team/tool"]);
    type({ scope: "git.lan/team", provider_type: "generic" });
    api.retypeGitConn();
    expect(form()).toMatchObject({
      scope: "git.lan/Team",
      levels: ["git.lan", "git.lan/Team", "git.lan/Team/Tool"],
    });
  });

  it("the type is the one the server tells, chosen again only when the server changes", () => {
    const { api, form, type } = mount();
    api.newGitConnector();
    type({ repo_url: "https://gitlab.lan/a" });
    type({ provider_type: "gitea" });
    type({ repo_url: "https://gitlab.lan/a/b" });
    expect(form().provider_type).toBe("gitea");
    type({ repo_url: "https://bitbucket.org/ws" });
    expect(form().provider_type).toBe("bitbucket-cloud");
    type({ repo_url: "https://git.lan/ws" });
    expect(form().provider_type).toBe("bitbucket-cloud");
    api.editGitConnector({ ...ACCOUNT, provider_type: "gitea", host: "git.lan", api_base: "" });
    type({ repo_url: "https://gitlab.lan/a" });
    expect(form().provider_type).toBe("gitea");
  });
});

describe("API address of a Git account", () => {
  it("follows the URL, its scheme included, and the type; without a scheme, the server decides", async () => {
    const { api, form, type, saved } = mount();
    api.newGitConnector();
    type({ repo_url: "http://gitea.lan:3000/acme", provider_type: "gitea", token: "t" });
    expect(api.usualGitApi()).toBe("http://gitea.lan:3000/api/v1");
    type({ repo_url: "https://gitea.lan/acme" });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ api_base: "https://gitea.lan/api/v1" });
    api.newGitConnector();
    type({ repo_url: "gitea.lan:3000/acme", provider_type: "gitea", token: "t" });
    expect(api.usualGitApi()).toBe("");
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ api_base: "" });
    expect(form()).toBeNull();
  });

  it("an account changed shows the scheme of its server; a new type or server moves the API", async () => {
    const { api, form, type, saved } = mount();
    const gitea = { ...ACCOUNT, provider_type: "gitea", host: "git.lan", api_base: "http://git.lan/api/v1" };
    api.editGitConnector({ ...gitea, path: "acme" });
    expect(form()).toMatchObject({ repo_url: "http://git.lan/acme", scope: "git.lan/acme", api_base: "" });
    type({ provider_type: "gitlab" });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ provider_type: "gitlab", api_base: "http://git.lan/api/v4" });
    api.editGitConnector(gitea);
    type({ repo_url: "https://new.lan" });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ host: "new.lan", api_base: "https://new.lan/api/v1" });
  });

  it("an address the user typed is kept, and shown as such", async () => {
    const { api, form, type, saved } = mount();
    const typed = "https://api.corp.example/gitlab";
    api.editGitConnector({ ...ACCOUNT, provider_type: "gitlab", host: "git.lan", api_base: typed });
    expect(form()).toMatchObject({ repo_url: "https://git.lan", api_base: typed });
    type({ label: "bot" });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ label: "bot", api_base: typed });
  });
});

describe("saving a Git account", () => {
  it("what it is used for is sent as a server and a path; a URL that cannot be read is not sent", async () => {
    const { api, calls, toasts, type, saved } = mount();
    for (const [fields, expected] of [
      [{ scope: " GitHub.com/Acme/API.git " }, { host: "github.com", path: "Acme/API" }],
      [{ scope: "https://u@Forge.lan:3000/Team/" }, { host: "forge.lan:3000", path: "Team" }],
    ] as const) {
      api.newGitConnector();
      type({ ...fields, token: "t" });
      await api.saveGitConnector();
      expect(saved()).toMatchObject(expected);
    }
    // Typed then saved at once, the field not read again: the whole server.
    api.newGitConnector();
    Object.assign(api.gitConnForm.value!, { repo_url: "https://Forge.lan/team/tool.git", token: "t" });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ host: "forge.lan", path: "" });
    api.newGitConnector();
    type({ repo_url: "github.com/a b", token: "t" });
    const before = calls.length;
    await api.saveGitConnector();
    expect(calls.length).toBe(before);
    expect(toasts.at(-1)).toBe("URL non reconnue");
  });

  it("an untouched scope is not sent, even when the new type changes its case; an account used for nothing stays so", async () => {
    const { api, form, type, saved } = mount();
    const untouched = async (): Promise<void> => {
      await api.saveGitConnector();
      expect(saved()).not.toHaveProperty("host");
      expect(saved()).not.toHaveProperty("path");
    };
    api.editGitConnector({ ...ACCOUNT, path: "acme" });
    expect(form()).toMatchObject({
      repo_url: "https://github.com/acme",
      scope: "github.com/acme",
      levels: ["github.com", "github.com/acme"],
    });
    type({ label: "bot" });
    await untouched();
    expect(saved()).toMatchObject({ label: "bot" });
    api.editGitConnector({
      ...ACCOUNT,
      provider_type: "generic",
      host: "git.lan",
      path: "Acme",
      api_base: "",
    });
    type({ provider_type: "gitea" });
    api.retypeGitConn();
    expect(form()).toMatchObject({ scope: "git.lan/acme", levels: ["git.lan", "git.lan/acme"] });
    await untouched();
    api.editGitConnector({ ...ACCOUNT, path: null });
    expect(form()).toMatchObject({ repo_url: "https://github.com", scope: "", levels: ["github.com"] });
    type({ provider_type: "gitea" });
    api.retypeGitConn();
    await untouched();
    api.editGitConnector({ ...ACCOUNT, path: null });
    type({ scope: "github.com/Acme" });
    await api.saveGitConnector();
    expect(saved()).toMatchObject({ host: "github.com", path: "Acme" });
  });

  it("a URL typed again keeps the same extent; an account used for nothing has no choice made for it", () => {
    const { api, form, type } = mount();
    api.editGitConnector({ ...ACCOUNT, path: "acme" });
    type({ repo_url: "https://github.com/other/repo" });
    expect(form().scope).toBe("github.com/other");
    type({ repo_url: "https://github.com" });
    expect(form().scope).toBe("github.com");
    api.editGitConnector({ ...ACCOUNT, path: null });
    type({ repo_url: "https://github.com/other/repo" });
    expect(form().scope).toBe("");
  });

  it("a URL and a token are required for a new account; an empty token is not sent for a changed one", async () => {
    const { api, calls, toasts, type, saved } = mount();
    api.newGitConnector();
    await api.saveGitConnector();
    type({ scope: "h" });
    await api.saveGitConnector();
    expect(toasts).toEqual(["URL requise", "Jeton ou mot de passe requis"]);
    expect(calls).toEqual([]);
    api.editGitConnector(ACCOUNT);
    await api.saveGitConnector();
    expect(calls[0]).toMatchObject({ url: "/api/git/connectors/3", method: "PUT" });
    expect(saved()).not.toHaveProperty("token");
    expect(toasts.at(-1)).toBe("Compte mis à jour");
  });

  it("an account saved or deleted is told (its secret changes in the vault), a refusal is not", async () => {
    const { api, changes } = mount(() => json({ ok: true, connectors: [], provider_types: [] }));
    api.editGitConnector(ACCOUNT);
    await api.saveGitConnector();
    expect(changes.n).toBe(1);
    await api.deleteGitConnector(ACCOUNT);
    expect(changes.n).toBe(2);
    const refused = mount(() => json({ detail: "no" }, 409));
    refused.api.editGitConnector(ACCOUNT);
    await refused.api.saveGitConnector();
    await refused.api.deleteGitConnector(ACCOUNT);
    expect(refused.changes.n).toBe(0);
  });

  it("a refusal shows its reason; a test keeps its result by account", async () => {
    const refused = mount(() => json({ detail: "Host not allowed." }, 422));
    refused.api.newGitConnector();
    refused.type({ scope: "h", token: "t" });
    await refused.api.saveGitConnector();
    expect(refused.toasts).toEqual(["Host not allowed."]);
    expect(refused.api.gitConnBusy.value).toBe(false);
    const tested = mount(() => json({ ok: false, error: "401" }));
    await tested.api.testGitConnector(ACCOUNT);
    expect(tested.api.gitConnTest.value[3]).toEqual({ ok: false, error: "401" });
  });
});

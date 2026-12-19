// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/cloning.test.ts — the clone-a-repo window: address read, account that will serve, folder created, scopes of the typed credentials, proposed account; cloning with credentials (scope sent, access refusal, purge); mounted window (list or address, summary, in-place entry, repos of the proposed account). */
import { installI18n } from "../../src/platform/i18n";
import { createApp, defineComponent, h, nextTick, proxyRefs, ref } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it, vi } from "vitest";

import CloneModal from "../../src/components/editor/CloneModal.vue";
import {
  cloneAccess,
  proposedAccount,
  listableAccounts,
  usableAccounts,
  folderOf,
  exampleAddress,
  readAddress,
  accountName,
  credentialScopes,
  isAccessRefusal,
  refusingServer,
} from "../../src/features/editor/cloning";
import type { CloneAccount } from "../../src/features/editor/cloning";
import { provideEditorDomain } from "../../src/features/editor/domain";
import { setupEditorGit } from "../../src/features/editor/git";
import { clientSurFetch } from "../aides";

const account = (
  id: number,
  host: string,
  path: string | null,
  extra: Partial<CloneAccount> = {},
): CloneAccount => ({
  id,
  host,
  path,
  has_token: true,
  ...extra,
});
const CUSTOM = account(1, "github.com", "", { label: "perso", last_used: 50 });
const ROBOT = account(2, "github.com", "acme", { label: "robot", last_used: 90 });
const NO_SCOPE = account(3, "github.com", null, { last_used: 999 });
const NO_TOKEN = account(4, "forge.lan", "", { has_token: false, last_used: 999 });
const ALL = [CUSTOM, ROBOT, NO_SCOPE, NO_TOKEN];

/** What git says in the sandbox when a repo asks for credentials it does not have (it cannot prompt for them). */
const GIT_REFUSAL = "fatal: could not read Username for 'https://forge.lan': terminal prompts disabled";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("what the address says", () => {
  it("account the server will take: the most specific of the host, even without a token (it tries no other); never an account without scope; other scheme: invalid", () => {
    expect(cloneAccess("  ", ALL)).toEqual({ state: "empty" });
    expect(cloneAccess("git@github.com:acme/api.git", ALL)).toEqual({ state: "invalid" });
    // Uppercase scheme or default port: same server; over http a token goes only to the local network or an http API; an unverified imported token is not "no token"; a more precise account without a token masks the whole-host one.
    for (const url of ["HTTPS://github.com/acme/api.git", "https://github.com:443/acme/api"])
      expect(cloneAccess(url, ALL), url).toMatchObject({
        state: "account",
        host: "github.com",
        account: ROBOT,
      });
    expect(cloneAccess("https://github.com/Acme/API.git", ALL)).toMatchObject({
      state: "account",
      host: "github.com",
      path: "Acme/API",
      account: ROBOT,
    });
    expect(cloneAccess("https://github.com/autre/depot", ALL)).toMatchObject({
      state: "account",
      account: CUSTOM,
    });
    expect(cloneAccess("https://forge.lan/a/b.git", ALL)).toMatchObject({
      state: "no-token",
      account: NO_TOKEN,
    });
    expect(cloneAccess("https://ailleurs.lan/a/b.git", ALL)).toEqual({
      state: "none",
      scheme: "https",
      host: "ailleurs.lan",
      origin: "https://ailleurs.lan",
      cleartext: false,
      savable: true,
      path: "a/b",
    });
    expect(cloneAccess("http://ailleurs.lan/a/b.git", ALL)).toMatchObject({
      origin: "http://ailleurs.lan",
      cleartext: true,
    });
    for (const url of ["https://github.com/projet.git", "https://github.com/@scope/pkg.git"])
      expect(cloneAccess(url, [CUSTOM]), url).toMatchObject({ state: "account", account: CUSTOM });
    expect(cloneAccess("http://github.com/autre/depot", [CUSTOM])).toMatchObject({
      state: "none",
      cleartext: true,
    });
    const local = account(10, "forge.lan:3000", "");
    expect(cloneAccess("http://forge.lan:3000/a/b", [local])).toMatchObject({
      state: "account",
      cleartext: true,
    });
    expect(cloneAccess("http://192.168.50.20/a/b", [account(11, "192.168.50.20", "")])).toMatchObject({
      state: "account",
    });
    const inHttp = account(12, "git.exemple.org", "", { api_base: "http://git.exemple.org/api/v1" });
    expect(cloneAccess("http://git.exemple.org/a/b", [inHttp])).toMatchObject({ state: "account" });
    const imported = account(8, "import.lan", "", { has_token: false, to_verify: true });
    expect(cloneAccess("https://import.lan/a/b", [imported])).toMatchObject({
      state: "to-verify",
      account: imported,
    });
    const empty = account(7, "github.com", "acme/api", { has_token: false });
    expect(cloneAccess("https://github.com/acme/api", [CUSTOM, empty])).toMatchObject({
      state: "no-token",
      account: empty,
    });
    expect(cloneAccess("https://github.com/acme//api", ALL)).toMatchObject({ state: "none" });
    expect(cloneAccess("https://github.com/acme/api?x=1", ALL)).toEqual({ state: "invalid" });
    expect(cloneAccess("https://github.com/acme/api", [NO_SCOPE])).toMatchObject({ state: "none" });
    expect(cloneAccess("https://github.com/acme/api", null)).toMatchObject({ state: "none" });
    expect(usableAccounts(ALL).map((c) => c.id)).toEqual([1, 2]);
    expect(accountName(ROBOT)).toBe("github.com/acme · robot");
    expect(accountName(account(9, "h", ""))).toBe("h");
  });

  it("address read as the server will accept it: host and repo of an http(s) address; SSH, credentials, other scheme, `?`, `#`, malformed host or path refused; while typing: incomplete, without reproach", () => {
    expect(readAddress("  ")).toEqual({ state: "empty" });
    expect(readAddress(" https://Forge.lan:3000/equipe/outil.git/ ")).toEqual({
      state: "read",
      host: "forge.lan:3000",
      repoPath: "equipe/outil",
    });
    expect(readAddress("HTTPS://forge.lan/a/b/c")).toEqual({
      state: "read",
      host: "forge.lan",
      repoPath: "a/b/c",
    });
    expect(readAddress("https://forge.lan/seul")).toMatchObject({ state: "read", repoPath: "seul" });
    expect(readAddress("http://[::1]:3000/a/b.git")).toMatchObject({ state: "read", host: "[::1]:3000" });
    for (const ssh of ["git@github.com:acme/api.git", "ssh://git@forge.lan:2222/acme/api.git"])
      expect(readAddress(ssh), ssh).toEqual({ state: "ssh" });
    for (const withCredentials of ["https://u:p@forge.lan/a/b.git", "https://jeton@forge.lan/a/b"])
      expect(readAddress(withCredentials), withCredentials).toEqual({ state: "credentials" });
    for (const other of [
      "git://forge.lan/a/b.git",
      "forge.lan/a/b",
      "/chemin/local",
      "acme/api",
      "https://forge.lan/a/b.git?x=1",
      "https://forge.lan/a/b#frag",
      "https://?x",
      "https:///a/b",
      "https://for ge.lan/a/b",
      "https://forge.lan:99999/a/b",
      "https://forge.lan\\x/a/b",
      "https://forge.lan/a b/c",
      "https://forge.lan/./a",
      "https://forge.lan/a/%2e%2e/b",
      "https://forge.lan/a/b.git\\",
    ])
      expect(readAddress(other), other).toEqual({ state: "invalid" });
    for (const start of ["h", "http", "https:/", "https://", "https://forge.lan", "https://forge.lan/"])
      expect(readAddress(start), start).toEqual({ state: "incomplete" });
    // An address that reads is also read to look up its account, up to an uppercase scheme.
    for (const read of ["https://forge.lan/a/b.git", "http://[::1]:3000/a/b", "https://forge.lan/seul"])
      expect(cloneAccess(read, ALL).state, read).not.toBe("invalid");
  });

  it("accounts whose repos are offered: those that can list them, not a 'generic' account; the field's example: on the host of the last used account, even 'generic'", () => {
    const generic = account(6, "git.lan", "", { provider_type: "generic", last_used: 500 });
    expect(listableAccounts([...ALL, generic]).map((c) => c.id)).toEqual([1, 2]);
    expect(proposedAccount([generic])).toBeNull();
    expect(proposedAccount([CUSTOM, generic])?.id).toBe(1);
    expect(exampleAddress([])).toBe("https://forge.exemple/organisation/depot.git");
    expect(exampleAddress(ALL)).toBe("https://github.com/acme/depot.git");
    expect(exampleAddress([CUSTOM, generic])).toBe("https://git.lan/organisation/depot.git");
    expect(
      exampleAddress([
        account(5, "192.168.50.10:3000", "", { api_base: "http://192.168.50.10:3000/api/v1" }),
      ]),
    ).toBe("http://192.168.50.10:3000/organisation/depot.git");
  });

  it("folder created: last segment without `.git`; credential scopes: from the host to the repo, an existing account's scope flagged, proposed as the server does; nothing by default for an unreadable address on an already taken host", () => {
    expect(folderOf("https://github.com/acme/api.git")).toBe("api");
    expect(folderOf(" https://github.com/acme/api/ ")).toBe("api");
    expect(folderOf("")).toBe("");
    const p = (url: string, accounts: CloneAccount[]) =>
      credentialScopes(cloneAccess(url, accounts), accounts);
    expect(p("https://forge.lan/acme/api.git", [])).toEqual({
      choices: [
        { value: "", label: "forge.lan", replaces: null, closed: false },
        { value: "acme", label: "forge.lan/acme", replaces: null, closed: false },
        { value: "acme/api", label: "forge.lan/acme/api", replaces: null, closed: false },
      ],
      defaultScope: "",
    });
    expect(p("https://github.com/autre/depot", [CUSTOM]).defaultScope).toBe("autre");
    const allScopes = p("https://github.com/Acme/api", ALL);
    expect(allScopes.defaultScope).toBe("Acme");
    expect(allScopes.choices.map((c) => c.replaces)).toEqual([
      "github.com · perso",
      "github.com/acme · robot",
      null,
    ]);
    expect(p("https://github.com/seul.git", [CUSTOM])).toEqual({
      choices: [
        { value: "", label: "github.com", replaces: "github.com · perso", closed: false },
        { value: "seul", label: "github.com/seul", replaces: null, closed: false },
      ],
      defaultScope: "seul",
    });
    expect(p("https://github.com/a//b", [CUSTOM])).toEqual({
      choices: [{ value: "", label: "github.com", replaces: "github.com · perso", closed: false }],
      defaultScope: null,
    });
    // A to-verify account has a closed scope, so the default falls to the nearest open one, most precise first; in clear towards a public server nothing is saved, except for an account whose API is http.
    const imported = account(8, "import.lan", "acme", { has_token: false, to_verify: true });
    const closed = p("https://import.lan/acme/api", [imported]);
    expect(closed.choices.map((c) => c.closed)).toEqual([false, true, false]);
    expect(closed.defaultScope).toBe("acme/api");
    const only = p("https://import.lan/a//b", [account(9, "import.lan", "", { to_verify: true })]);
    expect(only.defaultScope).toBeNull();
    expect(p("https://github.com/seul.git", []).defaultScope).toBe("");
    expect(p("http://git.exemple.org/a/b", []).defaultScope).toBeNull();
    expect(p("http://forge.lan/a/b", []).defaultScope).toBe("");
    const inHttp = account(12, "git.exemple.org", "a", { api_base: "http://git.exemple.org/api/v1" });
    expect(p("http://git.exemple.org/a/b", [inHttp]).defaultScope).toBe("a");
    expect(p("pas une adresse", ALL)).toEqual({ choices: [], defaultScope: null });
  });

  it("proposed account: the only usable one, otherwise the last used; access refusal: git's and the forges' messages, never a relay 409 nor a plain repo name", () => {
    expect(proposedAccount(ALL)?.id).toBe(2);
    expect(proposedAccount([CUSTOM])?.id).toBe(1);
    expect(proposedAccount([NO_SCOPE, NO_TOKEN])).toBeNull();
    expect(proposedAccount(undefined)).toBeNull();
    for (const message of [
      "fatal: could not read Username for 'https://forge.lan': terminal prompts disabled",
      "fatal: Authentication failed for 'https://…'",
      "remote: HTTP Basic: Access denied",
      "The requested URL returned error: 403",
      "remote: Invalid username or password.",
    ])
      expect(isAccessRefusal(400, message), message).toBe(true);
    expect(isAccessRefusal(409, "Relais Git : authentification refusée (401)")).toBe(false);
    for (const message of [
      "fatal: repository 'https://h/acme/oauth-lib.git/' not found",
      "fatal: repository 'https://h/acme/issue-401.git/' not found",
      "fatal: unable to access: Could not resolve host",
      "remote: Enumerating objects: 403, done.\nremote: Counting objects: 100% (401/401), done.\nfatal: early EOF",
      "error: unable to write file src/unauthorized.ts: No space left on device",
    ])
      expect(isAccessRefusal(400, message), message).toBe(false);
  });

  it("the server a refusal names is the one the credentials are typed for", () => {
    for (const [message, server] of [
      ["fatal: Authentication failed for 'https://Forge.lan:443/a/b.git/'", "https://forge.lan"],
      [
        "fatal: could not read Username for 'http://u@forge.lan:3000': terminal prompts disabled",
        "http://forge.lan:3000",
      ],
      ["remote: HTTP Basic: Access denied", ""],
      ["fatal: Authentication failed for '/srv/repo.git'", ""],
    ] as const)
      expect(refusingServer(message), message).toBe(server);
  });
});

describe("cloning with typed credentials", () => {
  function mount(respond: (url: string, init?: RequestInit) => Response) {
    const seen: Array<[string, Record<string, unknown>]> = [];
    const toasts: string[] = [];
    const api = setupEditorGit(
      { openTabs: ref([]), models: {} },
      {
        showToast: (m) => toasts.push(m),
        http: clientSurFetch((url, init) => {
          if (init?.method === "POST")
            seen.push([url, JSON.parse(String(init.body)) as Record<string, unknown>]);
          return respond(url, init);
        }),
        openPrompt: () => Promise.resolve(""),
        openConfirm: () => Promise.resolve(true),
      },
    );
    return { api, seen, toasts };
  }
  const succeeded = (url: string): Response =>
    url.endsWith("/clone")
      ? json({ ok: true, repo: "api", message: "Cloned into api/", credentials_saved: true })
      : json({ repos: [], is_repo: false });

  it("without entry: the address and the folder only; closed block: nothing else, even a token typed before", async () => {
    const v = mount(succeeded);
    v.api.gitOpenCloneModal();
    v.api.gitCloneForm.value = { url: "https://forge.lan/acme/api.git", dir: "" };
    Object.assign(v.api.gitCloneCreds.value, { user: "u", token: "tok" });
    expect(await v.api.gitClone("acme")).toBe(true);
    expect(v.seen[0]).toEqual(["/api/sandbox/git/clone", { url: "https://forge.lan/acme/api.git", dir: "" }]);
  });

  it("typed credentials: sent with the chosen scope; on success: window closed, entry purged, saving reported", async () => {
    const v = mount(succeeded);
    v.api.gitOpenCloneModal();
    v.api.gitCloneForm.value = { url: "https://forge.lan/acme/api.git", dir: "copie" };
    Object.assign(v.api.gitCloneCreds.value, { open: true, user: " bob ", token: " tok " });
    expect(await v.api.gitClone("acme")).toBe(true);
    expect(v.seen[0]?.[1]).toEqual({
      url: "https://forge.lan/acme/api.git",
      dir: "copie",
      cred_user: "bob",
      cred_token: "tok",
      cred_origin: "https://forge.lan",
      cred_scope: "acme",
    });
    expect(v.api.showGitCloneModal.value).toBe(false);
    expect(v.api.gitCloneCreds.value).toEqual({
      open: false,
      user: "",
      token: "",
      scope: null,
      refused: false,
    });
    expect(v.toasts.at(-1)).toBe("Cloné dans api/ Identifiants enregistrés.");
    expect(JSON.stringify(v.toasts)).not.toContain("tok");
    // Credentials entered but not saved (public repo, scope taken, account to verify) are reported.
    const without = mount((url) =>
      url.endsWith("/clone")
        ? json({ ok: true, repo: "api", message: "Cloned into api/", credentials_saved: false })
        : json({ repos: [], is_repo: false }),
    );
    without.api.gitOpenCloneModal();
    without.api.gitCloneForm.value = { url: "https://forge.lan/acme/api.git", dir: "" };
    Object.assign(without.api.gitCloneCreds.value, { open: true, token: "tok" });
    expect(await without.api.gitClone()).toBe(false);
    expect(without.seen[0]?.[1]).not.toHaveProperty("cred_scope");
    expect(without.toasts.at(-1)).toBe("Cloné dans api/ Identifiants non enregistrés.");
  });

  it("access refusal: the window stays, the credential entry opens; a relay refusal does not ask for it; logout purges everything", async () => {
    const refusal = mount(() => json({ detail: GIT_REFUSAL }, 400));
    refusal.api.gitOpenCloneModal();
    refusal.api.gitCloneForm.value = { url: "https://forge.lan/acme/api.git", dir: "" };
    expect(await refusal.api.gitClone()).toBe(false);
    expect(refusal.api.showGitCloneModal.value).toBe(true);
    expect(refusal.api.gitError.value).toBe(GIT_REFUSAL);
    expect(refusal.api.gitCloneCreds.value).toMatchObject({ open: true, refused: true });
    refusal.api.gitCloneCreds.value.token = "secret";
    refusal.api.resetOnLogout();
    expect(refusal.api.gitCloneCreds.value.token).toBe("");
    expect(refusal.api.showGitCloneModal.value).toBe(false);
    const relay = mount(() => json({ detail: "Relais Git : dépôt refusé (401)" }, 409));
    relay.api.gitOpenCloneModal();
    relay.api.gitCloneForm.value = { url: "https://forge.lan/acme/api.git", dir: "" };
    await relay.api.gitClone();
    expect(relay.api.gitCloneCreds.value).toMatchObject({ open: false, refused: false });
  });
});

describe("mounted window", () => {
  let app: App | null = null;
  afterEach(() => {
    app?.unmount();
    app = null;
    document.body.innerHTML = "";
  });

  function mount(accounts: CloneAccount[]) {
    const loads: string[] = [];
    const clones: Array<string | undefined> = [];
    const state = {
      showGitCloneModal: ref(true),
      gitCloneForm: ref({ url: "", dir: "" }),
      gitCloneCreds: ref({ open: false, user: "", token: "", scope: null as string | null, refused: false }),
      gitCloneConnectorId: ref(""),
      gitCloneRepos: ref<Array<Record<string, unknown>>>([]),
      gitCloneReposLoading: ref(false),
      gitCloneReposError: ref(""),
      gitCloneRepoFilter: ref(""),
      gitFilteredCloneRepos: ref<Array<Record<string, unknown>>>([]),
      gitError: ref(""),
      gitLoading: ref(false),
      gitConnectors: ref(accounts),
      gitInitForm: ref({ dir: "" }),
    };
    const root = proxyRefs({
      ...state,
      gitLoadConnectorRepos: (id: string) => {
        loads.push(id);
      },
      gitPickRepo: (r: { clone_url: string }) => {
        state.gitCloneForm.value.url = r.clone_url;
      },
      gitClone: vi.fn(async (scope?: string) => {
        clones.push(scope);
        return true;
      }),
      loadGitConnectors: vi.fn(),
      openSettingsTab: vi.fn(),
      gitInit: vi.fn(),
    });
    const host = document.createElement("div");
    document.body.appendChild(host);
    app = createApp(
      defineComponent({
        setup() {
          provideEditorDomain(root);
          return () => h(CloneModal);
        },
      }),
    );
    app.config.warnHandler = () => {};
    installI18n(app);
    app.mount(host);
    const q = <T extends Element = HTMLElement>(s: string): T | null => document.querySelector<T>(s);
    const type = async (s: string, value: string): Promise<void> => {
      if (q(s) === null && s === "#clone-url") {
        q<HTMLButtonElement>('[data-source="url"]')!.click();
        await nextTick();
      }
      const field = q<HTMLInputElement>(s)!;
      field.value = value;
      field.dispatchEvent(new Event("input"));
      await nextTick();
    };
    return { root, state, loads, clones, q, type };
  }

  it("on opening: the repos of the proposed account are requested; a single account: its name, several: a choice", async () => {
    const only = mount([CUSTOM]);
    await nextTick();
    expect(only.loads).toEqual(["1"]);
    expect(only.q("[data-compte-seul]")?.textContent).toBe("github.com · perso");
    expect(only.q("#clone-compte")).toBeNull();
    app?.unmount();
    document.body.innerHTML = "";
    const two = mount(ALL);
    await nextTick();
    expect(two.loads).toEqual(["2"]);
    expect([...document.querySelectorAll("#clone-compte option")].map((o) => o.textContent)).toEqual([
      "github.com · perso",
      "github.com/acme · robot",
    ]);
    app?.unmount();
    document.body.innerHTML = "";
    const none = mount([NO_SCOPE]);
    await nextTick();
    expect(none.loads).toEqual([]);
    expect(none.q("[data-mes-depots]")).toBeNull();
    // Without a usable account: no list, the URL first, the new repo beside it.
    expect([...document.querySelectorAll("[role=tab]")].map((o) => o.textContent?.trim())).toEqual([
      "Depuis une URL",
      "Nouveau dépôt",
    ]);
    expect(none.q("#clone-url")).not.toBeNull();
  });

  it("one field at a time: the list first, the address under its tab; the focus follows, the arrows change tab; the list keeps its place while loading and on error", async () => {
    const v = mount([CUSTOM]);
    await nextTick();
    await nextTick();
    const tab = (s: string) => v.q<HTMLButtonElement>(`[data-source="${s}"]`)!;
    expect(tab("depots").getAttribute("aria-selected")).toBe("true");
    expect(v.q("#clone-url")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filtrer mes dépôts");
    // Loading, error and list share one box; a repo picked from the list reads in the summary and the address finds it again under its tab.
    v.state.gitCloneReposLoading.value = true;
    await nextTick();
    expect(v.q("[data-liste-depots] [role=status]")?.textContent).toContain("Chargement des dépôts");
    v.state.gitCloneReposLoading.value = false;
    v.state.gitCloneReposError.value = "Aucun dépôt accessible";
    await nextTick();
    expect(v.q("[data-liste-vide]")?.textContent).toContain("Aucun dépôt accessible");
    v.q<HTMLButtonElement>("[data-vers-url]")!.click();
    await nextTick();
    await nextTick();
    expect(tab("url").getAttribute("aria-selected")).toBe("true");
    expect(v.q("[data-mes-depots]")).toBeNull();
    expect(document.activeElement?.id).toBe("clone-url");
    expect(v.q<HTMLInputElement>("#clone-url")?.placeholder).toBe(
      "https://github.com/organisation/depot.git",
    );
    v.q("[role=tablist]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    await nextTick();
    await nextTick();
    expect(tab("depots").getAttribute("aria-selected")).toBe("true");
    expect(document.activeElement).toBe(tab("depots"));
    v.state.gitCloneReposError.value = "";
    v.state.gitFilteredCloneRepos.value = [
      { full_name: "acme/site", clone_url: "https://github.com/acme/site.git" },
    ];
    await nextTick();
    v.q<HTMLButtonElement>("[data-depot]")!.click();
    await nextTick();
    expect(v.q("[data-depot-lu]")?.textContent?.replace(/\s+/gu, " ").trim()).toBe(
      "acme/site sur github.com",
    );
    tab("url").click();
    await nextTick();
    expect(v.q<HTMLInputElement>("#clone-url")?.value).toBe("https://github.com/acme/site.git");
  });

  it("accounts arriving after opening: their list takes the place and the focus, unless an address is already typed; a lone 'generic' account: the address, without tabs or a requested list", async () => {
    const v = mount([]);
    await nextTick();
    await nextTick();
    expect(document.activeElement?.id).toBe("clone-url");
    v.state.gitConnectors.value = [CUSTOM];
    await nextTick();
    await nextTick();
    expect(v.q('[data-source="depots"]')?.getAttribute("aria-selected")).toBe("true");
    expect(v.q("#clone-url")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filtrer mes dépôts");
    expect(v.loads).toEqual(["1"]);
    app?.unmount();
    document.body.innerHTML = "";
    const typed = mount([]);
    await typed.type("#clone-url", "https://forge.lan/a/b.git");
    typed.state.gitConnectors.value = [CUSTOM];
    await nextTick();
    await nextTick();
    expect(typed.q('[data-source="url"]')?.getAttribute("aria-selected")).toBe("true");
    expect(typed.q<HTMLInputElement>("#clone-url")?.value).toBe("https://forge.lan/a/b.git");
    app?.unmount();
    document.body.innerHTML = "";
    const generic = mount([account(6, "git.lan", "", { provider_type: "generic", label: "interne" })]);
    await nextTick();
    expect(generic.loads).toEqual([]);
    expect(generic.q('[data-source="depots"]')).toBeNull();
    expect(generic.q<HTMLInputElement>("#clone-url")?.placeholder).toBe(
      "https://git.lan/organisation/depot.git",
    );
    await generic.type("#clone-url", "https://git.lan/equipe/outil.git");
    expect(generic.q("[data-acces]")?.textContent).toContain("Compte git.lan · interne");
  });

  it("new repo tab: the folder only (author assigned by default), Initialize offered without a URL and in place of Clone; several accounts on the same server: the access line says the most precise is taken", async () => {
    const v = mount([CUSTOM, ROBOT]);
    await nextTick();
    expect([...document.querySelectorAll("[role=tab]")].map((o) => o.textContent?.trim())).toEqual([
      "Mes dépôts",
      "Depuis une URL",
      "Nouveau dépôt",
    ]);
    expect(v.q("label[for=clone-compte]")?.textContent).toBe("Compte");
    const button = () => v.q<HTMLButtonElement>("[data-cloner]")!;
    expect(button().textContent?.trim()).toBe("Cloner");
    expect(button().disabled).toBe(true);
    v.q<HTMLButtonElement>('[data-source="nouveau"]')!.click();
    await nextTick();
    await nextTick();
    expect(document.activeElement?.id).toBe("init-dossier");
    expect(v.q("[data-recap]")).toBeNull();
    expect(button().textContent?.trim()).toBe("Initialiser");
    expect(button().disabled).toBe(false);
    await v.type("#init-dossier", "mon-projet");
    expect(v.state.gitInitForm.value).toEqual({ dir: "mon-projet" });
    // The author is assigned automatically and said so; while an operation runs Enter relaunches nothing and the label keeps the operation's; a clone error does not follow under the new repo tab; right arrow from the last tab wraps to the first; a single account on the server needs no precision.
    expect(document.querySelectorAll("[data-nouveau] input")).toHaveLength(1);
    expect(v.q("[data-attribution]")?.textContent).toContain("(Elpis agent)");
    button().click();
    await nextTick();
    expect(v.root.gitInit).toHaveBeenCalledTimes(1);
    expect(v.clones).toEqual([]);
    v.state.gitLoading.value = true;
    await nextTick();
    v.q<HTMLInputElement>("#init-dossier")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(v.root.gitInit).toHaveBeenCalledTimes(1);
    expect(button().textContent?.trim()).toBe("Initialisation…");
    v.q<HTMLButtonElement>('[data-source="url"]')!.click();
    await nextTick();
    expect(button().textContent?.trim()).toBe("Initialisation…");
    v.state.gitLoading.value = false;
    v.state.gitError.value = GIT_REFUSAL;
    v.state.gitCloneCreds.value.refused = true;
    await nextTick();
    expect(v.q("[data-erreur]")).not.toBeNull();
    v.q<HTMLButtonElement>('[data-source="nouveau"]')!.click();
    await nextTick();
    expect(v.q("[data-erreur]")).toBeNull();
    expect(v.state.gitCloneCreds.value.refused).toBe(false);
    v.q("[role=tablist]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTick();
    expect(v.q('[data-source="depots"]')?.getAttribute("aria-selected")).toBe("true");
    await v.type("#clone-url", "https://github.com/acme/api.git");
    expect(v.q("[data-acces]")?.textContent?.replace(/\s+/gu, " ")).toContain(
      "Compte github.com/acme · robot (le plus précis pour cette URL)",
    );
    await v.type("#clone-url", "https://forge.lan/a/b.git");
    expect(v.q("[data-acces]")?.textContent).not.toContain("le plus précis");
  });

  it("reopening: the repo list waits for the opening animation to end, the focus returns to the filter", async () => {
    const v = mount([CUSTOM]);
    v.state.gitFilteredCloneRepos.value = [
      { full_name: "acme/site", clone_url: "https://github.com/acme/site.git" },
    ];
    await nextTick();
    expect(document.querySelectorAll("[data-depot]").length).toBe(1);
    v.state.showGitCloneModal.value = false;
    await nextTick();
    v.state.showGitCloneModal.value = true;
    await nextTick();
    expect(document.querySelectorAll("[data-depot]").length).toBe(0);
    expect(v.q("[data-liste-depots] [role=status]")).not.toBeNull();
    await vi.waitFor(() => expect(document.querySelectorAll("[data-depot]").length).toBe(1));
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filtrer mes dépôts");
  });

  it("summary: nothing chosen, address in progress, SSH or other address refused with the reason; Clone is offered only once the repo is read", async () => {
    const v = mount([CUSTOM]);
    await nextTick();
    const read = () => v.q("[data-depot-lu]")?.textContent?.replace(/\s+/gu, " ").trim();
    const button = () => v.q<HTMLButtonElement>("[data-cloner]")!;
    expect(read()).toBe("Choisissez un dépôt dans la liste");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(button().disabled).toBe(true);
    await v.type("#clone-url", "");
    expect(read()).toBe("Collez son URL");
    expect(v.q("[data-aide]")?.textContent).toContain("URL de clonage en http(s)");
    await v.type("#clone-url", "https://github.com/");
    expect(read()).toBe("URL incomplète");
    expect(button().disabled).toBe(true);
    await v.type("#clone-url", "git@github.com:acme/api.git");
    expect(read()).toBe("URL non acceptée");
    expect(v.q("[data-aide]")?.textContent).toContain("URL SSH non prise en charge");
    expect(button().disabled).toBe(true);
    v.q<HTMLInputElement>("#clone-url")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    await nextTick();
    expect(v.clones).toEqual([]);
    await v.type("#clone-url", "ftp://github.com/acme/api.git");
    expect(v.q("[data-aide]")?.textContent?.replace(/\s+/gu, " ")).toContain(
      "URL non reconnue. Exemple : https://github.com/organisation/depot.git",
    );
    // An address with credentials or a query is refused by the server, so no account is announced and no entry is offered or advised; an uppercase scheme is the same address and account.
    await v.type("#clone-url", "https://bob:jeton@github.com/acme/api.git");
    expect(read()).toBe("URL non acceptée");
    expect(v.q("[data-aide]")?.textContent).toContain("Identifiants dans l'URL refusés");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(button().disabled).toBe(true);
    await v.type("#clone-url", "https://github.com/acme/api.git?x=1");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(button().disabled).toBe(true);
    await v.type("#clone-url", "HTTPS://github.com/acme/api.git");
    expect(read()).toBe("acme/api sur github.com");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("account");
    expect(button().disabled).toBe(false);
    await v.type("#clone-url", "https://github.com/acme/api.git?x=1");
    v.state.gitError.value = GIT_REFUSAL;
    Object.assign(v.state.gitCloneCreds.value, { open: true, refused: true });
    await nextTick();
    expect(v.q("[data-erreur]")?.textContent).not.toContain("saisissez des identifiants");
    expect(v.q("[data-identifiants]")).toBeNull();
    v.state.gitError.value = "";
    await v.type("#clone-url", "https://github.com/acme/api.git");
    expect(read()).toBe("acme/api sur github.com");
    expect(v.q("[data-acces]")?.textContent).toContain("Compte github.com · perso");
    expect(button().disabled).toBe(false);
  });

  it("the address says which account will serve; without an account: credentials typed in place, saved for the proposed then chosen scope", async () => {
    const v = mount([CUSTOM, ROBOT]);
    await v.type("#clone-url", "https://github.com/acme/api.git");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("account");
    expect(v.q("[data-acces]")?.textContent).toContain("github.com/acme · robot");
    expect(v.q<HTMLInputElement>("#clone-dossier")?.placeholder).toBe("api");
    expect(v.q("[data-identifiants]")).toBeNull();
    await v.type("#clone-url", "https://forge.lan/equipe/outil.git");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("none");
    expect(v.q("[data-acces]")?.textContent?.replace(/\s+/gu, " ")).toContain(
      "Aucun compte : dépôt public, ou",
    );
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    expect([...document.querySelectorAll("#clone-portee option")].map((o) => o.textContent?.trim())).toEqual([
      "forge.lan",
      "forge.lan/equipe",
      "forge.lan/equipe/outil",
    ]);
    expect(v.q<HTMLSelectElement>("#clone-portee")?.value).toBe("");
    await v.type("#clone-jeton", "tok");
    expect(v.q("[data-acces]")?.textContent).toContain("Identifiants saisis pour forge.lan");
    v.q<HTMLButtonElement>("[data-cloner]")!.click();
    await nextTick();
    expect(v.clones).toEqual([""]);
    expect(v.root.loadGitConnectors).toHaveBeenCalledTimes(1);
    const choices = v.q<HTMLSelectElement>("#clone-portee")!;
    choices.value = "equipe";
    choices.dispatchEvent(new Event("change"));
    await nextTick();
    v.q<HTMLButtonElement>("[data-cloner]")!.click();
    await nextTick();
    expect(v.clones.at(-1)).toBe("equipe");
    // On the same host another repo keeps the credentials but not the chosen scope; in http what was typed for https is not sent in clear; the cleartext notice comes only with typed credentials or a used account.
    await v.type("#clone-url", "https://forge.lan/autre/depot.git");
    expect(v.state.gitCloneCreds.value).toMatchObject({ open: true, token: "tok", scope: null });
    expect(v.q<HTMLSelectElement>("#clone-portee")?.value).toBe("");
    await v.type("#clone-url", "http://forge.lan/autre/depot.git");
    expect(v.state.gitCloneCreds.value).toMatchObject({ open: false, token: "" });
    expect(v.q("[data-clair]")).toBeNull();
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    await v.type("#clone-jeton", "tok2");
    expect(v.q("[data-clair]")?.textContent).toContain("http : envoi en clair");
    await v.type("#clone-url", "git@github.com:acme/api.git");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(v.q("[data-identifiants]")).toBeNull();
  });

  it("credentials typed for a host: forgotten as soon as the address changes host (a repo picked from the list included) and on close", async () => {
    const v = mount([CUSTOM, ROBOT]);
    await v.type("#clone-url", "https://forge.lan/equipe/outil.git");
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    await v.type("#clone-identifiant", "bob");
    await v.type("#clone-jeton", "jeton-forge");
    v.root.gitPickRepo({ clone_url: "https://github.com/acme/site.git" });
    await nextTick();
    expect(v.state.gitCloneCreds.value).toEqual({
      open: false,
      user: "",
      token: "",
      scope: null,
      refused: false,
    });
    expect(v.q("[data-acces]")?.textContent).toContain("Compte github.com/acme · robot");
    v.q<HTMLButtonElement>("[data-cloner]")!.click();
    await nextTick();
    expect(v.state.gitCloneCreds.value.token).toBe("");
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    await v.type("#clone-jeton", "autre");
    v.state.showGitCloneModal.value = false;
    await nextTick();
    expect(v.state.gitCloneCreds.value).toEqual({
      open: false,
      user: "",
      token: "",
      scope: null,
      refused: false,
    });
  });

  it("account without a token: announced as such; a scope already taken says it replaces its token; unreadable address on an already taken host: credentials for this clone only, nothing sent to save", async () => {
    const empty = account(7, "github.com", "acme/api", { has_token: false, label: "ci" });
    const v = mount([CUSTOM, empty]);
    await v.type("#clone-url", "https://github.com/acme/api.git");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("no-token");
    expect(v.q("[data-acces]")?.textContent?.replace(/\s+/gu, " ")).toContain(
      "Compte github.com/acme/api · ci sans jeton",
    );
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    expect(v.q<HTMLSelectElement>("#clone-portee")?.value).toBe("acme/api");
    expect([...document.querySelectorAll("#clone-portee option")].map((o) => o.textContent?.trim())).toEqual([
      "github.com — met à jour ce compte",
      "github.com/acme",
      "github.com/acme/api — met à jour ce compte",
    ]);
    // On the same host the block stays open.
    await v.type("#clone-url", "https://github.com/a//seul.git");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("none");
    expect(v.q("#clone-portee")).toBeNull();
    expect(v.q("[data-non-enregistres]")?.textContent).toContain("Non enregistrés");
    await v.type("#clone-jeton", "tok");
    expect(v.clones).toEqual([]);
    v.q<HTMLButtonElement>("[data-cloner]")!.click();
    await nextTick();
    expect(v.clones).toEqual([undefined]);
  });

  it("account with an imported token to verify: said so, with the path to Git accounts; its scope cannot be chosen", async () => {
    const imported = account(8, "import.lan", "", { has_token: false, to_verify: true, label: "imported" });
    const v = mount([imported]);
    await v.type("#clone-url", "https://import.lan/acme/api.git");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("to-verify");
    expect(v.q("[data-acces]")?.textContent?.replace(/\s+/gu, " ")).toContain(
      "Compte import.lan · imported à vérifier",
    );
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    const options = [...document.querySelectorAll<HTMLOptionElement>("#clone-portee option")];
    expect(options.map((o) => [o.textContent?.trim(), o.disabled])).toEqual([
      ["import.lan — compte à vérifier", true],
      ["import.lan/acme", false],
      ["import.lan/acme/api", false],
    ]);
    expect(v.q<HTMLSelectElement>("#clone-portee")?.value).toBe("acme");
    v.q<HTMLButtonElement>("[data-verifier]")!.click();
    await nextTick();
    expect(v.root.openSettingsTab).toHaveBeenCalledWith("secrets:git");
  });

  it("access refusal: the message says so before the detail, the focus goes to the user name; the Git accounts link closes the window and opens that part of Settings", async () => {
    const v = mount([]);
    await v.type("#clone-url", "https://forge.lan/a/b.git");
    v.state.gitError.value = GIT_REFUSAL;
    Object.assign(v.state.gitCloneCreds.value, { open: true, refused: true });
    await nextTick();
    await nextTick();
    expect(document.activeElement?.id).toBe("clone-identifiant");
    expect(v.q("[data-erreur]")?.textContent).toContain("Accès refusé : saisissez des identifiants.");
    expect(v.q("[data-erreur]")?.textContent).toContain(GIT_REFUSAL);
    v.q<HTMLButtonElement>("[data-comptes]")!.click();
    await nextTick();
    expect(v.state.showGitCloneModal.value).toBe(false);
    expect(v.root.openSettingsTab).toHaveBeenCalledWith("secrets:git");
  });
});

// SPDX-License-Identifier: MIT
/** apps/frontend/test/editor/cloning.test.ts — fenêtre « Cloner un dépôt » : adresse lue, compte qui servira, dossier créé, portées des identifiants saisis, compte proposé ; clonage avec identifiants (portée envoyée, refus d'accès, purge) ; fenêtre montée (liste ou adresse, récapitulatif, saisie sur place, dépôts du compte proposé). */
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
  plus: Partial<CloneAccount> = {},
): CloneAccount => ({
  id,
  host,
  path,
  has_token: true,
  ...plus,
});
const CUSTOM = account(1, "github.com", "", { label: "perso", last_used: 50 });
const ROBOT = account(2, "github.com", "acme", { label: "robot", last_used: 90 });
const NO_SCOPE = account(3, "github.com", null, { last_used: 999 });
const NO_TOKEN = account(4, "forge.lan", "", { has_token: false, last_used: 999 });
const ALL = [CUSTOM, ROBOT, NO_SCOPE, NO_TOKEN];

/** Ce que dit git dans le bac quand un dépôt demande des identifiants qu'il n'a pas (il ne peut pas les demander). */
const GIT_REFUSAL = "fatal: could not read Username for 'https://forge.lan': terminal prompts disabled";

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

describe("ce que dit l'adresse", () => {
  it("compte que le serveur prendra : le plus précis de l'hôte, même sans jeton (il n'en essaie pas d'autre) ; jamais un compte sans portée ; autre schéma : invalide", () => {
    expect(cloneAccess("  ", ALL)).toEqual({ state: "empty" });
    expect(cloneAccess("git@github.com:acme/api.git", ALL)).toEqual({ state: "invalid" });
    // Schéma en majuscules, port par défaut écrit : le même serveur.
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
    // Dépôt à la racine du serveur, ou « @ » dans le chemin : le compte de tout le serveur les couvre.
    for (const url of ["https://github.com/projet.git", "https://github.com/@scope/pkg.git"])
      expect(cloneAccess(url, [CUSTOM]), url).toMatchObject({ state: "account", account: CUSTOM });
    // En http, un jeton enregistré ne part que vers le réseau local, ou si l'API du compte est en http.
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
    // Jeton importé du bac, pas encore vérifié : dit, ce n'est pas « sans jeton ».
    const imported = account(8, "import.lan", "", { has_token: false, to_verify: true });
    expect(cloneAccess("https://import.lan/a/b", [imported])).toMatchObject({
      state: "to-verify",
      account: imported,
    });
    // Un compte plus précis sans jeton masque celui de tout l'hôte, comme côté serveur.
    const empty = account(7, "github.com", "acme/api", { has_token: false });
    expect(cloneAccess("https://github.com/acme/api", [CUSTOM, empty])).toMatchObject({
      state: "no-token",
      account: empty,
    });
    // Chemin sans portée possible sur un hôte découpé en portées : aucun compte. Une requête : refusée.
    expect(cloneAccess("https://github.com/acme//api", ALL)).toMatchObject({ state: "none" });
    expect(cloneAccess("https://github.com/acme/api?x=1", ALL)).toEqual({ state: "invalid" });
    expect(cloneAccess("https://github.com/acme/api", [NO_SCOPE])).toMatchObject({ state: "none" });
    expect(cloneAccess("https://github.com/acme/api", null)).toMatchObject({ state: "none" });
    expect(usableAccounts(ALL).map((c) => c.id)).toEqual([1, 2]);
    expect(accountName(ROBOT)).toBe("github.com/acme · robot");
    expect(accountName(account(9, "h", ""))).toBe("h");
  });

  it("adresse lue comme le serveur l'acceptera : hôte et dépôt d'une adresse http(s) ; SSH, identifiants, autre schéma, « ? », « # », hôte ou chemin mal formés refusés ; en cours de saisie : incomplète, sans reproche", () => {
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
    // Une adresse lue l'est aussi pour chercher son compte, au schéma en majuscules près.
    for (const read of ["https://forge.lan/a/b.git", "http://[::1]:3000/a/b", "https://forge.lan/seul"])
      expect(cloneAccess(read, ALL).state, read).not.toBe("invalid");
  });

  it("comptes dont les dépôts sont proposés : ceux qui savent les lister, pas un compte « generic » ; exemple du champ : sur l'hôte du dernier compte utilisé, même « generic »", () => {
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

  it("dossier créé : dernier segment sans `.git` ; portées des identifiants : de l'hôte au dépôt, celle d'un compte existant signalée, proposée comme le serveur ; rien d'office pour une adresse illisible sur un hôte déjà pris", () => {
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
    // Compte à vérifier : sa portée est fermée, et rien n'est proposé d'office si elle l'était.
    const imported = account(8, "import.lan", "acme", { has_token: false, to_verify: true });
    const closed = p("https://import.lan/acme/api", [imported]);
    expect(closed.choices.map((c) => c.closed)).toEqual([false, true, false]);
    // La portée d'office tomberait sur ce compte : la plus proche ouverte, plus précise d'abord.
    expect(closed.defaultScope).toBe("acme/api");
    const only = p("https://import.lan/a//b", [account(9, "import.lan", "", { to_verify: true })]);
    expect(only.defaultScope).toBeNull();
    expect(p("https://github.com/seul.git", []).defaultScope).toBe("");
    // En clair vers un serveur public, rien ne s'enregistre, sauf pour un compte dont l'API est en http.
    expect(p("http://git.exemple.org/a/b", []).defaultScope).toBeNull();
    expect(p("http://forge.lan/a/b", []).defaultScope).toBe("");
    const inHttp = account(12, "git.exemple.org", "a", { api_base: "http://git.exemple.org/api/v1" });
    expect(p("http://git.exemple.org/a/b", [inHttp]).defaultScope).toBe("a");
    expect(p("pas une adresse", ALL)).toEqual({ choices: [], defaultScope: null });
  });

  it("compte proposé : le seul utilisable, sinon le dernier utilisé ; refus d'accès : les messages de git et des forges, jamais un 409 du relais ni un simple nom de dépôt", () => {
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

describe("clonage avec identifiants saisis", () => {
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

  it("sans saisie : l'adresse et le dossier seuls ; bloc fermé : rien d'autre, même un jeton tapé avant", async () => {
    const v = mount(succeeded);
    v.api.gitOpenCloneModal();
    v.api.gitCloneForm.value = { url: "https://forge.lan/acme/api.git", dir: "" };
    Object.assign(v.api.gitCloneCreds.value, { user: "u", token: "tok" });
    expect(await v.api.gitClone("acme")).toBe(true);
    expect(v.seen[0]).toEqual(["/api/sandbox/git/clone", { url: "https://forge.lan/acme/api.git", dir: "" }]);
  });

  it("identifiants saisis : envoyés avec la portée choisie ; réussi : fenêtre fermée, saisie purgée, enregistrement signalé", async () => {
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
    // Saisis mais non enregistrés (dépôt public, portée prise, compte à vérifier) : dit.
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

  it("refus d'accès : la fenêtre reste, la saisie des identifiants s'ouvre ; un refus du relais ne la demande pas ; la déconnexion purge tout", async () => {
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

describe("fenêtre montée", () => {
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

  it("à l'ouverture : les dépôts du compte proposé sont demandés ; un seul compte : son nom, plusieurs : un choix", async () => {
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
    // Sans compte utilisable : pas de liste, l'URL d'abord, le dépôt neuf à côté.
    expect([...document.querySelectorAll("[role=tab]")].map((o) => o.textContent?.trim())).toEqual([
      "Depuis une URL",
      "Nouveau dépôt",
    ]);
    expect(none.q("#clone-url")).not.toBeNull();
  });

  it("un seul champ à la fois : la liste d'abord, l'adresse sous son onglet ; le focus suit, les flèches changent d'onglet ; la liste garde sa place pendant le chargement et en cas d'erreur", async () => {
    const v = mount([CUSTOM]);
    await nextTick();
    await nextTick();
    const tab = (s: string) => v.q<HTMLButtonElement>(`[data-source="${s}"]`)!;
    expect(tab("depots").getAttribute("aria-selected")).toBe("true");
    expect(v.q("#clone-url")).toBeNull();
    expect(document.activeElement?.getAttribute("aria-label")).toBe("Filtrer mes dépôts");
    // Chargement, erreur, liste : la même boîte.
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
    // Dépôt choisi dans la liste : il se lit dans le récapitulatif, l'adresse le retrouve sous son onglet.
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

  it("comptes arrivés après l'ouverture : leur liste prend la place et le focus, sauf si une adresse est déjà saisie ; compte « generic » seul : l'adresse, sans onglets ni liste demandée", async () => {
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

  it("« Nouveau dépôt » : le dossier seulement (auteur attribué d'office), « Initialiser » offert sans URL et à la place de « Cloner » ; plusieurs comptes du même serveur : la ligne d'accès dit que le plus précis est pris", async () => {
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
    // Pas de nom ni d'e-mail à saisir : l'attribution est automatique, et dite.
    expect(document.querySelectorAll("[data-nouveau] input")).toHaveLength(1);
    expect(v.q("[data-attribution]")?.textContent).toContain("(Elpis agent)");
    button().click();
    await nextTick();
    expect(v.root.gitInit).toHaveBeenCalledTimes(1);
    expect(v.clones).toEqual([]);
    // Opération en cours : Entrée ne relance rien, le libellé reste celui de l'opération quand on change d'onglet.
    v.state.gitLoading.value = true;
    await nextTick();
    v.q<HTMLInputElement>("#init-dossier")!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter" }));
    expect(v.root.gitInit).toHaveBeenCalledTimes(1);
    expect(button().textContent?.trim()).toBe("Initialisation…");
    v.q<HTMLButtonElement>('[data-source="url"]')!.click();
    await nextTick();
    expect(button().textContent?.trim()).toBe("Initialisation…");
    v.state.gitLoading.value = false;
    // L'erreur d'un clonage ne suit pas sous « Nouveau dépôt ».
    v.state.gitError.value = GIT_REFUSAL;
    v.state.gitCloneCreds.value.refused = true;
    await nextTick();
    expect(v.q("[data-erreur]")).not.toBeNull();
    v.q<HTMLButtonElement>('[data-source="nouveau"]')!.click();
    await nextTick();
    expect(v.q("[data-erreur]")).toBeNull();
    expect(v.state.gitCloneCreds.value.refused).toBe(false);
    // Flèche droite depuis le dernier onglet : retour au premier.
    v.q("[role=tablist]")!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    await nextTick();
    expect(v.q('[data-source="depots"]')?.getAttribute("aria-selected")).toBe("true");
    await v.type("#clone-url", "https://github.com/acme/api.git");
    expect(v.q("[data-acces]")?.textContent?.replace(/\s+/gu, " ")).toContain(
      "Compte github.com/acme · robot (le plus précis pour cette URL)",
    );
    // Un seul compte sur le serveur : rien à préciser.
    await v.type("#clone-url", "https://forge.lan/a/b.git");
    expect(v.q("[data-acces]")?.textContent).not.toContain("le plus précis");
  });

  it("réouverture : la liste des dépôts attend la fin de l'animation d'ouverture, le focus revient au filtre", async () => {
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

  it("récapitulatif : rien de choisi, adresse en cours, adresse SSH ou autre refusée avec la raison ; « Cloner » n'est offert qu'une fois le dépôt lu", async () => {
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
    // Identifiants ou requête dans l'adresse : le serveur la refuserait, aucun compte n'est annoncé.
    await v.type("#clone-url", "https://bob:jeton@github.com/acme/api.git");
    expect(read()).toBe("URL non acceptée");
    expect(v.q("[data-aide]")?.textContent).toContain("Identifiants dans l'URL refusés");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(button().disabled).toBe(true);
    await v.type("#clone-url", "https://github.com/acme/api.git?x=1");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(button().disabled).toBe(true);
    // Schéma en majuscules : la même adresse, donc le même compte.
    await v.type("#clone-url", "HTTPS://github.com/acme/api.git");
    expect(read()).toBe("acme/api sur github.com");
    expect(v.q("[data-acces]")?.getAttribute("data-etat")).toBe("account");
    expect(button().disabled).toBe(false);
    // Adresse refusée : aucune saisie n'est offerte, donc pas conseillée.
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

  it("l'adresse dit quel compte servira ; sans compte : identifiants saisis sur place, enregistrés pour la portée proposée puis choisie", async () => {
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
    // Même hôte, autre dépôt : les identifiants restent, la portée choisie ne suit pas.
    await v.type("#clone-url", "https://forge.lan/autre/depot.git");
    expect(v.state.gitCloneCreds.value).toMatchObject({ open: true, token: "tok", scope: null });
    expect(v.q<HTMLSelectElement>("#clone-portee")?.value).toBe("");
    // Même hôte en http : ce qui a été saisi pour https ne part pas en clair.
    await v.type("#clone-url", "http://forge.lan/autre/depot.git");
    expect(v.state.gitCloneCreds.value).toMatchObject({ open: false, token: "" });
    // Rien ne part encore : la mention « en clair » ne vient qu'avec des identifiants saisis ou un compte utilisé.
    expect(v.q("[data-clair]")).toBeNull();
    v.q<HTMLButtonElement>("[data-saisir]")!.click();
    await nextTick();
    await v.type("#clone-jeton", "tok2");
    expect(v.q("[data-clair]")?.textContent).toContain("http : envoi en clair");
    await v.type("#clone-url", "git@github.com:acme/api.git");
    expect(v.q("[data-acces]")?.textContent?.trim()).toBe("—");
    expect(v.q("[data-identifiants]")).toBeNull();
  });

  it("identifiants saisis pour un hôte : oubliés dès que l'adresse change d'hôte (dépôt choisi dans la liste compris) et à la fermeture", async () => {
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

  it("compte sans jeton : annoncé comme tel ; une portée déjà prise dit qu'elle remplace son jeton ; adresse illisible sur un hôte déjà pris : identifiants pour ce clone seulement, rien n'est envoyé à enregistrer", async () => {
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
    // Même hôte : le bloc reste ouvert.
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

  it("compte au jeton importé à vérifier : dit, avec le chemin vers Comptes Git ; sa portée ne peut pas être choisie", async () => {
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

  it("refus d'accès : le message le dit avant le détail, le focus va à l'identifiant ; « Comptes Git » ferme la fenêtre et ouvre la partie des Paramètres", async () => {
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

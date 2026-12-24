// SPDX-License-Identifier: MIT
/** apps/frontend/test/settings/mcp-manager-modal.test.ts — rendering of the two-pane MCP manager: marks in the list, fields in the order of the work, the action bar and its guard, read-only shared server, inline deletion. */
import { createApp, h, nextTick } from "vue";
import type { App } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import McpManagerModal from "../../src/components/settings/McpManagerModal.vue";
import { SETTINGS_DOMAIN_KEY } from "../../src/features/settings/domain";
import { appels as calls, etat as fakeDomain } from "../chat/page/montage";

let app: App | null = null;
afterEach(() => {
  app?.unmount();
  app = null;
  calls.length = 0;
  document.body.innerHTML = "";
});

const GIT = {
  id: "server_1",
  name: "Git",
  type: "http",
  url: "http://git.lan/mcp",
  command: "",
  visible: true,
};
const HIDDEN = {
  id: "server_2",
  name: "Notes",
  type: "http",
  url: "http://n.lan/mcp",
  command: "",
  visible: false,
};
const DIRECTORY = {
  id: "shared:3",
  name: "Directory",
  type: "http",
  url: "http://a.lan/mcp",
  enabled: true,
  has_auth: true,
  shared: true,
};
const form = (o: Record<string, unknown> = {}) => ({
  scope: "personal",
  id: "server_1",
  name: "Git",
  type: "http",
  url: "http://git.lan/mcp",
  command: "",
  auth_mode: "",
  auth_user: "",
  auth_secret: "",
  has_auth: false,
  headers: [],
  env: [],
  enabled: true,
  ...o,
});
const passed = { busy: false, ok: true, msg: "", ms: 62, names: ["list_repos", "get_file"] };

function mount(values: Record<string, unknown>): Record<string, unknown> {
  const domain = fakeDomain<Record<string, unknown>>({
    showMcpManagerModal: true,
    settings: { mcp_servers: [GIT, HIDDEN] },
    user: { username: "bob", role: "admin" },
    sharedMcpServers: [DIRECTORY],
    mcpPersonalList: [GIT, HIDDEN],
    mcpSharedList: [DIRECTORY],
    pinnedServers: [GIT],
    mcpSearch: "",
    mcpSel: "p:server_1",
    mcpForm: form(),
    mcpTests: { server_1: passed, server_2: { ...passed, ok: false, msg: "boom", names: [] } },
    mcpAuto: { name: false, type: false },
    mcpPlaceholder: "",
    mcpPlaceholderLeft: false,
    mcpInactive: false,
    mcpDirty: false,
    mcpGuard: null,
    mcpConfirming: false,
    mcpErrors: {},
    mcpError: "",
    mcpBusy: false,
    mcpFlash: "",
    mcpIsPinned: () => true,
    isSharedVisible: () => false,
    ...values,
  });
  const host = document.createElement("div");
  document.body.appendChild(host);
  app = createApp({ render: () => h(McpManagerModal) });
  app.config.warnHandler = () => {};
  app.provide(SETTINGS_DOMAIN_KEY, domain as never);
  app.mount(host);
  return domain;
}

const buttons = (): HTMLButtonElement[] => [...document.querySelectorAll<HTMLButtonElement>("button")];
const button = (text: string): HTMLButtonElement | undefined =>
  buttons().find((b) => b.textContent?.trim() === text);
const rows = (): HTMLElement[] => [...document.querySelectorAll<HTMLElement>("[data-mcp-row]")];
const footer = (): HTMLElement | null => document.querySelector("section footer");

describe("two-pane MCP manager", () => {
  it("list: new server first, a mark only for a failed test, a server out of the panel or another account's choice", () => {
    mount({});
    expect(rows().map((r) => r.textContent?.trim())).toEqual([
      "Nouveau serveur",
      "Git",
      "NotesDernier test en échec",
      "DirectoryPas dans le panneau",
    ]);
    expect(rows()[1]?.getAttribute("aria-current")).toBe("true");
    rows()[3]?.click();
    expect(calls.find((c) => c[0] === "mcpSelect")?.[1]).toBe("s:shared:3");
  });

  it("fields follow the work: address, name, authentication; the type is said under the address", () => {
    mount({});
    const labels = [...document.querySelectorAll("fieldset label[for]")].map((l) => l.textContent?.trim());
    expect(labels).toEqual(["Adresse", "Nom", "Authentification"]);
    expect(document.body.textContent).toContain("HTTP · passer en SSE");
    button("passer en SSE")?.click();
    expect(calls.find((c) => c[0] === "mcpSetType")?.[1]).toBe("sse");
    const url = document.getElementById("mcp-url") as HTMLInputElement;
    url.value = "https://x.example.com/sse";
    url.dispatchEvent(new Event("input"));
    expect(calls.find((c) => c[0] === "mcpSetUrl")?.[1]).toBe("https://x.example.com/sse");
  });

  it("action bar: Delete apart, the result opens the tools found, Test and Save waiting for a change", async () => {
    mount({});
    const bar = footer();
    expect(
      [...(bar?.querySelectorAll("button") ?? [])].map((b) => b.textContent?.replace(/\s+/g, " ").trim()),
    ).toEqual(["Supprimer", "2 outils · 62 ms", "Tester", "Enregistrer"]);
    expect(button("Enregistrer")?.getAttribute("aria-disabled")).toBe("true");
    bar?.querySelector<HTMLButtonElement>("[aria-expanded]")?.click();
    await nextTick();
    expect(document.body.textContent).toContain("2 outils proposés par Git");
    expect([...document.querySelectorAll("section li")].map((l) => l.textContent?.trim())).toEqual([
      "list_repos",
      "get_file",
    ]);
  });

  it("Enter in a field saves; a change shows the unsaved mark and enables Save", async () => {
    mount({ mcpDirty: true });
    expect(document.querySelector('h4 [title="Modifications non enregistrées"]')).toBeTruthy();
    expect(button("Enregistrer")?.getAttribute("aria-disabled")).toBeNull();
    document
      .getElementById("mcp-name")
      ?.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(calls.map((c) => c[0])).toContain("mcpSave");
  });

  it("the guard takes the bar: Discard or Save", async () => {
    const domain = mount({ mcpDirty: true });
    domain["mcpGuard"] = "s:shared:3";
    await nextTick();
    expect(footer()?.getAttribute("role")).toBe("alert");
    expect(footer()?.textContent).toContain("Modifications non enregistrées");
    button("Abandonner")?.click();
    expect(calls.map((c) => c[0])).toContain("mcpDiscard");
  });

  it("a refused test is read under the authentication, any other failure under the address", () => {
    mount({
      mcpTests: { server_1: { busy: false, ok: false, msg: "HTTP 401", ms: 0, names: [] } },
    });
    expect(document.body.textContent).toContain("Le serveur refuse l'accès (HTTP 401) : vérifiez le secret.");
    app?.unmount();
    mount({
      mcpTests: {
        server_1: { busy: false, ok: false, msg: "connexion refusée", ms: 0, names: [] },
      },
    });
    expect(document.body.textContent).toContain("Échec du test : connexion refusée");
    expect(document.getElementById("mcp-url")?.getAttribute("aria-invalid")).toBe("true");
  });

  it("a template placeholder left in the address is pointed out, and Test waits for it", () => {
    mount({
      mcpSel: "new",
      mcpForm: form({ id: "", name: "Jenkins", url: "https://VOTRE-JENKINS/mcp-server/sse", type: "sse" }),
      mcpPlaceholder: "VOTRE-JENKINS",
      mcpPlaceholderLeft: true,
      mcpTests: {},
    });
    expect(document.body.textContent).toContain("Remplacez VOTRE-JENKINS par l'adresse de votre service.");
    expect(button("Tester")?.disabled).toBe(true);
  });

  it("new server: the name suggested from the address says so; headers stay folded until asked for", async () => {
    mount({
      mcpSel: "new",
      mcpForm: form({ id: "", name: "Gitea", url: "https://mcp.gitea.example.com/mcp" }),
      mcpAuto: { name: true, type: true },
      mcpTests: {},
    });
    expect(document.body.textContent).toContain("Proposé d'après l'adresse.");
    expect(document.body.textContent).toContain("HTTP, reconnu à l'adresse");
    expect(button("Supprimer")).toBeUndefined();
    expect(document.querySelector("[data-mcp-pair]")).toBeNull();
    button("En-têtes")?.click();
    expect(calls.find((c) => c[0] === "mcpAddPair")?.[2]).toBe("headers");
  });

  it("shared server seen by an ordinary account: read only, no action bar", () => {
    mount({
      user: { username: "alice", role: "user" },
      mcpSel: "s:shared:3",
      mcpForm: form({ scope: "shared", id: "shared:3", name: "Directory", has_auth: true }),
    });
    expect(footer()).toBeNull();
    expect(document.body.textContent).toContain("Géré par l'administrateur");
    expect(document.body.textContent).toContain("vous choisissez seulement de l'afficher");
  });

  it("unusable secret: an ordinary account is sent to an administrator for a shared server or a missing vault key, asked to re-enter its own", () => {
    mount({
      user: { username: "alice", role: "user" },
      mcpSel: "s:shared:3",
      mcpForm: form({
        scope: "shared",
        id: "shared:3",
        name: "Directory",
        has_auth: true,
        secret_error: "undecryptable",
      }),
    });
    expect(document.body.textContent).toContain("demandez à un administrateur de le ressaisir");
    app?.unmount();
    mount({ user: { username: "alice", role: "user" }, mcpForm: form({ secret_error: "key_unavailable" }) });
    expect(document.body.textContent).toContain("prévenez un administrateur");
    app?.unmount();
    mount({ user: { username: "alice", role: "user" }, mcpForm: form({ secret_error: "missing" }) });
    expect(document.body.textContent).toContain("Secret retiré du coffre : ressaisissez-le.");
  });

  it("new shared server: scope Tous, Publish button, nothing local", () => {
    mount({ mcpSel: "new", mcpForm: form({ scope: "shared", id: "", name: "" }), mcpTests: {} });
    expect(buttons().some((b) => b.textContent?.trim() === "Local")).toBe(false);
    expect(button("Tous")?.getAttribute("aria-pressed")).toBe("true");
    expect(button("Publier")).toBeTruthy();
  });

  it("deletion: the same button confirms in place; a double click does not delete", async () => {
    const domain = mount({});
    const before = button("Supprimer");
    before?.click();
    expect(calls.map((c) => c[0])).toContain("mcpRequestDelete");
    domain["mcpConfirming"] = true;
    await nextTick();
    const after = button("Confirmer la suppression");
    expect(after).toBe(before);
    expect(footer()?.firstElementChild).toBe(after);
    expect(document.getElementById("mcp-delete-question")?.textContent).toContain(
      "cliquez de nouveau pour confirmer",
    );
    after?.click();
    expect(calls.map((c) => c[0])).not.toContain("mcpDelete");
    await new Promise((r) => setTimeout(r, 420));
    after?.click();
    expect(calls.map((c) => c[0])).toContain("mcpDelete");
    expect(after?.nextElementSibling?.textContent?.trim()).toBe("Annuler");
    button("Annuler")?.click();
    expect(calls.map((c) => c[0])).toContain("mcpCancelDelete");
  });

  it("a refused save puts the cursor on the first field in error, in the order of the form", async () => {
    const domain = mount({
      mcpDirty: true,
      mcpTests: { server_1: { busy: false, ok: false, msg: "boom", ms: 0, names: [] } },
    });
    domain["mcpSave"] = async () => {
      domain["mcpErrors"] = { name: "Nom requis" };
      return false;
    };
    button("Enregistrer")?.click();
    await new Promise((r) => setTimeout(r, 0));
    await nextTick();
    expect(document.activeElement?.id).toBe("mcp-name");
  });

  it("a shared server the administrator turned off cannot be shown in the panel", () => {
    mount({
      mcpSel: "s:shared:3",
      mcpForm: form({ scope: "shared", id: "shared:3", name: "Directory", enabled: false }),
      mcpInactive: true,
    });
    expect(document.body.textContent).not.toContain("Afficher dans le panneau MCP");
    expect(document.body.textContent).toContain("Actif pour tous");
  });

  for (const [role, expected] of [
    ["admin", "Remplacez-le par une adresse HTTP ou SSE"],
    ["user", "Demandez à votre administrateur de le remplacer"],
  ] as const) {
    it(`saved local server, role ${role}: read only, a notice fitted to what the account can do`, () => {
      mount({
        user: { username: "alice", role },
        mcpSel: "p:s",
        mcpForm: form({ id: "s", name: "S", type: "stdio", command: "run" }),
        mcpTests: {},
      });
      expect(document.body.textContent).toContain(expected);
      expect(document.getElementById("mcp-command")?.hasAttribute("readonly")).toBe(true);
      expect(document.getElementById("mcp-name")?.hasAttribute("readonly")).toBe(true);
      expect(button("Enregistrer")).toBeUndefined();
      expect(button("Tester")).toBeUndefined();
      expect(button("Supprimer")).toBeTruthy();
    });
  }

  it("no folder import, even for the administrator", () => {
    mount({});
    expect(document.querySelector('button[aria-label="Importer un dossier"]')).toBeNull();
    expect(document.body.textContent).not.toContain("Dossiers");
  });
});

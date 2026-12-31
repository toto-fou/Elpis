// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash-commands.test.ts — what each "/" command lists, refuses and does. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { computed, nextTick, ref, watch } from "vue";

import type { SlashContext } from "../../../src/features/chat/composer/slash-commands";
import { createSandbox } from "../../../src/features/settings/sandbox";
import { bacMoi, clientSurFetch, json, vider } from "../../aides";
import { job, mountSlash, SECRETS, SKILLS, TEMPLATES } from "./slash-fixture";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("/skills, /prompt, /template", () => {
  it("searches a skill by its domain, its tags and its description", () => {
    const b = mountSlash();
    for (const typed of ["dev", "qualite", "changement"]) {
      b.type("/skills " + typed);
      expect(b.rows()).toEqual(["code-review"]);
    }
    expect(b.row("code-review")).toMatchObject({ checked: false, detail: "Relit un changement", mono: true });
  });

  it("counts the pinned skills", () => {
    const b = mountSlash({ pinnedSkills: SKILLS });
    b.type("/ski");
    expect(b.row("/skills")?.note).toBe("2 épinglés");
  });

  it("searches the whole text of a prompt, and names a received one", () => {
    const b = mountSlash();
    b.type("/prompt réunion");
    expect(b.rows()).toEqual(["Compte rendu"]);
    b.type("/prompt anglais");
    expect(b.row("Traduis en anglais")?.note).toBe("partagé");
  });

  it("opens a template, or the page that creates one", async () => {
    const b = mountSlash();
    b.type("/template mail");
    await b.press("Enter");
    expect(b.context.openTemplate).toHaveBeenCalledExactlyOnceWith(TEMPLATES[1]);
    b.type("/template ");
    expect(b.rows()).toEqual(["Résumé de réunion", "mail", "Nouveau template"]);
    await b.press("ArrowUp", "Enter");
    expect(b.context.newTemplate).toHaveBeenCalledTimes(1);
    b.type("/nouveau");
    expect(b.rows()).toEqual(["/new"]);
  });

  it("puts the template whose shortcut is typed before a title that starts the same way", () => {
    const b = mountSlash({
      templatesAll: [
        { name: "relance", title: "Mail de relance", content: "" },
        { name: "mail", title: "Courrier au client", content: "" },
      ],
    });
    for (const text of ["/template mail", "/mail"]) {
      b.type(text);
      expect(b.rows()).toEqual(["Courrier au client", "Mail de relance"]);
    }
  });
});

describe("/plan", () => {
  it("switches the mode and says it", async () => {
    const b = mountSlash();
    b.type("/plan");
    await b.press("Enter");
    b.type("/plan");
    expect(b.row("/plan")?.note).toBe("actif");
    await b.press("Enter");
    expect(vi.mocked(b.context.setPlanMode).mock.calls).toEqual([[true], [false]]);
    expect(b.toasts.map(([m]) => m)).toEqual([
      "Mode plan actif — outils d'écriture retirés jusqu'à la réponse.",
      "Mode plan coupé.",
    ]);
  });

  it("follows a typed on or off, and says when it is already so", async () => {
    const b = mountSlash({ currentChatId: null });
    for (const [typed, row] of [
      ["/plan ON", "Activer le mode plan"],
      ["/plan on", "Activer le mode plan"],
      ["/plan off", "Couper le mode plan"],
    ] as const) {
      b.type(typed);
      expect(b.rows()).toEqual([row]);
      await b.press("Enter");
    }
    expect(b.toasts).toEqual([
      ["Mode plan armé — la conversation démarrera sans outils d'écriture.", "success"],
      ["Mode plan déjà actif.", "info"],
      ["Mode plan coupé.", "success"],
    ]);
  });

  it("sends the text typed after it in plan mode", async () => {
    const b = mountSlash();
    b.type("/plan range les imports\npuis vérifie");
    await b.press("Enter");
    expect(b.context.planMode).toBe(true);
    expect(b.sent).toEqual(["range les imports\npuis vérifie"]);
  });

  it("never sends when the mode cannot be switched: the text stays as typed", async () => {
    const b = mountSlash({ setPlanMode: vi.fn(() => Promise.resolve(false)) });
    b.type("/plan range les imports");
    await b.press("Enter");
    expect(b.sent).toEqual([]);
    expect(b.inputMessage.value).toBe("/plan range les imports");
  });

  it("is refused while generating", async () => {
    const b = mountSlash({ isStreaming: true });
    b.type("/plan range");
    expect(b.row("/plan")?.refusal).toBe("Hors génération");
    await b.press("Enter");
    expect(b.context.setPlanMode).not.toHaveBeenCalled();
  });
});

describe("/model, /effort, /mcp", () => {
  const connector = { id: "7", label: "Atelier" };
  const models: Partial<SlashContext> = {
    pickerConnectors: [connector],
    pickerConnModels: { "7": ["devstral-3"] },
  };

  it("shows the model in use, lists every server and marks the loaded model", async () => {
    const b = mountSlash(models);
    b.type("/mod");
    expect(b.row("/model")?.note).toBe("Qwen4");
    b.type("/model ");
    expect(b.context.loadModels).toHaveBeenCalledTimes(1);
    expect(b.menu.slashView.value?.rows).toMatchObject([
      { title: "Muse 1.5", group: "Serveur intégré", note: "" },
      { title: "Qwen4", current: true, note: "Chargé" },
      { title: "Devstral 3", group: "Atelier" },
    ]);
    b.type("/model atelier");
    await b.press("Enter");
    expect(b.context.pickConnectorModel).toHaveBeenCalledExactlyOnceWith(connector, "devstral-3");
    b.type("/model muse");
    await b.press("Enter");
    expect(b.context.pickLocalModel).toHaveBeenCalledExactlyOnceWith("muse-1.5");
  });

  it("waits for the models while they are being read", () => {
    const b = mountSlash({ availableModels: [], modelsLoading: true });
    b.type("/model ");
    expect(b.menu.slashView.value?.message).toBe("Chargement…");
    b.context.modelsLoading = false;
    expect(b.menu.slashView.value?.message).toBe("Aucun modèle");
  });

  it("offers the efforts of the model, or says there are none", async () => {
    const b = mountSlash({
      reasoningEffortValues: ["low", "high"],
      samplingOverride: { reasoning_effort: "high" } as SlashContext["samplingOverride"],
    });
    b.type("/effort ");
    expect(b.rows()).toEqual(["Auto", "low", "high"]);
    expect(b.active()).toBe("high");
    await b.press("ArrowDown", "Enter");
    expect(b.context.pickReasoningEffort).toHaveBeenCalledExactlyOnceWith(null);
    const params = { model_id: "qwen4", supports_reasoning_effort: false };
    const none = mountSlash({ effectiveParamsData: params as SlashContext["effectiveParamsData"] });
    none.type("/effort high");
    expect(none.row("/effort")?.refusal).toBe("Non proposé par ce modèle");
    // What the previous model offered says nothing about the one just chosen.
    none.context.selectedModel = "muse-1.5";
    none.type("/effort");
    expect(none.row("/effort")?.refusal).toBe("");
  });

  it("reads again which model is loaded to know its efforts, and fills the list by itself", () => {
    const b = mountSlash({ modelsLoading: true });
    b.type("/eff");
    expect(b.row("/effort")?.refusal).toBe("");
    for (const text of ["/effort ", "/effort high"]) {
      b.type(text);
      expect(b.menu.slashView.value?.message).toBe("Chargement…");
    }
    expect(b.context.loadModels).toHaveBeenCalledTimes(1);
    b.context.modelsLoading = false;
    b.context.effectiveParamsLoading = true;
    expect(b.menu.slashView.value?.message).toBe("Chargement…");
    b.context.effectiveParamsLoading = false;
    expect(b.menu.slashView.value?.message).toBe("Disponible une fois le modèle chargé");
    b.context.reasoningEffortValues = ["low", "high"];
    expect(b.rows()).toEqual(["high"]);
  });

  it("says the server and the id of a model found by its name", () => {
    const b = mountSlash({
      availableModels: ["qwen4-q4", "qwen4-q8"],
      pickerConnectors: [connector],
      pickerConnModels: { "7": ["qwen4"] },
    });
    b.type("/model qwen");
    expect(b.menu.slashView.value?.rows.map((r) => `${r.detail} · ${r.note}`).sort()).toEqual([
      "qwen4 · Atelier",
      "qwen4-q4 · Serveur intégré",
      "qwen4-q8 · Serveur intégré",
    ]);
    // A single server is not repeated on each row.
    const one = mountSlash();
    one.type("/model muse");
    expect(one.menu.slashView.value?.rows[0]?.note).toBe("");
  });

  it("ticks the tools of the chat, and disappears when MCP is off", async () => {
    const toggle = vi.fn();
    const b = mountSlash({
      toolChoices: () => [
        { key: "files", label: "Fichiers", group: "settings:mcp.panel.internal", tools: 9, on: true, toggle },
        { key: "ext:3", label: "Tickets", group: "settings:mcp.panel.external", on: false, toggle },
      ],
    });
    b.type("/mc");
    expect(b.row("/mcp")?.note).toBe("1 activé");
    b.type("/mcp ti");
    expect(b.menu.slashView.value?.rows).toMatchObject([{ title: "Tickets", note: "Externes" }]);
    expect(b.context.loadMcpUserCategories).toHaveBeenCalledTimes(1);
    b.type("/mcp ");
    expect(b.menu.slashView.value?.rows).toMatchObject([
      { title: "Fichiers", group: "Internes", detail: "9 outils", checked: true },
      { title: "Tickets", group: "Externes", detail: "", checked: false },
    ]);
    await b.press(" ");
    expect(toggle).toHaveBeenCalledTimes(1);
    expect(b.menu.showSlash.value).toBe(true);
    const off = mountSlash({ settings: { enable_mcp: false } });
    off.type("/");
    expect(off.rows()).not.toContain("/mcp");
  });
});

describe("/secret", () => {
  it("ticks a secret, with the sites it opens", async () => {
    const b = mountSlash();
    b.type("/secret ");
    expect(b.row("proxy")).toMatchObject({ checked: false, detail: "proxy.lan" });
    expect(b.rows()).toEqual(["intranet-admin", "proxy"]);
    await b.press(" ");
    expect(b.row("intranet-admin")?.checked).toBe(true);
    b.type("/sec");
    expect(b.row("/secret")?.note).toBe("1 attaché");
  });

  it("understands attach and detach typed by hand", async () => {
    const b = mountSlash({ secretsAttaches: SECRETS.slice(0, 1) });
    b.type("/secret attach ");
    expect(b.rows()).toEqual(["intranet-admin", "proxy"]);
    // Already attached: nothing changes, and no other secret is taken.
    b.type("/secret attach intranet-admin");
    await b.press("Enter");
    expect(b.context.toggleSecret).not.toHaveBeenCalled();
    b.type("/secret attach pro");
    await b.press("Enter");
    expect(b.context.toggleSecret).toHaveBeenCalledExactlyOnceWith(SECRETS[1]);
    b.type("/secret detach intra");
    expect(b.rows()).toEqual(["intranet-admin"]);
    await b.press("Enter");
    expect(b.context.toggleSecret).toHaveBeenLastCalledWith(SECRETS[0]);
    b.type("/secret detach --all");
    expect(b.rows()).toEqual(["Tout détacher"]);
    await b.press("Enter");
    expect(b.context.detachSecrets).toHaveBeenCalledTimes(1);
    expect(b.menu.showSlash.value).toBe(false);
    const word = mountSlash();
    word.type("/secret attached");
    expect(word.menu.slashView.value?.message).toBe("Aucun résultat pour « attached »");
  });
});

describe("/agents", () => {
  const agents = (active: boolean, available = true) => ({
    available: () => available,
    active: () => active,
    open: vi.fn(),
    toggle: vi.fn(() => Promise.resolve()),
  });

  it("switches the sub-agents, or follows on, off and open", async () => {
    const a = agents(true);
    const b = mountSlash({ agents: a });
    b.type("/age");
    expect(b.row("/agents")?.note).toBe("activés");
    await b.press("Enter");
    b.type("/agents on");
    await b.press("Enter");
    b.type("/agents off");
    await b.press("Enter");
    expect(a.toggle.mock.calls).toEqual([[false], [true], [false]]);
    b.type("/agents open");
    await b.press("Enter");
    expect(a.open).toHaveBeenCalledTimes(1);
    b.type("/agents ");
    expect(b.active()).toBe("Activer les sous-agents");
  });

  it("is only offered where the instance allows them", () => {
    const b = mountSlash({ agents: agents(false, false) });
    b.type("/");
    expect(b.rows()).not.toContain("/agents");
  });
});

describe("/sandbox", () => {
  const network = (id: string, name: string, mode: string, more = {}) => ({
    ...{ id, name, mode, description: "", ips: [], domains: [], ports: [], dns: [] },
    ...more,
  });
  const NETWORKS = [
    network("isolated", "Isolé total", "none"),
    network("work", "Chantier", "allowlist_ip", { domains: ["files.pythonhosted.org"], ports: [443] }),
    network("web", "Navigation", "bridge"),
  ];

  /** The menu over the sandbox of Settings, itself over a server that answers `state`; `accepts`: the answer to the confirmation. */
  function mountSandbox({ state = {}, role = "user", status = 200, accepts = true } = {}) {
    const calls: string[] = [];
    const openConfirm = vi.fn((_title: string, _text: string) => Promise.resolve(accepts));
    const toasts: [string, string | undefined, string | undefined][] = [];
    const answer = { ...bacMoi(), network_profiles: NETWORKS, ...state };
    const server = { status, answer };
    const sandbox = createSandbox(
      { computed, nextTick, ref, watch },
      {
        showToast: (message, type, o) => void toasts.push([message, type, o?.key]),
        http: clientSurFetch((url, init) => {
          calls.push(
            `${init?.method ?? "GET"} ${url}${typeof init?.body === "string" ? " " + init.body : ""}`,
          );
          if (init?.method !== "POST") return json(answer, server.status);
          if (typeof init.body !== "string") return json({ ok: true, container: { running: true } });
          answer.network_profile_id = (JSON.parse(init.body) as typeof answer).network_profile_id;
          const { network_profile_id } = answer;
          return json({ ok: true, mode: "docker", network_profile_id, bootstrap: { container: {} } });
        }),
        openConfirm,
        openPrompt: () => Promise.resolve(null),
      },
      ref(false),
    );
    return { ...mountSlash({ sandbox, user: { role } }), calls, server, openConfirm, sandboxToasts: toasts };
  }

  it("reads the networks each time its list opens, and starts on the one in use", async () => {
    const b = mountSandbox({ state: { network_profile_id: "work" } });
    b.type("/sand");
    expect(b.active()).toBe("/sandbox");
    expect(b.calls).toEqual([]);
    b.type("/sandbox ");
    expect(b.menu.slashView.value).toMatchObject({ rows: [], message: "Chargement…" });
    await vider();
    expect(b.menu.slashView.value?.rows).toMatchObject([
      { title: "Isolé total", detail: "Aucun accès à Internet", note: "isolé", current: false },
      { title: "Chantier", detail: "1 site · HTTPS", note: "filtré", current: true },
      { title: "Navigation", detail: "Tout Internet", note: "ouvert", current: false },
      { title: "Redémarrer", refusal: "" },
      { title: "Paramètres" },
    ]);
    expect(b.active()).toBe("Chantier");
    b.type("");
    b.type("/sandbox ");
    expect(b.calls).toEqual(["GET /api/sandbox/me", "GET /api/sandbox/me"]);
  });

  it.each(["chant", "filtré", "work", "files.python", "pythonhosted", "1 site"])(
    "%s finds its network",
    async (typed) => {
      const b = mountSandbox();
      b.type("/sandbox ");
      await vider();
      b.type("/sandbox " + typed);
      expect(b.rows()).toEqual(["Chantier"]);
    },
  );

  it("changes the network once confirmed, says so and leaves nothing running behind", async () => {
    const b = mountSandbox();
    b.type("/sandbox ");
    await vider();
    b.type("/sandbox ouvert");
    await b.press("Enter");
    await vider();
    expect(b.openConfirm.mock.calls[0]?.[0]).toBe("Passer au réseau « Navigation » ?");
    expect(b.calls.slice(1)).toEqual([
      'POST /api/sandbox/me {"mode":"docker","network_profile_id":"web"}',
      "GET /api/sandbox/me",
    ]);
    expect(b.sandboxToasts).toEqual([
      ["Enregistrement du réseau…", "info", "sandbox-transition"],
      ["Réseau : Navigation", "success", "sandbox-transition"],
    ]);
    expect(b.inputMessage.value).toBe("");
    b.type("/sandbox ");
    expect(b.active()).toBe("Navigation");
  });

  it("changes nothing when the confirmation is refused, and only names the network in use, read again", async () => {
    const b = mountSandbox({ accepts: false });
    b.type("/sandbox ");
    await vider();
    b.type("/sandbox web");
    await b.press("Enter");
    await vider();
    expect(b.openConfirm).toHaveBeenCalledTimes(1);
    b.type("/sandbox isolé");
    await b.press("Enter");
    await vider();
    expect(b.openConfirm).toHaveBeenCalledTimes(1);
    expect(b.sandboxToasts).toEqual([["Réseau : Isolé total", "info", undefined]]);
    // Its list opened twice, then the network read again.
    expect(b.calls).toEqual(Array(3).fill("GET /api/sandbox/me"));
  });

  it("asks before going back to a network that another page has replaced", async () => {
    const b = mountSandbox({ accepts: false });
    b.type("/sandbox ");
    await vider();
    b.server.answer.network_profile_id = "web";
    b.type("/sandbox isolé");
    await b.press("Enter");
    await vider();
    expect(b.openConfirm.mock.calls[0]?.[0]).toBe("Passer au réseau « Isolé total » ?");
    expect(b.sandboxToasts).toEqual([]);
  });

  it("refuses the networks it knew once the sandbox is unavailable, and names none of them", async () => {
    const b = mountSandbox();
    b.type("/sandbox ");
    await vider();
    b.server.status = 502;
    b.type("/sandbox isolé");
    await b.press("Enter");
    await vider();
    expect(b.sandboxToasts.map(([m]) => m)).toEqual([
      "Échec. Réessayez, ou demandez à votre administrateur.",
    ]);
    b.type("/sandbox ");
    expect(b.row("Navigation")?.refusal).toBe("Indisponible");
  });

  it("says that it failed when the choice was not kept", async () => {
    const b = mountSandbox();
    b.type("/sandbox ");
    await vider();
    Object.defineProperty(b.server.answer, "network_profile_id", {
      get: () => "isolated",
      set: () => undefined,
      enumerable: true,
    });
    b.type("/sandbox web");
    await b.press("Enter");
    await vider();
    expect(b.sandboxToasts.at(-1)).toEqual([
      "Échec. Réessayez, ou demandez à votre administrateur.",
      "error",
      "sandbox-transition",
    ]);
  });

  it("shows the networks but refuses them when the administrator has set one", async () => {
    const b = mountSandbox({ state: { network_profile_locked: true } });
    b.type("/sandbox ");
    await vider();
    expect(b.row("Navigation")?.refusal).toBe("Profil imposé par l'administrateur");
    b.type("/sandbox web");
    await b.press("Enter");
    expect(b.openConfirm).not.toHaveBeenCalled();
  });

  it("restarts the sandbox once confirmed, and refuses while one is under way", async () => {
    const b = mountSandbox();
    b.type("/sandbox ");
    await vider();
    b.type("/sandbox restart");
    expect(b.rows()).toEqual(["Redémarrer"]);
    await b.press("Enter");
    b.type("/sandbox ");
    expect(b.row("Redémarrer")?.refusal).toBe("Redémarrage…");
    expect(b.row("Navigation")?.refusal).toBe("Redémarrage…");
    await vider();
    expect(b.calls).toContain("POST /api/sandbox/me/restart");
    expect(b.sandboxToasts.map(([m]) => m)).toEqual(["Redémarrage…", "Sandbox redémarrée."]);
    expect(b.row("Redémarrer")?.refusal).toBe("");
  });

  it("says that the sandbox is unavailable, its settings still within reach", async () => {
    const b = mountSandbox({ status: 502 });
    b.type("/sandbox ");
    await vider();
    expect(b.rows()).toEqual(["Redémarrer", "Paramètres"]);
    expect(b.row("Redémarrer")?.refusal).toBe("Indisponible");
    b.type("/sandbox réglages");
    await b.press("Enter");
    expect(b.context.openSettingsTab).toHaveBeenCalledExactlyOnceWith("sandbox");
  });

  it.each([
    ["admin", 1],
    ["moderator", 0],
    ["user", 0],
  ])("offers the console page of the networks to %s: %i", async (role, count) => {
    const b = mountSandbox({ role });
    b.type("/sandbox ");
    await vider();
    b.type("/sandbox modifier");
    if (count) await b.press("Enter");
    expect(vi.mocked(b.context.goToAdmin).mock.calls).toEqual(Array(count).fill(["sandbox-network"]));
    b.type("/sandbox ");
    expect(b.rows()?.includes("Modifier les profils")).toBe(!!count);
  });

  it("stands for the page of Settings at the first level, and is absent without them", () => {
    const b = mountSandbox();
    b.type("/conteneur");
    expect(b.rows()).toEqual(["/sandbox"]);
    b.type("/sandbox");
    expect(b.rows()).not.toContain("Sandbox");
    b.type("/settings sandbox");
    expect(b.active()).toBe("Sandbox");
    const none = mountSlash();
    none.type("/");
    expect(none.rows()).not.toContain("/sandbox");
  });
});

describe("/jobs", () => {
  const here = [job(), job({ id: "j-00000002", label: "", command: "npm run build" })];
  const elsewhere = job({ id: "j-00000003", chat_id: "c2", chat_title: "Autre", label: "serveur" });
  const over: Partial<SlashContext> = {
    jobsChat: [...here, job({ id: "j-00000004", label: "fini", state: "exited" })],
    jobsAll: [...here, elsewhere],
  };

  it("lists the running tasks, the chat's first", () => {
    const b = mountSlash(over);
    b.type("/jo");
    expect(b.row("/jobs")?.note).toBe("2 en cours");
    for (const typed of ["/jobs ", "/jobs all", "/jobs list", "/jobs stop "]) {
      b.type(typed);
      expect(b.rows()).toEqual(["pytest", "npm run build", "Tout arrêter", "serveur"]);
    }
    expect(b.menu.slashView.value?.rows.map((r) => r.group)).toEqual([
      "Cette conversation",
      "Cette conversation",
      "Cette conversation",
      "Autres conversations",
    ]);
    expect(b.row("serveur")?.detail).toBe("Autre");
    expect(b.context.jobsRefresh).toHaveBeenCalledTimes(1);
  });

  it("stops by name, by id, or all those of the chat", async () => {
    const b = mountSlash(over);
    b.type("/jobs stop j-00000003");
    await b.press("Enter", "Enter");
    expect(b.context.jobsStop).toHaveBeenCalledExactlyOnceWith("j-00000003");
    b.type("/jobs stop all");
    await b.press("Enter");
    expect(b.row("Tout arrêter")?.question).toBe("Arrêter les 2 tâches de la conversation ?");
    await b.press("Enter");
    expect(b.context.jobsStopChat).toHaveBeenCalledTimes(1);
    b.context.jobsChat = b.context.jobsAll = [job()];
    b.type("/jobs ");
    expect(b.rows()).not.toContain("Tout arrêter");
    b.type("/jobs stop all");
    expect(b.rows()).toEqual(["Tout arrêter"]);
  });

  it("waits for the account's tasks only when the chat has none", () => {
    const b = mountSlash({ jobsAll: null });
    b.type("/jobs ");
    expect(b.menu.slashView.value?.message).toBe("Chargement…");
    b.context.jobsAll = [];
    expect(b.menu.slashView.value?.message).toBe("Aucune tâche de fond");
    b.context.jobsAll = null;
    b.context.jobsChat = [job()];
    expect(b.rows()).toEqual(["pytest"]);
  });
});

describe("/compact, /new, /export", () => {
  it("need an open chat, out of a generation", async () => {
    const b = mountSlash({ messages: [] });
    b.type("/");
    expect(b.row("/compact")?.refusal).toBe("Aucune conversation ouverte");
    expect(b.row("/new")?.refusal).toBeUndefined();
    b.context.messages = [{}];
    b.context.isStreaming = true;
    expect(b.row("/export")?.refusal).toBe("Hors génération");
    b.context.isStreaming = false;
    b.type("/compact");
    await b.press("Enter");
    expect(b.context.manualCompress).toHaveBeenCalledTimes(1);
    b.type("/new");
    await b.press("Enter");
    expect(b.context.startNewChat).toHaveBeenCalledTimes(1);
    b.type("/export pdf");
    expect(b.rows()).toEqual(["PDF"]);
    await b.press("Enter");
    expect(b.context.exportChatAs).toHaveBeenCalledExactlyOnceWith("pdf");
  });
});

describe("/settings, /memory, /usage, /help", () => {
  it("opens Settings, a page or a section, also by a former name", async () => {
    const b = mountSlash();
    b.type("/settings");
    await b.press("Enter");
    b.type("/settings git");
    expect(b.active()).toBe("Secrets › Comptes Git");
    await b.press("Enter");
    b.type("/settings apparence");
    expect(b.active()).toBe("Apparence");
    await b.press("Enter");
    b.type("/settings secrets");
    await b.press("Enter");
    expect(vi.mocked(b.context.openSettingsTab).mock.calls).toEqual([
      [],
      ["secrets:git"],
      ["appearance"],
      ["secrets"],
    ]);
  });

  it("keeps memory and usage under their own command at the first level", async () => {
    const b = mountSlash();
    b.type("/mémoire");
    expect(b.rows()).toEqual(["/memory"]);
    await b.press("Enter");
    b.type("/consommation");
    expect(b.rows()).toEqual(["/usage"]);
    await b.press("Enter");
    expect(vi.mocked(b.context.openSettingsTab).mock.calls).toEqual([["memory"], ["usage"]]);
    b.type("/settings mémoire");
    expect(b.rows()).toEqual(["Mémoire"]);
  });

  it("hides the pages of a beta feature that is not available", () => {
    const b = mountSlash();
    b.type("/settings ");
    const all = b.rows()?.length ?? 0;
    const none = mountSlash({ isBetaAvailable: () => false });
    none.type("/settings ");
    expect(none.rows()?.length).toBeLessThanOrEqual(all);
  });
});

describe("/routine", () => {
  const routines = [
    { id: 3, name: "Veille du lundi", enabled: true },
    { id: 4, name: "Rapport mensuel", enabled: false },
  ];
  const surface = () =>
    ({
      routines: ref(routines),
      loadRoutines: vi.fn(),
      openRoutine: vi.fn(),
      openRoutinesPage: vi.fn(() => Promise.resolve()),
    }) as unknown as NonNullable<SlashContext["routines"]>;

  it("opens the page, creates from a goal, or opens an existing one", async () => {
    const r = surface();
    const b = mountSlash({ routines: r });
    b.type("/routine");
    await b.press("Enter");
    expect(r.openRoutinesPage).toHaveBeenCalledTimes(1);
    b.type("/routine résumer les tickets chaque lundi");
    expect(b.rows()).toEqual(["Nouvelle routine : « résumer les tickets chaque lundi »"]);
    await b.press("Enter");
    expect(b.context.openAssistant).toHaveBeenCalledExactlyOnceWith("routine", {
      objectif: "résumer les tickets chaque lundi",
    });
    b.type("/routine rapport");
    expect(b.row("Rapport mensuel")?.note).toBe("En pause");
    await b.press("ArrowDown", "Enter");
    expect(r.openRoutine).toHaveBeenCalledExactlyOnceWith(routines[1]);
    expect(r.loadRoutines).toHaveBeenCalled();
  });

  it("is absent without the module", () => {
    const b = mountSlash();
    b.type("/routine");
    expect(b.rows()).not.toContain("/routine");
  });
});

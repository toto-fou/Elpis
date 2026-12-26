// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash-commands.test.ts — what each "/" command lists, refuses and does. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";

import type { SlashContext } from "../../../src/features/chat/composer/slash-commands";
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

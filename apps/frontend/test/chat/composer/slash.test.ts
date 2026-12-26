// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/composer/slash.test.ts — "/" menu: which "/" is read, the search, the keyboard, the text left in the composer, Escape and the Send button. */
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SlashContext } from "../../../src/features/chat/composer/slash-commands";
import { job, mountSlash, PROMPTS, SECRETS, SKILLS } from "./slash-fixture";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("first level", () => {
  it("lists the commands by group, in a fixed order", () => {
    const b = mountSlash();
    b.type("/");
    expect(b.rows()).toEqual(
      "skills prompt template plan model effort secret mcp jobs compact new export settings memory usage help"
        .split(" ")
        .map((n) => "/" + n),
    );
    expect([...new Set(b.menu.slashView.value?.rows.map((r) => r.group))]).toEqual([
      "Insérer",
      "Conversation",
      "Ouvrir",
    ]);
    expect(b.menu.slashView.value?.keys).toBe("Tab compléter · Entrée lancer · Échap fermer");
    expect(b.context.preloadCatalogue).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["/mo", "/model"],
    ["/SET", "/settings"],
    ["/réglages", "/settings"],
    ["/modèle", "/model"],
    ["/taches", "/jobs"],
    ["/setings", "/settings"],
    ["/hepl", "/help"],
    ["/mode plan", "/plan"],
    ["/code", "code-review"],
    ["/relit", undefined],
    ["/compte rendu", "Compte rendu"],
    ["/réunion", "Résumé de réunion"],
    ["/git", "Secrets › Comptes Git"],
  ])("%s finds %s first", (typed, first) => {
    const b = mountSlash();
    b.type(typed);
    if (first) expect(b.rows()?.[0]).toBe(first);
    else expect(b.rows()).toEqual(["Envoyer comme message"]);
  });

  it("puts a command before a title that starts the same way", () => {
    const b = mountSlash({ catalogueSkills: [{ name: "plan-b" }] });
    b.type("/plan");
    expect(b.rows()?.slice(0, 2)).toEqual(["/plan", "plan-b"]);
  });

  it("puts a page of the application before a skill that matches as well", () => {
    const b = mountSlash({ catalogueSkills: [{ name: "appearance" }] });
    b.type("/app");
    expect(b.rows()?.[0]).toBe("Apparence");
    expect(b.rows()).toContain("appearance");
  });

  it("finds in two letters by name and title only", () => {
    const b = mountSlash();
    b.type("/re");
    expect(b.rows()).toContain("redaction");
    expect(b.rows()).not.toContain("/settings");
    b.type("/rég");
    expect(b.rows()).toContain("/settings");
  });

  it("names where a direct row comes from, and that a skill is pinned", () => {
    const b = mountSlash({ pinnedSkills: SKILLS.slice(0, 1) });
    b.type("/code");
    expect(b.row("code-review")).toMatchObject({ note: "épinglé · Skills", icon: "ph-graduation-cap" });
    expect(b.row("code-review")?.checked).toBeUndefined();
  });

  it("offers a text that is no command as a message", async () => {
    const b = mountSlash();
    b.type("/xyz");
    expect(b.rows()).toEqual(["Envoyer comme message"]);
    await b.press("Enter");
    expect(b.sent).toEqual(["/xyz"]);
  });

  it("waits for the lists still being read before it offers a message", () => {
    const b = mountSlash({ catalogueSkills: null });
    b.type("/code-r");
    expect(b.menu.slashView.value).toMatchObject({ rows: [], message: "Chargement…" });
    expect(b.menu.slashEnter()).toBe(true);
    b.context.catalogueSkills = SKILLS;
    expect(b.rows()).toEqual(["code-review"]);
    expect(b.sent).toEqual([]);
  });

  it.each([
    ["relis avec /red", "redaction"],
    ["relis /mo", "/model"],
    ["relis /compte r", "Compte rendu"],
    ["liste les fichiers de /node", undefined],
    ["ouvre /app", undefined],
    ["vide /log", undefined],
    ["vide /rendu", undefined],
    ["regarde /git", undefined],
    ["regarde /xyz", undefined],
  ])("in a sentence, %j only finds what starts a name or a title", (typed, first) => {
    const b = mountSlash();
    b.type(typed);
    expect(b.rows()?.[0]).toBe(first);
  });
});

describe("which / is read", () => {
  it.each([
    "/etc/nginx est plein",
    "et/ou",
    "un / seul",
    "https://exemple.lan",
    "/skills\nla suite",
    "une phrase",
    "/help moi avec ça",
    "/new idée",
  ])("%j opens nothing", (typed) => {
    const b = mountSlash();
    b.type(typed);
    expect(b.rows()).toBeNull();
  });

  it("reads the command before the caret, the draft around it left alone", async () => {
    const b = mountSlash();
    b.type("avant /model qw| après");
    expect(b.rows()).toEqual(["Qwen4"]);
    await b.press("Enter");
    expect(b.inputMessage.value).toBe("avant après");
    expect(b.el.selectionStart).toBe("avant ".length);
  });

  it("takes the last command of a line when the first one finds nothing", () => {
    const b = mountSlash();
    b.type("/skills zzz yyy /mo");
    expect(b.rows()?.[0]).toBe("/model");
  });

  it("gives a free text to a command that opens the message only", () => {
    const b = mountSlash();
    b.type("/plan range /etc et\ndocumente /home");
    expect(b.rows()).toEqual(["Envoyer en mode plan"]);
    b.type("/plan\nrange le dépôt");
    expect(b.rows()).toEqual(["Envoyer en mode plan"]);
    b.type("explique /plan et ses options");
    expect(b.rows()).toBeNull();
  });

  it("lets a sentence mention a command that cannot run", () => {
    const b = mountSlash({ currentChatId: null });
    b.type("c'est quoi /compact ");
    expect(b.row("/compact")?.refusal).toBe("Aucune conversation ouverte");
    b.type("c'est quoi /compact ?");
    expect(b.rows()).toBeNull();
    b.type("c'est quoi /skills ?");
    expect(b.rows()).toBeNull();
    b.type("/export pdf");
    expect(b.row("/export")?.refusal).toBe("Aucune conversation ouverte");
  });

  it("lets a sentence follow a verb, or a list that cannot open", () => {
    const b = mountSlash({ currentChatId: null });
    for (const text of [
      "/jobs all the tasks are stuck",
      "/secret attach the token please",
      "/export en PDF ?",
    ]) {
      b.type(text);
      expect(b.rows()).toBeNull();
      expect(b.menu.slashEnter()).toBe(false);
    }
  });

  it("closes when the text changes without the keyboard", () => {
    const b = mountSlash();
    b.type("/plan ");
    b.inputMessage.value += "texte dicté";
    expect(b.menu.showSlash.value).toBe(false);
  });

  it("stays closed in an answer to the assistant's questions", () => {
    const b = mountSlash({ askUserPanel: { open: true } as SlashContext["askUserPanel"] });
    for (const text of ["/", "/new", "/plan range"]) {
      b.type(text);
      expect(b.rows()).toBeNull();
    }
  });

  it("leaves the place to the file list, then comes back", () => {
    const b = mountSlash();
    b.type("/plan lis @no");
    b.showMentionDropdown.value = true;
    expect(b.menu.showSlash.value).toBe(false);
    b.showMentionDropdown.value = false;
    expect(b.menu.showSlash.value).toBe(true);
  });
});

describe("keyboard", () => {
  it("opens the list of a command with Enter, Tab or a space", async () => {
    for (const key of ["Enter", "Tab"]) {
      const b = mountSlash();
      b.type("/mod");
      expect(await b.press(key)).toBe(true);
      expect(b.inputMessage.value).toBe("/model ");
      expect(b.rows()).toEqual(["Muse 1.5", "Qwen4"]);
    }
    const b = mountSlash();
    b.type("/model ");
    expect(b.menu.slashView.value?.command?.name).toBe("model");
  });

  it("runs a direct command with Enter; Tab only writes it", async () => {
    const b = mountSlash();
    b.type("/he");
    await b.press("Tab");
    expect(b.inputMessage.value).toBe("/help");
    expect(b.context.openHelp).not.toHaveBeenCalled();
    await b.press("Enter");
    expect(b.context.openHelp).toHaveBeenCalledTimes(1);
    expect(b.inputMessage.value).toBe("");
    expect(b.menu.showSlash.value).toBe(false);
  });

  it("writes a found row under its command with Tab", async () => {
    const b = mountSlash();
    b.type("/comptes g");
    await b.press("Tab");
    expect(b.inputMessage.value).toBe("/settings Secrets Comptes Git");
    expect(b.active()).toBe("Secrets › Comptes Git");
  });

  it("writes a prompt without a title by its first line", async () => {
    const b = mountSlash({
      cataloguePrompts: [{ id: "1", title: "", content: "Relis le texte\npuis corrige", shared: false }],
    });
    b.type("/prompt rel");
    await b.press("Tab");
    expect(b.inputMessage.value).toBe("/prompt Relis le texte");
    expect(b.menu.showSlash.value).toBe(true);
  });

  it("goes round the list with the arrows, and leaves them alone on a single row", async () => {
    const b = mountSlash();
    b.type("/model ");
    expect(b.active()).toBe("Qwen4");
    await b.press("ArrowDown");
    expect(b.active()).toBe("Muse 1.5");
    await b.press("ArrowUp");
    expect(b.active()).toBe("Qwen4");
    b.type("/model muse");
    expect(await b.press("ArrowUp")).toBe(false);
  });

  it("goes back to the commands with Backspace on an empty list", async () => {
    const b = mountSlash();
    b.type("texte /secret ");
    expect(await b.press("Backspace")).toBe(true);
    expect(b.inputMessage.value).toBe("texte /");
    expect(b.active()).toBe("/secret");
    b.type("/secret ab");
    expect(await b.press("Backspace")).toBe(false);
  });

  it("leaves the keys of a shortcut or a new line", async () => {
    const b = mountSlash();
    b.type("/mo");
    expect(await b.press({ key: "Enter", shiftKey: true })).toBe(false);
    expect(await b.press({ key: "ArrowDown", ctrlKey: true })).toBe(false);
    expect(await b.press("a")).toBe(false);
  });

  it("keeps the selected row when the list changes under the eyes", async () => {
    const b = mountSlash({ jobsChat: [job({ label: "un" }), job({ id: "j-00000002", label: "deux" })] });
    b.type("/jobs ");
    await b.press("ArrowDown");
    expect(b.active()).toBe("deux");
    b.context.jobsChat = [job({ id: "j-00000009", label: "zéro" }), ...b.context.jobsChat];
    expect(b.active()).toBe("deux");
  });
});

describe("lists", () => {
  it("shows that a list is being read, then what it holds", () => {
    const b = mountSlash({ secretsMenu: null });
    b.type("/secret ");
    expect(b.menu.slashView.value).toMatchObject({ rows: [], message: "Chargement…" });
    expect(b.context.openSecretsMenu).toHaveBeenCalledTimes(1);
    b.context.secretsMenu = [];
    expect(b.menu.slashView.value?.message).toBe("Aucun secret attachable");
  });

  it("reads the catalogue when a list is opened in one go", () => {
    const b = mountSlash();
    b.type("/skills ");
    expect(b.context.preloadCatalogue).toHaveBeenCalledTimes(1);
  });

  it("says that nothing matches one word, and gives way to a sentence", () => {
    const b = mountSlash();
    b.type("/secret zzz");
    expect(b.menu.slashView.value?.message).toBe("Aucun résultat pour « zzz »");
    b.type("/secret zzz de la nuit");
    expect(b.rows()).toBeNull();
  });

  it("ticks with Space without closing; Enter keeps what is ticked and closes", async () => {
    const b = mountSlash();
    const names = (): string[] => b.context.pinnedSkills.map((s) => s.name);
    b.type("avec /skills ");
    expect(b.menu.slashView.value?.keys).toBe("Espace cocher · Entrée valider · Échap fermer");
    await b.press(" ", "ArrowDown", " ");
    expect(names()).toEqual(["code-review", "redaction"]);
    expect(b.row("redaction")?.checked).toBe(true);
    expect(b.active()).toBe("redaction");
    await b.press(" ", "Enter");
    expect(names()).toEqual(["code-review"]);
    expect(b.menu.showSlash.value).toBe(false);
    expect(b.inputMessage.value).toBe("avec ");
  });

  it("takes the active row with Enter when nothing was ticked, or when a search found it", async () => {
    const b = mountSlash();
    const names = (): string[] => b.context.pinnedSkills.map((s) => s.name);
    b.type("/skills ");
    await b.press("ArrowDown", "Enter");
    expect(names()).toEqual(["redaction"]);
    expect(b.menu.showSlash.value).toBe(false);
    b.context.pinnedSkills = [];
    b.type("/skills code");
    await b.press(" ");
    expect(b.inputMessage.value).toBe("/skills ");
    b.type("/skills reda");
    await b.press("Enter");
    expect(names()).toEqual(["code-review", "redaction"]);
    expect(b.inputMessage.value).toBe("");
  });

  it("never clears a box with Enter", async () => {
    const b = mountSlash({ pinnedSkills: SKILLS });
    for (const text of ["/skills ", "/skills reda", "/reda"]) {
      b.type(text);
      await b.press("Enter");
      expect(b.menu.showSlash.value).toBe(false);
    }
    expect(b.context.toggleSkill).not.toHaveBeenCalled();
  });

  it("lets the message follow the ticks: words that are in no title, or a new line", async () => {
    for (const [typed, message] of [
      ["/skills relis ce texte", "relis ce texte"],
      // Also in the description of a skill.
      ["avec /skills écrit", "avec écrit"],
      ["avec /skills \nreda", "avec \nreda"],
    ] as const) {
      const b = mountSlash();
      b.type(typed.replace(/(?<=skills )[^]*/, ""));
      await b.press(" ");
      b.type(typed);
      expect(b.inputMessage.value).toBe(message);
      expect(b.menu.showSlash.value).toBe(false);
    }
  });

  it("ticks a second box found by its title with Space; after a click, Space goes on with the message", async () => {
    for (const isKey of [true, false]) {
      const b = mountSlash();
      b.type("/skills ");
      if (isKey) await b.press(" ");
      else await b.menu.slashChoose(b.row("code-review")!, "click");
      b.type("/skills redaction");
      expect(await b.press(" ")).toBe(isKey);
      expect(b.context.pinnedSkills).toHaveLength(isKey ? 2 : 1);
    }
  });

  it("keeps Space for a verb and a sentence", async () => {
    const b = mountSlash();
    const space = async (text: string): Promise<boolean> => {
      b.type(text);
      return b.press(" ");
    };
    expect(await space("/skills")).toBe(false);
    expect(await space("/secret attach")).toBe(false);
    expect(await space("utilise /skills code")).toBe(false);
    expect(await space("/plan code")).toBe(false);
    expect(b.context.pinnedSkills).toEqual([]);
  });

  it("does not take a held key for a second answer", async () => {
    const b = mountSlash({ jobsChat: [job()] });
    b.type("/jobs ");
    await b.press("Enter");
    expect(await b.press({ key: "Enter", repeat: true })).toBe(true);
    expect(b.context.jobsStop).not.toHaveBeenCalled();
    expect(b.menu.slashView.value?.asking).toBe(true);
  });

  it("asks before a row that needs it: Enter twice, Escape once back", async () => {
    const b = mountSlash({ jobsChat: [job()] });
    b.type("/jobs ");
    await b.press("Enter");
    expect(b.menu.slashView.value).toMatchObject({ asking: true, keys: "Entrée confirmer · Échap annuler" });
    expect(b.row("pytest")?.question).toBe("Arrêter « pytest » ?");
    b.menu.slashDismiss();
    expect(b.menu.slashView.value?.asking).toBe(false);
    await b.press("Enter", "Enter");
    expect(b.context.jobsStop).toHaveBeenCalledExactlyOnceWith("j-3f2a1c9e");
    expect(b.menu.showSlash.value).toBe(false);
  });

  it("forgets the question when another row is selected", async () => {
    const b = mountSlash({ jobsChat: [job(), job({ id: "j-00000002", label: "build" })] });
    b.type("/jobs ");
    await b.press("Enter", "ArrowDown");
    expect(b.menu.slashView.value?.asking).toBe(false);
    await b.press("ArrowUp");
    expect(b.menu.slashView.value?.asking).toBe(false);
  });

  it("puts a prompt in place of the command, without sending it", async () => {
    const b = mountSlash();
    b.type("Bonjour /compte r| fin");
    await b.press("Enter");
    expect(b.inputMessage.value).toBe(`Bonjour ${PROMPTS[0]?.content} fin`);
    expect(b.sent).toEqual([]);
  });

  it("says that a command failed", async () => {
    const b = mountSlash({ manualCompress: vi.fn(() => Promise.reject(new Error("panne"))) });
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    b.type("/compact");
    await b.press("Enter");
    expect(b.toasts).toEqual([["Échec de /compact", "error"]]);
  });
});

describe("Escape and clicks elsewhere", () => {
  it("keeps a typed text, and stays closed while it is being typed", () => {
    const b = mountSlash();
    b.type("/mo");
    b.menu.slashDismiss();
    expect(b.inputMessage.value).toBe("/mo");
    b.type("/mod");
    expect(b.menu.showSlash.value).toBe(false);
    b.type("/");
    expect(b.menu.showSlash.value).toBe(true);
    b.menu.slashDismiss();
    b.type("/mod et /mo");
    expect(b.menu.showSlash.value).toBe(true);
  });

  it("removes the command of a list; a click elsewhere only when nothing was searched", () => {
    for (const [typed, outside, left] of [
      ["texte /model qw", true, "texte /model qw"],
      ["texte /model ", true, "texte "],
      ["texte /model qw", false, "texte "],
    ] as const) {
      const b = mountSlash();
      b.type(typed);
      const focus = vi.spyOn(b.el, "focus");
      b.menu.slashDismiss(outside);
      expect(b.inputMessage.value).toBe(left);
      expect(b.menu.showSlash.value).toBe(false);
      // The click elsewhere has given the focus.
      expect(focus).toHaveBeenCalledTimes(outside ? 0 : 1);
    }
  });

  it("opens again as soon as the word goes on after a click elsewhere", () => {
    const b = mountSlash();
    b.type("/mo");
    b.menu.slashDismiss(true);
    b.type("/mod");
    expect(b.menu.showSlash.value).toBe(true);
  });

  it("never erases a message typed after a command", () => {
    const b = mountSlash();
    b.type("/plan range le dépôt");
    b.menu.slashDismiss();
    expect(b.inputMessage.value).toBe("/plan range le dépôt");
    expect(b.menu.showSlash.value).toBe(false);
  });
});

describe("Send button and + menu", () => {
  it("runs the active row of a message that is only a command", async () => {
    const b = mountSlash();
    b.type("  /help");
    expect(b.menu.slashEnter()).toBe(true);
    await b.flush();
    expect(b.context.openHelp).toHaveBeenCalledTimes(1);
  });

  it("still runs a command written in full once the menu is closed, whatever closed it", async () => {
    const closings: ((b: ReturnType<typeof mountSlash>) => void)[] = [
      (b) => b.menu.slashDismiss(),
      (b) => b.menu.slashDismiss(true),
      (b) => b.menu.slashClose(),
      (b) => b.el.setSelectionRange(0, 0),
    ];
    for (const close of closings) {
      const b = mountSlash();
      b.type("/plan range le dépôt");
      close(b);
      expect(b.menu.slashEnter()).toBe(true);
      await b.flush();
      expect(b.context.planMode).toBe(true);
      expect(b.sent).toEqual(["range le dépôt"]);
    }
  });

  it("runs what was typed with what was dictated after it", async () => {
    const b = mountSlash({ planMode: true });
    b.type("/plan ");
    b.inputMessage.value += "range le dépôt";
    expect(b.menu.slashEnter()).toBe(true);
    await b.flush();
    expect(b.sent).toEqual(["range le dépôt"]);
    // Asked again: another tab may have left the mode.
    expect(b.context.setPlanMode).toHaveBeenCalledExactlyOnceWith(true);
  });

  it("sends any other text once the menu is closed", () => {
    const b = mountSlash();
    for (const text of ["/app", "/code-review", "/zzz", "/srv/app/plan", "/skills\nla suite"]) {
      b.type(text);
      b.menu.slashDismiss();
      expect(b.menu.slashEnter()).toBe(false);
      expect(b.inputMessage.value).toBe(text);
    }
    b.type("/plan");
    b.menu.slashDismiss();
    b.menu.slashEnter();
    b.type("/plan encore");
    expect(b.menu.showSlash.value).toBe(true);
  });

  it("sends the message without the list left open on its ticks", async () => {
    for (const [typed, message, isSent] of [
      ["relis ce texte /skills ", "relis ce texte ", true],
      ["/skills |relis ce texte", "relis ce texte", true],
      ["/skills ", "", false],
    ] as const) {
      const b = mountSlash();
      b.type(typed);
      await b.press(" ");
      expect(b.menu.slashEnter()).toBe(!isSent);
      expect(b.inputMessage.value).toBe(message);
      expect(b.context.pinnedSkills).toHaveLength(1);
      expect(b.menu.showSlash.value).toBe(false);
    }
  });

  it("sends nothing when the menu, the text or the conversation changed while the mode was switching", async () => {
    const changes: ((b: ReturnType<typeof mountSlash>) => void)[] = [
      (b) => b.menu.slashClose(),
      (b) => b.menu.slashDismiss(true),
      (b) => b.type("/plan range tout"),
      (b) => (b.inputMessage.value = "autre"),
    ];
    for (const change of changes) {
      let answer = (_: boolean): void => undefined;
      const b = mountSlash({ setPlanMode: vi.fn(() => new Promise<boolean>((done) => (answer = done))) });
      b.type("/plan range");
      await b.press("Enter");
      change(b);
      const left = b.inputMessage.value;
      answer(true);
      await b.flush();
      expect(b.sent).toEqual([]);
      expect(b.inputMessage.value).toBe(left);
    }
  });

  it("sends the text as typed when it comes with a message, or finds nothing", () => {
    const b = mountSlash();
    expect(b.menu.slashEnter()).toBe(false);
    b.type("regarde /help");
    expect(b.menu.slashEnter()).toBe(false);
    b.type("/skills ?");
    expect(b.menu.slashView.value?.message).toBe("Aucun résultat pour « ? »");
    expect(b.menu.slashEnter()).toBe(false);
  });

  it("does not send the command of an empty list, which says why it is empty", () => {
    const b = mountSlash({ secretsMenu: [], reasoningEffortValues: [] });
    for (const [text, message] of [
      ["/effort high", "Disponible une fois le modèle chargé"],
      ["/secret jira", "Aucun secret"],
    ] as const) {
      b.type(text);
      expect(b.menu.slashView.value?.message).toContain(message);
      expect(b.menu.slashEnter()).toBe(true);
      expect(b.inputMessage.value).toBe(text);
    }
    b.type("/effort de lecture du fichier ?");
    expect(b.menu.slashEnter()).toBe(false);
  });

  it("opens all the commands at the caret", () => {
    const b = mountSlash();
    b.menu.slashOpen();
    expect(b.inputMessage.value).toBe("/");
    b.menu.slashDismiss();
    b.menu.slashOpen();
    expect(b.inputMessage.value).toBe("/");
    expect(b.menu.showSlash.value).toBe(true);
    b.type("un texte| la suite");
    b.menu.slashOpen();
    expect(b.inputMessage.value).toBe("un texte / la suite");
    expect(b.rows()?.[0]).toBe("/skills");
  });
});

describe("what the full review found", () => {
  it("runs a command pasted with its line end", async () => {
    const b = mountSlash();
    b.type("/compact\n");
    expect(b.menu.slashEnter()).toBe(true);
    await b.flush();
    expect(b.context.manualCompress).toHaveBeenCalledTimes(1);
  });

  it("keeps the selected row and the verb when Tab completes", async () => {
    const twins = [job({ id: "j-1", label: "dev" }), job({ id: "j-2", label: "dev" })];
    const b = mountSlash({ jobsChat: twins, jobsAll: twins });
    b.type("/jobs ");
    await b.press("ArrowDown", "Tab", "Enter", "Enter");
    expect(b.context.jobsStop).toHaveBeenCalledExactlyOnceWith("j-2");
    const s = mountSlash({ secretsAttaches: SECRETS });
    s.type("/secret detach intra");
    await s.press("Tab");
    expect(s.inputMessage.value).toBe("/secret detach intranet-admin");
    await s.press("Enter");
    expect(s.context.toggleSecret).toHaveBeenCalledExactlyOnceWith(SECRETS[0]);
  });

  it("removes a ticked command when the typing goes on elsewhere", async () => {
    const b = mountSlash();
    b.type("relis ce texte /skills ");
    await b.press(" ");
    b.type("Bonjour| relis ce texte /skills ");
    expect(b.inputMessage.value).toBe("Bonjour relis ce texte ");
    expect(b.el.selectionStart).toBe(7);
    b.type("relis /skills ");
    await b.press(" ");
    b.type("relis /skills /secret ");
    expect(b.inputMessage.value).toBe("relis /secret ");
    expect(b.menu.slashView.value?.command?.name).toBe("secret");
  });

  it("leaves Space to the text when the caret is elsewhere, or after a click", async () => {
    const b = mountSlash();
    b.type("relis cetexte /skills ");
    await b.press(" ");
    b.el.setSelectionRange(8, 8);
    expect(await b.press(" ")).toBe(false);
    b.type("/skills ");
    const [first] = b.menu.slashView.value?.rows ?? [];
    if (first) await b.menu.slashChoose(first, "click");
    expect(await b.press(" ")).toBe(false);
    expect(await b.press("ArrowDown", " ")).toBe(true);
  });

  it("stops every task with `all`, whatever their names", async () => {
    const jobs = [job({ id: "j-1", label: "make all" }), job({ id: "j-2", label: "build" })];
    const b = mountSlash({ jobsChat: jobs, jobsAll: jobs });
    b.type("/jobs stop all");
    await b.press("Enter", "Enter");
    expect(b.context.jobsStopChat).toHaveBeenCalledTimes(1);
    expect(b.context.jobsStop).not.toHaveBeenCalled();
  });

  it("sends the request of /plan even when it names a command", async () => {
    const b = mountSlash();
    b.context.sendMessage = () => b.menu.slashEnter() || b.sent.push(b.inputMessage.value);
    b.type("/plan /compact");
    await b.press("Enter");
    expect(b.sent).toEqual(["/compact"]);
    expect(b.context.manualCompress).not.toHaveBeenCalled();
    b.type("/compact");
    expect(b.menu.slashEnter()).toBe(true);
  });

  it("says why a list is empty", () => {
    const b = mountSlash({ availableModels: [], modelsError: "Serveur injoignable" });
    b.type("/model ");
    expect(b.menu.slashView.value?.message).toBe("Serveur injoignable");
    b.type("/secret detach ");
    expect(b.menu.slashView.value?.message).toBe("Aucun secret attaché");
    b.context.selectedEngineMeta = { llamacpp: false };
    b.type("/effort ");
    expect(b.menu.slashView.value?.message).toBe("Non proposé par ce modèle");
  });

  it("opens over a list of files, and counts one character per line end", async () => {
    const b = mountSlash({ cataloguePrompts: [{ id: 1, title: "Relire", content: "a\r\nb" }] as never });
    b.showMentionDropdown.value = true;
    b.menu.slashOpen();
    expect(b.menu.showSlash.value).toBe(true);
    b.type("/prompt relire");
    await b.press("Enter");
    expect([b.inputMessage.value, b.el.selectionStart]).toEqual(["a\nb", 3]);
  });

  it.each([
    ["/move", "/plan", "setPlanMode"],
    ["/setings", "/settings", "openSettingsTab"],
    ["cherche dans /c", "cherche dans /compact", "manualCompress"],
  ] as const)(
    "%j: Enter writes the guessed command, the next one runs it",
    async (typed, written, action) => {
      const b = mountSlash();
      const run = b.context[action];
      b.type(typed);
      expect(b.menu.slashView.value?.keys).toBe("Entrée compléter · Échap fermer");
      await b.press("Enter");
      expect(b.inputMessage.value).toBe(written);
      expect(run).not.toHaveBeenCalled();
      expect(b.sent).toEqual([]);
      await b.press("Enter");
      expect(run).toHaveBeenCalledTimes(1);
      expect(b.inputMessage.value).toBe(typed.startsWith("/") ? "" : "cherche dans ");
    },
  );

  it("runs at once what an arrow or a click has chosen, until the typing or the pointer goes elsewhere", async () => {
    const b = mountSlash();
    b.type("cherche /");
    await b.press("ArrowUp", "Enter");
    expect(b.context.openHelp).toHaveBeenCalledTimes(1);
    b.type("cherche /");
    await b.press("ArrowDown");
    b.menu.slashSelect(b.row("/compact"));
    await b.press("Enter");
    expect(b.inputMessage.value).toBe("cherche /compact");
    b.type("cherche /c");
    await b.press("Enter");
    expect(b.context.manualCompress).not.toHaveBeenCalled();
    b.type("cherche /c");
    await b.menu.slashChoose(b.row("/compact")!, "click");
    expect(b.context.manualCompress).toHaveBeenCalledTimes(1);
  });

  it.each([
    ["/plam| range le dépôt", "/plan range le dépôt", "range le dépôt"],
    ["/plam |range le dépôt", "/plan range le dépôt", "range le dépôt"],
    ["/pl| range le dépôt", "/plan range le dépôt", "range le dépôt"],
    ["note : /pl |range", "note : /plan range", "note : range"],
    ["note : /pl|an range", "note : /plan range", "note : range"],
    ["/model /mode p", "/model /plan", "/model "],
  ])("%j: the draft around a guess stays", async (typed, written, left) => {
    const b = mountSlash();
    b.type(typed);
    await b.press("Enter");
    expect([b.inputMessage.value, b.context.planMode]).toEqual([written, false]);
    await b.press("Enter");
    expect([b.inputMessage.value, b.context.planMode, b.sent]).toEqual([left, true, []]);
  });

  it("finds the name mistyped before a word of a title", () => {
    const b = mountSlash();
    b.type("/modle");
    expect(b.rows()?.[0]).toBe("/model");
  });

  it("does not hold a sentence for a command that cannot run", async () => {
    const b = mountSlash({ currentChatId: null, messages: [] });
    b.type("look in /c");
    expect(await b.press("Enter")).toBe(false);
    b.type("look in /compact");
    expect(b.rows()).toEqual(["/compact"]);
  });

  it("removes the whole name when the caret is inside it", async () => {
    const b = mountSlash();
    b.type("/com|pact");
    await b.press("Enter");
    expect(b.inputMessage.value).toBe("");
    expect(b.context.manualCompress).toHaveBeenCalledTimes(1);
  });

  it("still runs in one Enter the start of a name alone in the message", async () => {
    const b = mountSlash();
    b.type("/comp");
    await b.press("Enter");
    expect(b.context.manualCompress).toHaveBeenCalledTimes(1);
  });

  it("completes a mistyped command from the Send button", () => {
    const b = mountSlash();
    b.type("/compat");
    expect(b.menu.slashEnter()).toBe(true);
    expect(b.inputMessage.value).toBe("/compact");
    expect(b.context.manualCompress).not.toHaveBeenCalled();
  });
});

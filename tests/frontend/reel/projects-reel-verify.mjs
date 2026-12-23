// SPDX-License-Identifier: MIT
/** tests/frontend/reel/projects-reel-verify.mjs — projects against the real TS core: creation, dialog (name and instructions: draft, discard, save), card and its right-click menu, first chat started in the project, new chat out of it, move by the menu and undo, header link, memory, sandbox folder (its routes simulated), deletion keeping the chats. */
// Run: ELPIS_NODE_MODULES=…/services/browser/node_modules node tests/frontend/reel/projects-reel-verify.mjs (ELPIS_SHOTS=dir: screenshots)
import {
  demarrerCoreReel,
  lancerNavigateur,
  contexteConnecte,
  attendreMontage,
  verifications,
  Client,
  apparait,
  disparait,
} from "../lib/core-reel.mjs";

const v = verifications("projects-reel");
const core = await demarrerCoreReel({ tokParS: 400, outilsEnProcessus: true });
const nav = await lancerNavigateur();
try {
  const api = new Client(core.urlMain);
  await api.req("POST", "/api/login-lite", core.comptes.user);
  const ctx = await contexteConnecte(nav, core.urlMain, core.comptes.user);
  const page = await ctx.newPage();
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e)));
  page.on("console", (m) => {
    if (/missing from the root|Vue warn/.test(m.text())) errors.push(m.text());
  });
  let n = 0;
  const shot = async (name) => {
    if (process.env.ELPIS_SHOTS) {
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${process.env.ELPIS_SHOTS}/${++n}-${name}.png` });
    }
  };
  const projects = async () => (await api.req("GET", "/api/projects")).items;
  const chats = async () => (await api.req("GET", "/api/saved/chats")).items;
  // The page, and its dialog mounted at the end of the document.
  const area = page.locator("[data-projects-page], [data-project-editor]");
  const prompt = async (text) => {
    const i = page.locator('[role="dialog"] input:visible').last();
    await i.fill(text);
    await i.press("Enter");
  };
  if (process.env.ELPIS_DARK)
    await api.req("PUT", "/api/settings", { dark_mode: true, dark_mode_auto: false });
  await page.goto(core.urlMain + "/");
  await attendreMontage(page);

  await page.locator("[data-menu-projects]").click();
  v.ok("empty list explains what a project is", await apparait(area.locator("[data-projects-empty]")));
  await shot("empty");
  await area.locator("[data-project-new]").click();
  await prompt("Elpis");
  const nameField = area.locator("[data-project-name]");
  v.ok(
    "created project opens in its dialog",
    (await apparait(nameField)) && (await nameField.inputValue()) === "Elpis",
  );
  await area.locator('[data-project-tab="instructions"]').click();
  await area.locator("[data-project-instructions]").fill("Réponds en français, en une phrase.");
  await nameField.fill("Elpis 2");
  await page.keyboard.press("Escape");
  v.ok("Escape with unsaved changes asks first", await apparait(page.locator("#app-modal-title")));
  await page.keyboard.press("Escape");
  v.ok(
    "refused: the dialog stays with what was typed",
    (await nameField.inputValue()) === "Elpis 2" &&
      (await area.locator("[data-project-instructions]").inputValue()).startsWith("Réponds"),
  );
  await shot("instructions");
  await area.locator("[data-project-save]").click();
  v.ok(
    "save: the dialog closes, core holds the name and the text",
    (await disparait(nameField)) &&
      (await projects())[0].name === "Elpis 2" &&
      (await projects())[0].instructions.startsWith("Réponds"),
  );
  const card = area.locator("[data-project-card]").first();
  await card.click({ button: "right" });
  const entry = (a) => page.locator(`#custom-context-menu [data-menu-action="${a}"]`);
  v.ok(
    "right click: menu of the project, no editor entry without a folder",
    (await apparait(entry("delete"))) && (await entry("editor").count()) === 0,
  );
  await shot("card-menu");
  await entry("edit").click();
  await nameField.fill("Elpis");
  await area.locator("[data-project-save]").click();
  v.ok("renamed from the menu", (await disparait(nameField)) && (await projects())[0].name === "Elpis");
  await area.locator("[data-project]").first().click();
  await nameField.fill("Perdu");
  await area.locator("[data-project-close]").click();
  await page.locator('[aria-labelledby="app-modal-title"] button:visible').last().click();
  v.ok(
    "cancel, confirmed: nothing kept",
    (await disparait(nameField)) &&
      (await projects())[0].name === "Elpis" &&
      (await card.innerText()).includes("Elpis"),
  );
  await area.locator("[data-project]").first().click();
  const id = (await projects())[0].id;

  await area.locator("[data-project-chat]").click();
  v.ok(
    "new chat from the dialog: chip set to the project",
    await apparait(page.locator("[data-project-chip]", { hasText: "Elpis" })),
  );
  await shot("chip");
  await page.locator("[data-project-chip] button").first().click();
  await shot("chip-menu");
  await page.keyboard.press("Escape");
  await page.locator("textarea:visible").first().fill("Bonjour");
  await page.keyboard.press("Enter");
  v.ok(
    "sent: header shows the project",
    await apparait(page.locator("[data-chat-project]", { hasText: "Elpis" })),
  );
  v.ok(
    "core: the chat is in the project",
    (await chats()).some((c) => c.project_id === id),
  );
  await disparait(page.locator('button[title="Arrêter la génération"]'));
  v.ok(
    "sidebar row: project icon alone, name on hover",
    (await apparait(page.locator('[data-row-project][title="Elpis"]'))) &&
      (await page.locator("[data-row-project]").first().innerText()).trim() === "",
  );
  await shot("chat");
  await page.reload();
  await attendreMontage(page);
  v.ok(
    "reload: the open chat still shows its project",
    await apparait(page.locator("[data-chat-project]", { hasText: "Elpis" })),
  );
  await page.keyboard.press("Control+Shift+O");
  v.ok(
    "new chat from a project chat: no project until the user picks one",
    (await apparait(page.locator("[data-project-chip]"))) &&
      !(await page.locator("[data-project-chip] button").first().innerText()).includes("Elpis"),
  );

  const other = (await chats()).find((c) => c.project_id === null);
  await page.locator(`[data-chat-id="${other.id}"]`).click({ button: "right" });
  await page.locator('[data-conv-action="move"]:visible').click();
  const panel = page.locator("[data-conv-move-panel]");
  const beside = async () => {
    // Placed once its opening animation is over.
    await page.waitForTimeout(300);
    const [m, q] = await Promise.all(
      [page.locator("#custom-context-menu"), panel].map((l) => l.boundingBox()),
    );
    const apart = q.x >= m.x + m.width || q.x + q.width <= m.x;
    return apart && q.y >= 0 && q.y + q.height <= page.viewportSize().height;
  };
  v.ok("move panel: beside the menu, inside the window", await beside());
  await page.keyboard.press("ArrowLeft");
  v.ok(
    "left arrow: back to the menu, still open",
    (await disparait(panel)) &&
      (await page.locator('[data-conv-action="move"]:visible').evaluate((e) => e === document.activeElement)),
  );
  await page.keyboard.press("ArrowRight");
  await apparait(panel);
  await page.locator("textarea:visible").first().click();
  v.ok("click elsewhere: the panel leaves with the menu", await disparait(panel));
  await page.setViewportSize({ width: 1440, height: 520 });
  await page.locator(`[data-chat-id="${other.id}"]`).click({ button: "right" });
  await page.locator('[data-conv-action="move"]:visible').click();
  v.ok("low window: panel inside it", await beside());
  await page.setViewportSize({ width: 1440, height: 900 });
  const level = async () => {
    const [m, q] = await Promise.all(
      [page.locator('[data-conv-action="move"]:visible'), panel].map((l) => l.boundingBox()),
    );
    return Math.abs(m.y - q.y) < 40;
  };
  v.ok("window resized: the panel follows its menu", (await beside()) && (await level()));
  await shot("move-menu");
  await page.locator(`[data-conv-move="${id}"]:visible`).click();
  v.ok(
    "moved by the panel",
    (await apparait(page.locator(`[data-chat-id="${other.id}"] [data-row-project]`))) &&
      (await chats()).find((c) => c.id === other.id).project_id === id,
  );
  await page.locator(".elpis-toasts button", { hasText: "Annuler" }).last().click();
  v.ok("undo puts it back", await disparait(page.locator(`[data-chat-id="${other.id}"] [data-row-project]`)));

  await page.locator("[data-menu-projects]").click();
  const empty = await api.req("POST", "/api/projects", { name: "Sans conversation" });
  await page.reload();
  await attendreMontage(page);
  await page.locator("[data-menu-projects]").click();
  await area.locator(`[data-project-card="${empty.id}"]`).waitFor();
  const lefts = (sel) => page.locator(sel).evaluateAll((l) => l.map((e) => e.getBoundingClientRect().left));
  const aligned = async (sel, count) => {
    const l = await lefts(sel);
    return l.length === count && l.every((x) => Math.abs(x - l[0]) < 0.1);
  };
  v.ok(
    "cards: + and Edit at the same place with or without a chat",
    (await aligned('[data-card-action="chat"]', 2)) && (await aligned('[data-card-action="edit"]', 2)),
  );
  const right = (sel) =>
    area
      .locator(sel)
      .first()
      .evaluate((e) => e.getBoundingClientRect().right);
  v.ok(
    "New project: over the cards, on their right edge",
    Math.abs((await right("[data-project-new]")) - (await right("[data-project-card]"))) < 0.1,
  );
  await shot("list");
  await area.locator(`[data-project-card="${empty.id}"]`).click({ button: "right" });
  await page.waitForTimeout(300);
  const texts = (sel) =>
    page.locator(sel).evaluateAll((l) =>
      l.map((e) => {
        const r = document.createRange();
        r.selectNodeContents(e.querySelector("i").nextSibling);
        return r.getBoundingClientRect().left;
      }),
    );
  const inLine = (l) => l.length > 2 && l.every((x) => Math.abs(x - l[0]) < 0.1);
  v.ok("menu: texts lined up", inLine(await texts("#custom-context-menu [data-menu-action]")));
  await page.keyboard.press("Escape");
  await area.locator(`[data-project="${empty.id}"]`).click();
  await page.waitForTimeout(300);
  v.ok("dialog: section names lined up", inLine(await texts("[data-project-tab]")));
  await page.keyboard.press("Escape");
  await disparait(nameField);
  await api.req("DELETE", `/api/projects/${empty.id}`);
  await page.locator("[data-menu-projects]").click();
  await disparait(area.locator(`[data-project-card="${empty.id}"]`));
  await area.locator('[data-card-action="last"]').first().click();
  v.ok("card: last chat opened", await apparait(page.locator("[data-chat-project]", { hasText: "Elpis" })));
  await page.locator("[data-menu-projects]").click();
  await area.locator("[data-project]").first().click();
  v.ok("dialog lists its chat", (await area.locator("[data-project-chat-row]").count()) === 1);
  await shot("project");
  await page.setViewportSize({ width: 1280, height: 800 });
  v.ok(
    "smaller window: the dialog is over the sidebar",
    await area.locator('[data-project-tab="chats"]').evaluate((e) => {
      const b = e.getBoundingClientRect();
      return e.contains(document.elementFromPoint(b.left + 4, b.top + b.height / 2));
    }),
  );
  await shot("project-1280");
  await page.setViewportSize({ width: 390, height: 800 });
  v.ok(
    "phone: room for the content of the dialog",
    (await area.locator("[data-project-filter]").boundingBox()).width > 250,
  );
  await shot("project-phone");
  await page.setViewportSize({ width: 1440, height: 900 });

  await area.locator('[data-project-tab="memory"]').click();
  v.ok("memory off: the page says so", await apparait(area.locator("[data-project-memory-off]")));
  await area.locator("[data-mem-edit]").click();
  await area.locator("[data-mem-add-memory]").click();
  await area
    .locator("[data-mem-entry-memory]")
    .fill("! Décisions / Langage du socle\nLe socle est écrit en TypeScript.\nKeywords: TS, code");
  await page.keyboard.press("Escape");
  await area.locator("[data-project]").first().click();
  await area.locator('[data-project-tab="memory"]').click();
  v.ok(
    "memory: the edit in progress survives leaving the page",
    (await area.locator("[data-mem-entry-memory]").inputValue()).includes("Le socle"),
  );
  await area.locator("[data-mem-save]").click();
  const notes = async (q = "") => (await api.req("GET", "/api/memory/state" + q)).memory_md.entries;
  v.ok(
    "memory: saved in the project, not in the general one",
    (await apparait(area.locator("[data-project-notes-folder]").first())) &&
      (await notes(`?project_id=${id}`)).length === 1 &&
      (await notes()).length === 0,
  );
  const folders = area.locator("[data-project-notes-folder]");
  v.ok(
    "memory: the seven folders are there, even empty, closed",
    (await folders.count()) === 7 && (await area.locator("[data-project-notes-folder][open]").count()) === 0,
  );
  const rules = folders.filter({ hasText: "Règles" });
  await rules.locator("summary").first().click();
  await rules.locator("[data-note-add]").click();
  await shot("note-form");
  await rules.locator("input").fill("Numéros de facture");
  await rules.locator("textarea").fill("Ne jamais les changer.");
  await page.keyboard.press("Escape");
  v.ok(
    "memory: Escape folds the form, the dialog stays and the text is kept",
    (await disparait(rules.locator("[data-note-form]"))) && (await nameField.isVisible()),
  );
  await rules.locator("[data-note-add]").click();
  await rules.locator("[data-note-save]").click();
  v.ok(
    "memory: a note added in an empty folder, which stays open",
    (await apparait(rules.locator("[data-project-note]", { hasText: "Numéros de facture" }))) &&
      (await notes(`?project_id=${id}`))[1] === "Rules / Numéros de facture\nNe jamais les changer.",
  );
  await folders.first().locator("summary").first().click();
  v.ok(
    "memory: filed in its folder, the text opens under the title",
    (await folders.first().locator("summary").first().innerText()).includes("Décisions") &&
      !(await area.locator("[data-mem-text]").first().isVisible()),
  );
  await area.locator("[data-project-note] > summary").first().click();
  v.ok("memory: note opened", await apparait(area.locator("[data-mem-text]", { hasText: "TypeScript" })));
  await shot("memory");

  // The sandbox needs a container: its routes are simulated here.
  const disk = new Map([["code", ["AGENTS.md"]]]);
  const node = (path, type) => ({ name: path.split("/").pop(), path, type });
  await page.route("**/api/sandbox/mkdir", async (r) => {
    const { path } = r.request().postDataJSON();
    if (!disk.has(path)) disk.set(path, []);
    await r.fulfill({ json: { ok: true } });
  });
  await page.route("**/api/sandbox/tree", async (r) => {
    const { paths } = r.request().postDataJSON();
    const items = (p) =>
      p === ""
        ? [...disk.keys()].map((d) => node(d, "folder"))
        : disk.get(p).map((f) => node(p + "/" + f, "file"));
    const there = paths.filter((p) => p === "" || disk.has(p));
    await r.fulfill({
      json: {
        root: "",
        folders: there.map((path) => ({ path, mtime_ns: "1", truncated: false, items: items(path) })),
        gone: paths.filter((p) => !there.includes(p)),
      },
    });
  });
  await area.locator('[data-project-tab="folder"]').click();
  await area.locator("[data-project-folder-choose]").click();
  v.ok(
    "folder: the project name is proposed",
    (await area.locator("[data-project-folder-path]").inputValue()) === "Elpis",
  );
  await area.locator("[data-project-folder-path]").fill("code");
  await shot("folder-choice");
  await area.locator("[data-project-folder-link]").click();
  v.ok(
    "folder: linked",
    (await apparait(area.locator("[data-project-folder-editor]"))) && (await projects())[0].folder === "code",
  );
  await shot("folder");
  await area.locator("[data-project-folder-editor]").click();
  v.ok(
    "folder: open and visible in the editor's explorer",
    // A click on trial reaches the row only when nothing covers it.
    await page
      .getByRole("treeitem", { name: /AGENTS\.md/ })
      .first()
      .click({ trial: true })
      .then(
        () => true,
        () => false,
      ),
  );
  await shot("folder-editor");
  await page.locator("[data-menu-projects]").click();
  await area.locator("[data-project]").first().click();
  await api.req("PUT", "/api/settings", { memory_enabled: true });
  await area.locator("[data-project-chat]").click();
  await page.locator("textarea:visible").first().fill("Où en est-on ?");
  await page.keyboard.press("Enter");
  await apparait(page.locator("[data-chat-project]", { hasText: "Elpis" }));
  await disparait(page.locator('button[title="Arrêter la génération"]'));
  const sent = JSON.stringify(core.llm.completions().at(-1).corps.messages);
  v.ok(
    "the model receives the notes and the folder of the project",
    sent.includes("Le socle est écrit en TypeScript.") && sent.includes("Folder: code"),
  );

  await page.locator("[data-menu-projects]").click();
  await card.click({ button: "right" });
  v.ok("right click: the linked folder opens from the menu", await apparait(entry("editor")));
  await page.keyboard.press("Escape");
  disk.delete("code");
  await area.locator("[data-project]").first().click();
  await area.locator('[data-project-tab="folder"]').click();
  v.ok("folder gone: said, never unlinked", await apparait(area.locator("[data-project-folder-missing]")));
  await area.locator("[data-project-folder-unlink]").click();
  v.ok("folder: unlinked", await apparait(area.locator("[data-project-folder-choose]")));

  const before = (await chats()).length;
  await area.locator("[data-project-delete]").click();
  await page.waitForTimeout(300);
  await shot("delete");
  await page
    .locator('[role="dialog"] button:visible, [role="alertdialog"] button:visible', { hasText: "Garder" })
    .click();
  v.ok(
    "deleted, chats kept",
    (await apparait(area.locator("[data-projects-empty]"))) &&
      (await chats()).length === before &&
      (await chats()).every((c) => c.project_id === null),
  );
  v.ok("no page error", errors.length === 0, errors.join(" | "));
} finally {
  await nav.close();
  await core.arreter();
}
process.exit(v.bilan());

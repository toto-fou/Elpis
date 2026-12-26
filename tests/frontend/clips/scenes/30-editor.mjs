// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/30-editor.mjs — clips of the "Sandbox and code editor" section: open, edit, quick open, AI actions, previews, Git, adding a repository, snapshots */
import { editorStage, TOP } from "../lib/fake-sandbox.mjs";
import { quoted } from "../lib/recording.mjs";

const GIT_VIEW = '.elpis-ed-vues button[aria-label^="Git"]';
const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
/** Point of a line of code: abscissa in pixels from the start of the text, at mid-height. */
const at = (x) => ({ position: { x, y: 11 } });

export default (tools) => {
  const { t, l } = tools;
  const ed = editorStage(tools);
  const { project, state, codeLine, menuEntry, moreMenu, EXPLORER } = ed;
  const MODIFIED = `${EXPLORER} [title=${quoted(t("editor:git_panel.view_diff", { path: project.main }))}]`;
  const UNSAVED = `[role="tab"] [title=${quoted(t("editor:tabs.unsaved"))}]`;
  const SNAPSHOTS = ".elpis-ed-instantanes";
  const NAMES = l({
    fr: { old: "Avant refonte des exports", fresh: "Avant mise à jour" },
    en: { old: "Before the export rework", fresh: "Before the update" },
  });
  const OLD_SNAPSHOT = () => ({ id: "s1", name: NAMES.old, ts: now() - 3 * DAY - 5400 });

  return {
    async open() {
      const stage = await ed.open();
      await stage.api.req("POST", "/api/git/connectors", {
        provider_type: "gitea",
        host: project.host,
        token: "forge-token",
        label: "alice",
        username: "alice",
      });
      return stage;
    },
    clips: [
      {
        name: "editor-open",
        max: 7,
        async prepare(stage) {
          const { page } = stage;
          await ed.fresh(stage);
          // The project folder stays unfolded from one visit to the next: unfold it, then close the editor.
          await page.locator(ed.SANDBOX).first().click();
          await ed.unfold(page, project.repo);
          await ed.folderRow(page, "src").waitFor();
          await page.locator(ed.SANDBOX_OPEN).first().click();
          await page.locator("[data-editor-root]").waitFor({ state: "hidden" });
          await ed.rest(page);
        },
        async play({ page }, { pause }) {
          await pause(300);
          await page.locator(ed.SANDBOX).first().click();
          await ed.folderRow(page, "src").waitFor();
          await pause(400);
          await ed.folderRow(page, "src").click();
          await pause(300);
          await ed.fileRow(page, project.main.split("/").pop()).click();
          await ed.codeShown(page, project.mainText);
          await page.locator(EXPLORER).first().waitFor({ state: "hidden" });
          await pause(250);
        },
      },
      {
        name: "editor-edit",
        frame: TOP,
        max: 7,
        prepare: (stage) => ed.openEditor(stage, { files: [ed.mainFile] }),
        async play({ page }, { pause }) {
          const save = menuEntry(page, t("common:actions.save"));
          await pause(300);
          await codeLine(page, project.constant).click(at(420));
          await page.keyboard.press("Enter");
          await page.keyboard.type(project.added, { delay: 20 });
          await page.locator(UNSAVED).waitFor();
          await pause(400);
          await moreMenu(page).click();
          await save.waitFor();
          await pause(300);
          await save.click();
          await page.locator(UNSAVED).waitFor({ state: "detached" });
          await pause(250);
        },
      },
      {
        name: "editor-quick-open",
        frame: TOP,
        prepare: (stage) => ed.openEditor(stage, { files: [ed.mainFile] }),
        async play({ page }, { pause }) {
          await pause(300);
          await page.keyboard.press("Control+p");
          const field = page.locator("#elpis-quickopen-input");
          await field.waitFor();
          await pause(400);
          await field.pressSequentially("test", { delay: 80 });
          const found = page
            .locator(`.cursor-pointer:has-text(${quoted(project.test.split("/").pop())}):visible`)
            .first();
          await found.waitFor();
          await pause(300);
          await found.click();
          await ed.codeShown(page, project.testText);
          await pause(250);
        },
      },
      {
        name: "editor-ai",
        max: 8,
        async prepare(stage) {
          await ed.openEditor(stage, { files: [ed.mainFile] });
          state.infill = project.explanation;
        },
        async play({ page }, { pause }) {
          const end = codeLine(page, project.explainedEnd);
          const proposal = page.locator(".elpis-editor-banner--ai");
          const explain = page.locator(
            `.elpis-ed-menu-code button:has-text(${quoted(t("editor:code_menu.ai.explain"))})`,
          );
          await pause(300);
          await codeLine(page, project.explained).click(at(2));
          await end.click({ ...at(560), modifiers: ["Shift"] });
          await pause(400);
          await end.click({ ...at(260), button: "right" });
          await explain.waitFor();
          await pause(300);
          await explain.click();
          await proposal.waitFor();
          await pause(400);
          await proposal.locator(".elpis-banner-btn--primary").click();
          await proposal.waitFor({ state: "detached" });
          await ed.codeShown(page, project.explanation.split("\n")[0]);
          await pause(400);
        },
      },
      {
        name: "editor-preview",
        frame: TOP,
        max: 9,
        async prepare(stage) {
          await ed.openEditor(stage, {
            settings: { enable_preview: true },
            files: [["web/index.html", project.pageTitle]],
          });
          await ed.foldExplorer(stage.page);
        },
        async play({ page }, { pause }) {
          const shown = page.frameLocator(`iframe[title=${quoted(t("editor:area.page_preview"))}]`);
          const beside = menuEntry(page, t("editor:actions_menu.preview_beside"));
          await pause(300);
          await moreMenu(page).click();
          await beside.waitFor();
          await pause(300);
          await beside.click();
          await shown.locator("h1").waitFor();
          await pause(400);
          await page
            .locator(
              `[data-editor-root] button[aria-pressed]:has-text(${quoted(t("editor:area.live"))}):visible`,
            )
            .click();
          await codeLine(page, `<h1>${project.pageTitle}</h1>`).click(at(300));
          for (let i = 0; i < 5; i++) await page.keyboard.press("ArrowLeft");
          await page.keyboard.type(" 2026", { delay: 60 });
          await shown.locator('h1:has-text("2026")').waitFor();
          await pause(250);
        },
      },
      {
        name: "editor-markdown-preview",
        frame: TOP,
        async prepare(stage) {
          await ed.openEditor(stage, { files: [["README.md", project.readmeText]] });
          await ed.foldExplorer(stage.page);
        },
        async play({ page }, { pause }) {
          const preview = menuEntry(page, t("editor:actions_menu.preview_markdown"));
          await pause(300);
          await moreMenu(page).click();
          await preview.waitFor();
          await pause(300);
          await preview.click();
          await page.locator("[data-editor-root] .markdown-body h1").waitFor();
          await pause(250);
        },
      },
      {
        name: "editor-git",
        frame: TOP,
        async prepare(stage) {
          await ed.openEditor(stage, { work: true });
          await ed.unfold(stage.page, ed.inside("src"));
          await ed.fileRow(stage.page, "export.py").waitFor();
          await ed.rest(stage.page);
        },
        async play({ page }, { pause }) {
          await pause(300);
          await page.locator(GIT_VIEW).click();
          await page.locator(MODIFIED).waitFor();
          await pause(400);
          await page.locator(MODIFIED).click();
          await page.waitForFunction(
            (s) =>
              (
                document.querySelector("#monaco-diff-editor.active .modified .view-lines")?.textContent || ""
              ).includes(s),
            project.discountName,
            { timeout: 15000 },
          );
          await pause(300);
        },
      },
      {
        name: "editor-git-commit",
        frame: TOP,
        max: 7,
        async prepare(stage) {
          const { page } = stage;
          await ed.openEditor(stage, { work: true, files: [ed.mainFile] });
          state.infill = project.commitMessage;
          await page.locator(GIT_VIEW).click();
          await page.locator(MODIFIED).waitFor();
          await ed.rest(page);
        },
        async play({ page }, { pause }) {
          const git = page.locator(EXPLORER);
          await pause(300);
          await git.locator(`button:text-is(${quoted(t("editor:git_panel.stage_all"))})`).click();
          await git.getByText(t("editor:git_panel.staged")).first().waitFor();
          await pause(300);
          await git.locator(`button[aria-label=${quoted(t("editor:git_panel.suggest_label"))}]`).click();
          await page.waitForFunction((s) => !!document.querySelector(`${s} textarea`)?.value, EXPLORER, {
            timeout: 15000,
          });
          await pause(400);
          await git
            .locator(`button:has-text(${quoted(t("editor:git_panel.commit_n", { count: 2 }))})`)
            .click();
          await git.getByText(t("editor:git_panel.no_changes")).waitFor();
          await pause(250);
        },
      },
      {
        name: "editor-add-repository",
        max: 7,
        async prepare(stage) {
          const { page } = stage;
          await ed.openEditor(stage, { cloned: false });
          await page.locator(GIT_VIEW).click();
          await page.locator("[data-ajouter-depot]").waitFor();
          await ed.rest(page);
        },
        async play({ page }, { pause }) {
          const win = page.locator("[data-modale-clonage]");
          await pause(300);
          await page.locator("[data-ajouter-depot]").click();
          await win.locator("[data-depot]").first().waitFor();
          await pause(400);
          await win.locator("[data-depot]").first().click();
          await win.locator('[data-depot-lu][data-etat="read"]').waitFor();
          await pause(400);
          await win.locator("[data-cloner]").click();
          await win.waitFor({ state: "hidden" });
          await page.locator(EXPLORER).getByText(t("editor:git_panel.no_changes")).waitFor();
          await pause(400);
        },
      },
      {
        name: "editor-snapshots",
        frame: TOP,
        max: 7,
        async prepare(stage) {
          await ed.openEditor(stage, { snapshots: [OLD_SNAPSHOT()] });
          await ed.unfold(stage.page, ed.inside("src"));
          await ed.fileRow(stage.page, project.main.split("/").pop()).waitFor();
          await ed.rest(stage.page);
        },
        async play({ page }, { pause }) {
          const panel = page.locator(SNAPSHOTS);
          const entry = menuEntry(page, t("editor:actions_menu.snapshots"));
          await pause(300);
          await moreMenu(page).click();
          await entry.waitFor();
          await pause(300);
          await entry.click();
          await panel.getByText(NAMES.old).waitFor();
          await pause(300);
          await panel.locator("input").click();
          await panel.locator("input").pressSequentially(NAMES.fresh, { delay: 20 });
          await pause(300);
          await panel.locator(`button:has-text(${quoted(t("editor:snapshots.create"))})`).click();
          await panel.getByText(NAMES.fresh).waitFor();
          await pause(250);
        },
      },
      {
        name: "editor-snapshot-restore",
        frame: TOP,
        max: 6,
        async prepare(stage) {
          const { page } = stage;
          await ed.openEditor(stage, {
            work: true,
            snapshots: [{ id: "s2", name: NAMES.fresh, ts: now() - 7200 }, OLD_SNAPSHOT()],
          });
          await ed.unfold(page, ed.inside("src"));
          await ed.fileRow(page, "export.py").waitFor();
          await moreMenu(page).click();
          await menuEntry(page, t("editor:actions_menu.snapshots")).click();
          await page.locator(SNAPSHOTS).getByText(NAMES.fresh).waitFor();
          await ed.rest(page);
        },
        async play({ page }, { pause }) {
          const label = t("editor:banners.restore");
          await pause(300);
          await page
            .locator(SNAPSHOTS)
            .locator(`button[title=${quoted(label)}]`)
            .first()
            .click();
          const confirm = page.getByRole("button", { name: label, exact: true }).last();
          await confirm.waitFor();
          await pause(400);
          await confirm.click();
          await ed.fileRow(page, "export.py").waitFor({ state: "detached" });
          await page.locator(`${EXPLORER} .elpis-git-m`).first().waitFor({ state: "detached" });
          await page.locator(".elpis-ed-vues .ed2-compte").waitFor({ state: "detached" });
          await pause(250);
        },
      },
    ],
  };
};

// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/35-terminal.mjs — clips of the "Terminal" section: open the panel under the editor, run a command and open a second terminal */
import { editorStage } from "../lib/fake-sandbox.mjs";
import { quoted } from "../lib/recording.mjs";

const PANEL = ".elpis-ed-terminal";
/** Terminal panel stretched to its full height (600 px): the frame shows it alone, to the pixel. */
const FRAME = [320, 174, 960, 600];

// Waits for the terminal on screen to hold `text`.
async function printed(page, text) {
  await page.waitForFunction(
    (s) =>
      [...document.querySelectorAll(".elpis-ed-terminal [data-term-sid]")].some(
        (e) =>
          e.offsetParent !== null &&
          (e.querySelector(".xterm-rows")?.textContent || "").replace(/\u00a0/g, " ").includes(s),
      ),
    text,
    { timeout: 15000 },
  );
}

// Stretches the terminal panel to its full height by its handle.
async function stretch(page) {
  const handle = await page.locator(`${PANEL} > .cursor-ns-resize`).boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2, handle.y - 420, { steps: 8 });
  await page.mouse.up();
  await page.waitForFunction(
    ([s, [x, y, width, height]]) => {
      const r = document.querySelector(s)?.getBoundingClientRect();
      return (
        !!r &&
        Math.round(r.x) === x &&
        Math.round(r.y) === y &&
        Math.round(r.width) === width &&
        Math.round(r.height) === height
      );
    },
    [PANEL, FRAME],
    { timeout: 15000 },
  );
}

export default (tools) => {
  const { t } = tools;
  const ed = editorStage(tools);
  const BUTTON = `[data-editor-root] .elpis-ed-barre button[aria-label=${quoted(t("editor:shortcuts.view.terminal"))}]`;
  // The label carries the number of open terminals: only its first words are matched.
  const NEW = `${PANEL} button[title^=${quoted(t("terminal:panel.new_session", { count: 0, max: 0 }).split(" (")[0])}]`;

  return {
    open: ed.open,
    clips: [
      {
        name: "terminal-open",
        prepare: (stage) => ed.openEditor(stage, { files: [ed.mainFile] }),
        async play({ page }, { pause }) {
          await pause(400);
          await page.locator(BUTTON).click();
          await printed(page, "elpis@sandbox");
          await pause(300);
        },
      },
      {
        name: "terminal-command",
        frame: FRAME,
        max: 7,
        async prepare(stage) {
          const { page } = stage;
          await ed.openEditor(stage, { files: [ed.mainFile] });
          await ed.foldExplorer(page);
          await page.locator(BUTTON).click();
          await printed(page, "elpis@sandbox");
          await stretch(page);
          await ed.rest(page);
        },
        async play({ page }, { pause }) {
          await pause(300);
          await page
            .locator(`${PANEL} .xterm:visible`)
            .first()
            .click({ position: { x: 300, y: 120 } });
          await page.keyboard.type("pytest", { delay: 90 });
          await pause(300);
          await page.keyboard.press("Enter");
          await printed(page, "3 passed");
          await pause(400);
          await page.locator(NEW).click();
          await page.locator(`${PANEL} .term-tab.is-active:has-text("Terminal 2")`).waitFor();
          await printed(page, "elpis@sandbox");
          await pause(250);
        },
      },
    ],
  };
};

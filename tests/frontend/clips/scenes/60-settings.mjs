// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/60-settings.mjs — clips of the "Settings" and "Appearance" sections: a setting found by the search, profile photo, dark mode, skin */
import { atRest, backToStart } from "../lib/recording.mjs";
import { settingsWindow } from "../lib/settings.mjs";

/** Close frame on the Settings window: title, whole rail and top of the content, without the blurred background. */
const WINDOW = [192, 76, 896, 560];
/** Original appearance of the account, put back before each clip. */
const DEFAULTS = {
  skin: "elpis",
  skin_palette: "",
  dark_mode: false,
  dark_mode_auto: false,
  ui_motion: "system",
};

// Profile photo drawn by the browser: a landscape at sunset, no face.
const LANDSCAPE = () => {
  const c = Object.assign(document.createElement("canvas"), { width: 1200, height: 900 });
  const x = c.getContext("2d");
  const sky = x.createLinearGradient(0, 0, 0, 900);
  sky.addColorStop(0, "#27496d");
  sky.addColorStop(0.55, "#f2a65a");
  sky.addColorStop(1, "#f7d08a");
  x.fillStyle = sky;
  x.fillRect(0, 0, 1200, 900);
  x.fillStyle = "#fff3d6";
  x.beginPath();
  x.arc(600, 470, 110, 0, 2 * Math.PI);
  x.fill();
  const hills = (points, colour) => {
    x.fillStyle = colour;
    x.beginPath();
    x.moveTo(0, 900);
    for (const [px, py] of points) x.lineTo(px, py);
    x.lineTo(1200, 900);
    x.fill();
  };
  hills(
    [
      [0, 600],
      [180, 470],
      [380, 610],
      [560, 500],
      [760, 640],
      [960, 480],
      [1200, 620],
    ],
    "#8d5a6b",
  );
  hills(
    [
      [0, 700],
      [240, 560],
      [470, 720],
      [700, 590],
      [930, 730],
      [1200, 600],
    ],
    "#5b3f5e",
  );
  hills(
    [
      [0, 800],
      [300, 690],
      [620, 810],
      [900, 700],
      [1200, 790],
    ],
    "#2f2a44",
  );
  return c.toDataURL("image/jpeg", 0.9).split(",")[1];
};

// Waits for the window to have saved the changed setting ("unsaved changes" mark gone).
async function saved(page) {
  await page.waitForFunction(
    () => !document.querySelector("[data-etat-parametres]")?.textContent.trim(),
    null,
    { polling: 50 },
  );
  await atRest(page);
}

// Original appearance and default avatar, then the start page again.
async function start(stage) {
  await stage.api.req("PUT", "/api/settings", DEFAULTS);
  await stage.api.req("DELETE", "/api/settings/avatar").catch(() => {});
  await backToStart(stage);
  await stage.page.waitForFunction(
    () =>
      document.body.classList.contains("elpis-skin-elpis") &&
      !document.body.classList.contains("elpis-app-dark"),
  );
}

export default (tools) => {
  const { t, l } = tools;
  const settings = settingsWindow(tools);
  const APPEARANCE = t("settings:rail.appearance.label");

  return {
    clips: [
      {
        name: "settings-search",
        prepare: start,
        async play({ page }, { pause }) {
          await pause(400);
          await page.locator(settings.gear).first().click();
          const win = page.locator(settings.dialog);
          await win.waitFor();
          await atRest(page);
          await pause(400);
          const search = win.locator("[data-rail-recherche]");
          await search.click();
          await search.pressSequentially(l({ fr: "sombre", en: "dark" }), { delay: 45 });
          await page.waitForFunction(
            () => document.querySelectorAll("[data-rail-parametres] nav button").length === 1,
          );
          await pause(400);
          await win.locator("[data-rail-parametres] nav button").first().click();
          await win.locator("#set-theme-mode-lbl").waitFor();
        },
      },
      {
        name: "settings-profile",
        async prepare(stage) {
          await start(stage);
          stage.photo = Buffer.from(await stage.page.evaluate(LANDSCAPE), "base64");
          await settings.open(stage.page, t("settings:rail.profile.label"));
        },
        async play({ page, photo }, { pause }) {
          const win = page.locator(settings.dialog);
          await pause(400);
          const chooser = page.waitForEvent("filechooser");
          await win
            .locator("label", { hasText: t("settings:profile.avatar.photo") })
            .first()
            .click();
          await (await chooser).setFiles({ name: "photo.jpg", mimeType: "image/jpeg", buffer: photo });
          const crop = page.getByRole("dialog", { name: t("settings:profile.avatar.crop_heading") });
          await crop.waitFor();
          await page.waitForFunction(() => !document.querySelector("[data-recadrage-scene] .animate-spin"));
          await atRest(page);
          await pause(800);
          const sent = page.waitForResponse(
            (r) => r.url().endsWith("/api/settings/avatar") && r.request().method() === "POST",
          );
          await crop.getByRole("button", { name: t("common:crop.confirm"), exact: true }).click();
          await sent;
          await crop.waitFor({ state: "hidden" });
          await win.locator('img[src^="/avatars/"]').waitFor();
          await atRest(page);
        },
      },
      {
        name: "appearance-dark",
        frame: WINDOW,
        async prepare(stage) {
          await start(stage);
          await settings.open(stage.page, APPEARANCE, "theme");
        },
        async play({ page }, { pause }) {
          await pause(700);
          await page
            .locator(settings.dialog)
            .getByRole("radio", { name: t("settings:appearance.mode.dark"), exact: true })
            .click();
          await page.waitForFunction(() => document.body.classList.contains("elpis-app-dark"));
          await saved(page);
        },
      },
      {
        name: "appearance-skin",
        max: 6,
        async prepare(stage) {
          await start(stage);
          await settings.open(stage.page, APPEARANCE, "theme");
        },
        async play({ page }, { pause }) {
          const list = page.locator("#set-skin");
          await pause(300);
          await list.hover();
          for (const skin of ["alize", "veilleuse"]) {
            await pause(400);
            await list.selectOption(skin);
            await page.waitForFunction((s) => document.body.classList.contains("elpis-skin-" + s), skin);
            await saved(page);
          }
        },
      },
    ],
  };
};

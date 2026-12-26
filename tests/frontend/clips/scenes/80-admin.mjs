// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/80-admin.mjs — clips of the administration guide: find a setting, create an account and a group, change settings and save them, limit a network profile, filter the security log */
import { Client, attendreMontage } from "../../lib/core-reel.mjs";
import { VIEW, atRest, backToStart, quoted } from "../lib/recording.mjs";

/** Content of the console, right of its sidebar. */
const CONTENT = [256, 0, 1024, 640];
const NEW_USER = "bruno";
const WINDOW = [0, 0, VIEW.width, VIEW.height];

export default (tools) => {
  const { t, l, openStage } = tools;
  const GROUP = l({ fr: "Équipe produit", en: "Product team" });
  const PROFILE = l({ fr: "Paquets seulement", en: "Packages only" });
  const PASSWORD = l({ fr: "Bienvenue-2026", en: "Welcome-2026" });

  // Stage whose recorded page is the console (its own process and port), signed in as an administrator on the Accounts page; `core.urlMain` names the console there, for the return to the start page.
  async function openConsole() {
    const stage = await openStage({ account: "admin" });
    const { core } = stage;
    const page = await (await stage.signedIn(core.urlAdmin, "admin")).newPage();
    const api = new Client(core.urlAdmin);
    await api.req("POST", "/api/login-lite", core.comptes.admin);
    return { ...stage, page, api, path: "/#users", core: { ...core, urlMain: core.urlAdmin } };
  }

  // Removes the account of the clip and the password rule, then reads the Accounts page again.
  async function putBack(stage) {
    const { api, page } = stage;
    const { users } = await api.req("GET", "/api/admin/users-with-groups");
    for (const u of users.filter((x) => x.username === NEW_USER))
      await api.req("DELETE", `/api/admin/users/${u.id}`);
    const { groups } = await api.req("GET", "/api/admin/groups");
    for (const g of groups.filter((x) => x.name === GROUP))
      await api.req("DELETE", `/api/admin/groups/${g.id}`);
    await api
      .req("PATCH", "/api/admin/config", {
        changes: [{ path: "security.password_policy", delete: true }],
        force: true,
      })
      .catch(() => {});
    await backToStart(stage);
    await page.reload();
    await attendreMontage(page);
    await page.locator('tr:has-text("alice")').waitFor();
  }

  // Clean start on a page of the sidebar, once `ready` shows.
  async function startOn(stage, label, ready) {
    const { page } = stage;
    await putBack(stage);
    await page.locator("aside .adm-nav__sub:visible", { hasText: label }).first().click();
    await page.locator(ready).first().waitFor();
    await page.mouse.move(VIEW.width - 4, VIEW.height / 2);
    await atRest(page);
  }

  return {
    open: openConsole,
    clips: [
      {
        name: "admin-search",
        frame: WINDOW,
        max: 6,
        prepare: putBack,
        async play({ page }, { pause }) {
          await pause(300);
          await page.keyboard.press("Control+k");
          const field = page.locator(".adm-palette__search input");
          await field.waitFor();
          await pause(300);
          await field.pressSequentially(l({ fr: "longueur", en: "minimum" }), { delay: 70 });
          await page
            .locator(".adm-palette__item.is-active", { hasText: t("admin:security.passwords.min") })
            .waitFor();
          await pause(700);
          await page.keyboard.press("Enter");
          await page.locator("#sec-pwd-len").waitFor();
          await pause(600);
        },
      },
      {
        name: "admin-accounts",
        frame: CONTENT,
        max: 6,
        prepare: putBack,
        async play({ page }, { pause }) {
          await pause(300);
          await page
            .locator(`.adm-page-head button:has-text(${quoted(t("admin:shell.header.create_account"))})`)
            .click();
          const win = page.locator(
            `[role="dialog"][aria-label=${quoted(t("admin:accounts.modals.new_user.title"))}]`,
          );
          for (const [label, typed] of [
            [t("admin:accounts.modals.new_user.username"), NEW_USER],
            [t("admin:accounts.modals.temp_password"), PASSWORD],
          ]) {
            const input = win.locator(`input[placeholder=${quoted(label)}]`);
            await input.click();
            await input.pressSequentially(typed, { delay: 20 });
          }
          await pause(300);
          const created = page.waitForResponse((r) => r.url().endsWith("/api/admin/users/new"));
          await win.locator(`button:has-text(${quoted(t("common:actions.create"))})`).click();
          await created;
          await win.waitFor({ state: "hidden" });
          await page.locator(`tr:has-text("${NEW_USER}")`).waitFor();
        },
      },
      {
        name: "admin-save",
        max: 6,
        async prepare(stage) {
          await startOn(stage, t("admin:nav.pages.sessions.label"), "#sec-pwd-len");
        },
        async play({ page }, { pause }) {
          await pause(300);
          const length = page.locator("#sec-pwd-len");
          await length.click();
          await length.press("Control+a");
          await length.pressSequentially("12", { delay: 60 });
          await page.locator(".adm-savebar").waitFor();
          await pause(300);
          await page
            .locator("label", { hasText: t("admin:security.passwords.digit") })
            .locator('input[type="checkbox"]')
            .click();
          await page
            .locator(".adm-savebar__count", { hasText: t("admin:shell.savebar.changes", { count: 2 }) })
            .waitFor();
          await pause(400);
          const sent = page.waitForResponse(
            (r) => r.url().endsWith("/api/admin/config") && r.request().method() === "PATCH",
          );
          await page
            .locator(".adm-savebar button", { hasText: t("common:actions.save") })
            .first()
            .click();
          await sent;
          await page.locator(".adm-savebar").waitFor({ state: "hidden" });
          await page.locator("#app").getByText(t("admin:general.changes.saved")).waitFor();
        },
      },
      {
        name: "admin-groups",
        frame: CONTENT,
        max: 8,
        prepare: (stage) => startOn(stage, t("admin:nav.pages.groups.label"), "#groups"),
        async play({ page }, { pause }) {
          await pause(300);
          await page
            .locator("#groups button", { hasText: t("admin:accounts.new_group") })
            .first()
            .click();
          const name = page.locator(
            `input[placeholder=${quoted(t("admin:groups.editor.name_placeholder"))}]`,
          );
          await name.click();
          await name.pressSequentially(GROUP, { delay: 40 });
          const servers = page.locator(
            `[role="group"][aria-label=${quoted(t("admin:groups.editor.servers"))}]`,
          );
          await servers
            .locator("button", { hasText: t("admin:groups.editor.servers_rule.list") })
            .first()
            .click();
          await pause(300);
          await page.locator('[data-llm-access] input[type="checkbox"]').first().click();
          await page.locator("label", { hasText: "alice" }).locator('input[type="checkbox"]').first().click();
          await pause(400);
          await page
            .locator("#groups button", { hasText: t("common:actions.create") })
            .last()
            .click();
          await page.locator(`#groups tr:has-text(${quoted(GROUP)})`).waitFor();
          await pause(400);
        },
      },
      {
        name: "admin-network",
        frame: CONTENT,
        max: 9,
        prepare: (stage) =>
          startOn(stage, t("admin:nav.pages.sandbox_network.label"), "#sandbox-network .np-card"),
        async play({ page }, { pause }) {
          await pause(300);
          await page
            .locator("#sandbox-network button", { hasText: t("admin:sandbox.profiles.new") })
            .first()
            .click();
          const card = page.locator("#sandbox-network .np-card--open").last();
          const name = card.locator(`input[aria-label=${quoted(t("admin:sandbox.profiles.name_aria"))}]`);
          await name.click();
          await name.press("Control+a");
          await name.pressSequentially(PROFILE, { delay: 35 });
          await card.locator("button", { hasText: t("admin:sandbox.profiles.allowlist") }).click();
          const domains = card.locator('input[id^="np-domains"]').first();
          await domains.evaluate((el) => el.scrollIntoView({ block: "center", behavior: "smooth" }));
          await atRest(page);
          await domains.click();
          for (const domain of ["pypi.org", "registry.npmjs.org"]) {
            await domains.pressSequentially(domain, { delay: 25 });
            await domains.press("Enter");
          }
          await pause(500);
          const sent = page.waitForResponse(
            (r) => r.request().method() !== "GET" && r.url().includes("/api/admin/executors"),
          );
          await page
            .locator(".adm-savebar button", { hasText: t("common:actions.save") })
            .first()
            .click();
          await sent;
          await page.locator(".adm-savebar").waitFor({ state: "hidden" });
          await pause(300);
        },
      },
      {
        name: "admin-log",
        frame: CONTENT,
        max: 7,
        async prepare(stage) {
          await startOn(stage, t("admin:nav.pages.logs.label"), ".adm-page-head");
          await stage.page
            .locator('[role="tab"], button', { hasText: t("admin:nav.pages.logs.tabs.security") })
            .first()
            .click();
          await stage.page.locator(".sup-secu-filtres").waitFor();
          await stage.page.locator(".sup-liste tbody tr").first().waitFor();
          await atRest(stage.page);
        },
        async play({ page }, { pause }) {
          await pause(400);
          await page
            .locator(".sup-secu-filtres select")
            .first()
            .selectOption({ label: t("admin:security_log.category.users") });
          await atRest(page);
          await pause(600);
          await page.locator(".sup-liste tbody tr").first().click();
          await page
            .locator(`button:has-text(${quoted(t("admin:security_log.drawer.this_account"))})`)
            .first()
            .waitFor();
          await pause(1200);
        },
      },
    ],
  };
};

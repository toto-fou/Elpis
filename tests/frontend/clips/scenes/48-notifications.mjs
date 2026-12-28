// SPDX-License-Identifier: MIT
/** tests/frontend/clips/scenes/48-notifications.mjs — clip of the "Notifications" section: a routine ends, the bell and its panel, the routine opened from its notification */
import { parkPointer, quoted } from "../lib/recording.mjs";
import { withDatabase } from "../../lib/core-reel.mjs";
import { ownerOf, routineStage } from "../lib/routines.mjs";

export default (tools) => {
  const { t, l } = tools;
  const { ROUTINES, RUNS, open, startOver } = routineStage(tools);

  // Notifications of the past days, already read: the tickets yesterday, a failed watch the day before.
  function storeNotifications(core, routines) {
    const ago = (days, hour, minute) => {
      const d = new Date();
      d.setDate(d.getDate() - days);
      d.setHours(hour, minute, 9, 0);
      return d.getTime() / 1000;
    };
    const past = [
      ["routine_failed", "watch", RUNS.find((r) => r.status === "error").error, ago(2, 7, 0), ago(2, 9, 12)],
      [
        "routine_done",
        "tickets",
        l({
          fr: "Douze tickets ouverts cette semaine, dont deux urgents à traiter avant vendredi.",
          en: "Twelve tickets open this week, two of them urgent and due before Friday.",
        }),
        ago(1, 8, 30),
        ago(1, 9, 4),
      ],
    ];
    withDatabase(core, (db) => {
      const owner = ownerOf(db, routines.watch);
      const add = db.prepare(
        "INSERT INTO notifications(owner_user_id, kind, title, body, ref_type, ref_id, read_at, created_at) VALUES(?,?,?,?,?,?,?,?)",
      );
      for (const [kind, key, body, created, read] of past)
        add.run(owner, kind, ROUTINES[key].name, body, "routine", routines[key], read, created);
    });
  }

  return {
    open,
    clips: [
      {
        name: "notifications",
        max: 7,
        async prepare(stage) {
          const { core, page } = stage;
          const { routines } = await startOver(stage, ["archive", "tickets", "watch"]);
          storeNotifications(core, routines);
          core.llm.scripter(RUNS[1].summary);
          stage.watch = routines.watch;
          await page.reload();
          await page
            .locator(`button[title=${quoted(t("chat:page.notifications.title"))}]:visible`)
            .first()
            .waitFor();
          await parkPointer(page);
          await page.waitForTimeout(500);
        },
        async play({ api, page, watch }, { pause }) {
          await pause(400);
          await api.req("POST", `/api/routines/${watch}/run-now`);
          const bell = page
            .locator(`button[title*=${quoted(t("chat:page.notifications.unread", { count: 1 }))}]:visible`)
            .first();
          await bell.waitFor({ timeout: 20000 });
          await page
            .locator(`button:has-text(${quoted(t("shell:notifications.view"))}):visible`)
            .first()
            .waitFor();
          await pause(400);
          await bell.hover();
          await pause(300);
          await bell.click();
          const received = page.locator(".elpis-rail-notif").first();
          await received.waitFor();
          await pause(400);
          await received.hover();
          await pause(350);
          await received.click();
          await page.locator("[data-routine-editor] [data-run-row]").first().waitFor();
          await pause(300);
        },
      },
    ],
  };
};

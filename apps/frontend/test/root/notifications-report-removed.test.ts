// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/notifications-report-removed.test.ts — une notification « daily_report » gardée d'une version antérieure : icône et couleur par défaut, un clic la marque lue, sans lien, sans toast ni erreur. */
import { ref } from "vue";
import { describe, expect, it } from "vitest";

import { createNotifications, notifColor, notifIcon } from "../../src/app/root/notifications";
import type { Notification } from "../../src/app/root/notifications";
import { faireClient, json } from "../aides";

const ANCIENNE: Notification = {
  id: 5,
  kind: "daily_report",
  title: "Rapport d'usage IA — 2026-12-01",
  body: "Utilisateurs actifs : 3",
  ref_type: "daily_report",
  ref_id: 20261201,
  read_at: null,
  created_at: 1,
};

describe("notification d'un rapport quotidien retiré", () => {
  it("icône et couleur d'une notification ordinaire", () => {
    expect(notifIcon(ANCIENNE.kind)).toBe(notifIcon("routine_ok"));
    expect(notifColor(ANCIENNE.kind)).toBe(notifColor("routine_ok"));
  });

  it("un clic la marque lue, sans navigation ni toast", async () => {
    const requetes: string[] = [];
    const toasts: string[] = [];
    const ouvertes: unknown[] = [];
    const { http } = faireClient({
      "/api/notifications/5/read": (url, init) => {
        requetes.push(`${init?.method ?? "GET"} ${url}`);
        return json({ ok: true, unread: 0 });
      },
    });
    const n = createNotifications({
      http,
      user: ref({ id: 1 }),
      showToast: (m: string) => void toasts.push(m),
      announce: () => undefined,
      openChatById: (id: unknown) => void ouvertes.push(id),
      routines: () => null,
    } as unknown as Parameters<typeof createNotifications>[0]);
    const item = { ...ANCIENNE };
    n.notifications.value = [item];
    await n.openNotifItem(item);
    expect(requetes).toEqual(["PATCH /api/notifications/5/read"]);
    expect(item.read_at).not.toBeNull();
    expect([toasts, ouvertes]).toEqual([[], []]);
  });
});

// SPDX-License-Identifier: MIT
/** apps/frontend/test/root/notifications-texts.test.ts — text of a notification written by the interface from the server's kind and subject; a row stored by an earlier version keeps its own text. */
import { describe, expect, it } from "vitest";

import { notifBody, notifIcon, notifTitle } from "../../src/app/root/notifications";

describe("text of a notification", () => {
  it("end of a routine: its name in the sentence of its kind, a reason code translated", () => {
    expect(notifTitle({ kind: "routine_done", title: "Veille" })).toBe("Routine « Veille » terminée");
    expect(notifTitle({ kind: "routine_failed", title: "Veille" })).toBe("Routine « Veille » en échec");
    expect(notifBody({ kind: "routine_done", body: "3 pages lues" })).toBe("3 pages lues");
    expect(notifBody({ kind: "routine_failed", body: "interrupted" })).toBe(
      "Génération interrompue, réponse partielle conservée",
    );
    expect(notifBody({ kind: "routine_failed", body: "RangeError: llama down" })).toBe(
      "RangeError: llama down",
    );
    expect(notifIcon("routine_failed")).not.toBe(notifIcon("routine_done"));
  });

  it("account to sign in again: nothing from the server but the kind", () => {
    expect(notifTitle({ kind: "account_recheck", title: "" })).toBe("Reconnexion nécessaire");
    expect(notifBody({ kind: "account_recheck" })).toContain("reconnectez-vous");
  });

  it("row of an earlier version: stored text", () => {
    expect(notifTitle({ kind: "routine_ok", title: "Routine « A » terminée" })).toBe(
      "Routine « A » terminée",
    );
    expect(notifBody({ kind: "routine_error", body: "boom" })).toBe("boom");
  });
});

// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/memory-undo.test.ts — detail and undo of a memory write: a refusal gives its detail, a server failure refers to the administrator (unconfirmed for the undo), a lost network says so. */
import { reactive } from "vue";
import { describe, expect, it, vi } from "vitest";

import { creerCartesMemoire } from "../../../src/features/chat/message/effets";
import { faireClient, json } from "../../aides";

const OP = { op: "ab12cd34", added: ["n"], removed: [], can_undo: true };

/** Undoes the write `ab12cd34` against `answer`, then gives the text shown under the card. */
async function undoError(answer: Response | Error): Promise<string | undefined> {
  const { http } = faireClient({
    "POST /api/memory/ops/ab12cd34/undo": answer,
    "GET /api/memory/ops/ab12cd34": json(OP),
  });
  const cards = creerCartesMemoire({ reactive }, null, { http });
  const line = { kind: "memory", key: "mem:ab12cd34", op: "ab12cd34" } as never;
  await cards.undoMemoryEffect(line);
  return cards.effectDetail(line)?.error;
}

describe("memory undo", () => {
  it("server failure: unconfirmed, the server's text is not shown", async () => {
    expect(await undoError(json({ detail: "Traceback (most recent call last)" }, 500))).toBe(
      "Annulation non confirmée : vérifiez la mémoire ou demandez à votre administrateur.",
    );
  });

  it("refusal: the server's detail; lost network: its own text", async () => {
    expect(await undoError(json({ detail: "la mémoire a changé depuis cette écriture" }, 409))).toBe(
      "La mémoire a changé depuis cette écriture",
    );
    expect(await undoError(new TypeError("Failed to fetch"))).toBe("Annulation impossible (réseau)");
  });
});

/** Opens the card of the write `ab12cd34` against `answer`, then gives the text of its detail zone. */
async function detailError(answer: Response | Error): Promise<string | undefined> {
  const { http } = faireClient({ "GET /api/memory/ops/ab12cd34": answer });
  const cards = creerCartesMemoire({ reactive }, null, { http });
  const line = { kind: "memory", key: "mem:ab12cd34", op: "ab12cd34" } as never;
  cards.toggleEffect(line);
  await vi.waitFor(() => expect(cards.effectDetail(line)?.state).toBe("error"));
  return cards.effectDetail(line)?.error;
}

describe("memory write detail", () => {
  it("server failure: the administrator, the server's text is not shown", async () => {
    expect(await detailError(json({ detail: "Traceback (most recent call last)" }, 500))).toBe(
      "Détail indisponible : demandez à votre administrateur.",
    );
  });

  it("refusal: the server's detail; lost network: its own text; session end: nothing", async () => {
    expect(await detailError(json({ detail: "Écriture inconnue" }, 404))).toBe("Écriture inconnue");
    expect(await detailError(new TypeError("Failed to fetch"))).toBe("Détail indisponible (réseau)");
    expect(await detailError(json({ detail: "x" }, 401))).toBe("");
  });
});

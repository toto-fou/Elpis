// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/message/memory-undo.test.ts — undo of a memory write: a refusal gives its detail, a server failure is unconfirmed, a lost network says so. */
import { reactive } from "vue";
import { describe, expect, it } from "vitest";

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

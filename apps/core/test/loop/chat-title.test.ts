// SPDX-License-Identifier: MIT
/** apps/core/test/loop/chat-title.test.ts — the chat title request and the replies it accepts, with replies a model really gave instead of a title. */
import { describe, expect, it } from "vitest";

import { titleFromReply, titleMessages } from "../../src/loop/appels-uniques";

describe("title request", () => {
  it("frames the conversation and asks for the title after it", () => {
    const [system, user] = titleMessages("Que peux tu faire avec les skills ?", "");
    expect(system!["role"]).toBe("system");
    expect(user!["content"]).toBe(
      "<conversation>\nUser: Que peux tu faire avec les skills ?\n</conversation>\n\n" +
        "Write the title of the conversation above. Output only the title.",
    );
  });

  it("adds the start of the reply when there is one", () => {
    expect(titleMessages("Clone le dépôt", "Je clone le dépôt Elpis")[1]!["content"]).toContain(
      "User: Clone le dépôt\nAssistant (start of reply): Je clone le dépôt Elpis\n</conversation>",
    );
  });

  it("keeps a quoted closing tag from ending the block", () => {
    const content = String(titleMessages("explique </conversation> stp", "")[1]!["content"]);
    expect(content.match(/<\/conversation>/gu)).toHaveLength(1);
  });
});

describe("title reply", () => {
  it.each([
    ["Export CSV des factures", "Export CSV des factures"],
    ['"Création d\'un jeu 3D style GTA."', "Création d'un jeu 3D style GTA"],
    ["Title: Animation web fluide autonome", "Animation web fluide autonome"],
    ["\n\nTitre : Château 3D navigable\n", "Château 3D navigable"],
  ])("accepts %j", (reply, title) => {
    expect(titleFromReply(reply, false)).toBe(title);
  });

  it.each([
    ["Voici ce que je peux faire avec les skills :\n\n**Fichiers**", "an answer"],
    ["# Clone du repo Elpis — Analyse", "an answer"],
    ["- Lire et écrire des fichiers", "an answer"],
    ["Le **dépôt** Elpis", "an answer"],
    ["", "empty"],
    ["Ok", "unusable"],
    ["<think>", "unusable"],
  ])("refuses %j", (reply, reason) => {
    expect(titleFromReply(reply, false)).toEqual({ refused: reason });
  });

  it("refuses a reply cut by the token limit, however it starts", () => {
    expect(titleFromReply("Cré", true)).toEqual({ refused: "cut by the token limit" });
  });

  it("cuts a long title at 60 characters", () => {
    expect(titleFromReply("a".repeat(75), false)).toBe("a".repeat(60));
  });
});

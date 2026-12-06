// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/coller-image.test.ts — Ctrl+V dans la saisie du chat : une capture d'écran devient une pièce jointe, un collage qui porte du texte reste natif. */
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import SaisieComposeur from "../../../src/components/chat/page/SaisieComposeur.vue";
import { fichiersColles } from "../../../src/features/chat/composer/depot";
import { CLE_COMPOSEUR, CLE_PAGE } from "../../../src/features/chat/page/domaines";
import { appelsDe, demonter, etat, monter } from "./montage";

afterEach(demonter);

const cle = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;
const capture = { name: "image.png", type: "image/png", size: 10 } as unknown as File;
const presse = (types: string[], files: File[] = []) => ({ types, files }) as unknown as DataTransfer;

function coller(ta: HTMLTextAreaElement, donnees: DataTransfer): Event {
  const ev = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: donnees });
  ta.dispatchEvent(ev);
  return ev;
}

describe("coller une image dans le chat", () => {
  it("fichiersColles : fichiers d'une capture seulement, rien quand le collage porte du texte", () => {
    expect(fichiersColles(presse(["Files"], [capture]))).toEqual([capture]);
    expect(fichiersColles(presse(["text/plain", "text/html", "Files"], [capture]))).toEqual([]);
    expect(fichiersColles(presse(["text/plain"]))).toEqual([]);
    expect(fichiersColles(null)).toEqual([]);
  });

  it("la saisie joint la capture collée et laisse le texte se coller", () => {
    const p = etat({
      inputMessage: "",
      messages: [],
      isStreaming: false,
      imageMode: false,
      composerPlaceholder: "Message",
      showMentionDropdown: false,
      isMentionLoading: false,
      mentionFiles: [],
      mentionIndex: 0,
    });
    const comp = etat({ askUserPanel: null, showSlash: false, slashIdx: 0 });
    const hote = monter(SaisieComposeur, [
      [cle(CLE_PAGE), p],
      [cle(CLE_COMPOSEUR), comp],
    ]);
    const ta = hote.querySelector("textarea") as HTMLTextAreaElement;

    const image = coller(ta, presse(["Files"], [capture]));
    expect(image.defaultPrevented).toBe(true);
    expect(appelsDe("handleFileUpload")).toEqual([[{ target: { files: [capture] } }]]);

    const texte = coller(ta, presse(["text/plain", "Files"], [capture]));
    expect(texte.defaultPrevented).toBe(false);
    expect(appelsDe("handleFileUpload")).toHaveLength(1);
  });
});

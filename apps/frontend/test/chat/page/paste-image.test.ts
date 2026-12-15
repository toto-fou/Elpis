// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/paste-image.test.ts — Ctrl+V dans la saisie du chat : une capture d'écran devient une pièce jointe, un collage qui porte du texte reste natif. */
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ComposerInput from "../../../src/components/chat/page/ComposerInput.vue";
import { pastedFiles } from "../../../src/features/chat/composer/drop";
import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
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
  it("pastedFiles : fichiers d'une capture seulement, rien quand le collage porte du texte", () => {
    expect(pastedFiles(presse(["Files"], [capture]))).toEqual([capture]);
    expect(pastedFiles(presse(["text/plain", "text/html", "Files"], [capture]))).toEqual([]);
    expect(pastedFiles(presse(["text/plain"]))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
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
    const hote = monter(ComposerInput, [
      [cle(PAGE_DOMAIN_KEY), p],
      [cle(COMPOSER_DOMAIN_KEY), comp],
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

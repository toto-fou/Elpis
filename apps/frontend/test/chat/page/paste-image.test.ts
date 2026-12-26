// SPDX-License-Identifier: MIT
/** apps/frontend/test/chat/page/paste-image.test.ts — Ctrl+V in the chat text area: a screenshot becomes an attachment, a paste that carries text stays native. */
import type { InjectionKey } from "vue";
import { afterEach, describe, expect, it } from "vitest";

import ComposerInput from "../../../src/components/chat/page/ComposerInput.vue";
import { pastedFiles } from "../../../src/features/chat/composer/drop";
import { COMPOSER_DOMAIN_KEY, PAGE_DOMAIN_KEY } from "../../../src/features/chat/page/domains";
import { appelsDe, demonter, etat, monter } from "./montage";

afterEach(demonter);

const key = (k: InjectionKey<unknown>): InjectionKey<object> => k as InjectionKey<object>;
const screenshot = { name: "image.png", type: "image/png", size: 10 } as unknown as File;
const clipboard = (types: string[], files: File[] = []) => ({ types, files }) as unknown as DataTransfer;

function paste(ta: HTMLTextAreaElement, data: DataTransfer): Event {
  const ev = new Event("paste", { bubbles: true, cancelable: true });
  Object.defineProperty(ev, "clipboardData", { value: data });
  ta.dispatchEvent(ev);
  return ev;
}

describe("image pasted in the chat", () => {
  it("pastedFiles keeps the files of a screenshot, none when the paste carries text", () => {
    expect(pastedFiles(clipboard(["Files"], [screenshot]))).toEqual([screenshot]);
    expect(pastedFiles(clipboard(["text/plain", "text/html", "Files"], [screenshot]))).toEqual([]);
    expect(pastedFiles(clipboard(["text/plain"]))).toEqual([]);
    expect(pastedFiles(null)).toEqual([]);
  });

  it("attaches the pasted screenshot and lets text be pasted", () => {
    const p = etat({
      inputMessage: "",
      messages: [],
      isStreaming: false,
      composerPlaceholder: "Message",
      showMentionDropdown: false,
      isMentionLoading: false,
      mentionFiles: [],
      mentionIndex: 0,
    });
    const comp = etat({ askUserPanel: null, slashView: null });
    const host = monter(ComposerInput, [
      [key(PAGE_DOMAIN_KEY), p],
      [key(COMPOSER_DOMAIN_KEY), comp],
    ]);
    const ta = host.querySelector("textarea") as HTMLTextAreaElement;

    const image = paste(ta, clipboard(["Files"], [screenshot]));
    expect(image.defaultPrevented).toBe(true);
    expect(appelsDe("handleFileUpload")).toEqual([[{ target: { files: [screenshot] } }]]);

    const text = paste(ta, clipboard(["text/plain", "Files"], [screenshot]));
    expect(text.defaultPrevented).toBe(false);
    expect(appelsDe("handleFileUpload")).toHaveLength(1);
  });
});

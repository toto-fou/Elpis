// SPDX-License-Identifier: MIT
/** tests/frontend/clips/lib/chat.mjs — gestures on the chat page shared by the scenes: home page, sending, end of an answer, chats stored for the account */
import { attendreMontage } from "../../lib/core-reel.mjs";
import { parkPointer, quoted } from "./recording.mjs";

export const INPUT = "textarea[placeholder]";
/** Usual frames: the thread with its header, the bottom of the thread with the composer (to the pixel), the whole page. */
export const THREAD = [264, 0, 1016, 635];
export const BOTTOM = [304, 190, 960, 600];

/** Chat page in the language of `t`. */
export function chatPage({ t }) {
  const send = `button[aria-label=${quoted(t("chat:page.send.send_message"))}]`;
  const stop = `button[title=${quoted(t("chat:page.send.stop"))}]`;
  const newChat = `aside button[title^=${quoted(t("chat:page.sidebar.new_chat"))}]:visible`;

  // Leaves the open chat for the home page (a reload opens the last chat again), pointer out of the picture.
  async function home(page) {
    await page.locator(newChat).last().click();
    await page.getByText(t("chat:page.welcome.prompt")).first().waitFor();
    await parkPointer(page);
  }

  // Reloads the page (list and settings read again), then opens chat `id`, or the home page without one.
  async function open({ page, core }, id = null) {
    await page.goto(core.urlMain + "/");
    await attendreMontage(page);
    if (id === null) return home(page);
    await page.locator(`[data-chat-row][data-chat-id="${id}"] [data-chat-open]`).click();
    await page.locator(`[data-chat-row][data-chat-id="${id}"] [aria-current="page"]`).waitFor();
    await parkPointer(page);
  }

  // Waits for a whole answer: the Stop button shows, then goes.
  async function answered(page) {
    await page.waitForSelector(stop, { timeout: 15000 });
    await page.waitForSelector(stop, { state: "detached", timeout: 40000 });
  }

  // Sends `text` out of the picture and waits for the end of the turn.
  async function turn(page, text) {
    await page.locator(INPUT).last().fill(text);
    await page.locator(send).last().click();
    await answered(page);
    await parkPointer(page);
  }

  return { send, stop, newChat, home, open, answered, turn };
}

/** Stores a chat of [question, answer] pairs (or of ready messages); returns its id. */
export async function storeChat(api, title, exchanges = []) {
  const messages = exchanges.flatMap((e) =>
    Array.isArray(e)
      ? [
          { role: "user", content: e[0] },
          { role: "assistant", content: e[1] },
        ]
      : [e],
  );
  const { id } = await api.req("POST", "/api/saved/chats/new", {});
  await api.req("PUT", `/api/saved/chats/${id}/save-messages`, { title, messages });
  return id;
}

/** Runs a turn through the API, without the page; resolves once the answer is stored. */
export function apiTurn({ core, api }, id, messages) {
  return fetch(core.urlMain + "/api/chat-saved-stream3", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "sec-fetch-site": "same-origin",
      cookie: [...api.cookies].map(([k, v]) => `${k}=${v}`).join("; "),
    },
    body: JSON.stringify({ messages, chat_id: id, resumable: true }),
  }).then((r) => r.text());
}

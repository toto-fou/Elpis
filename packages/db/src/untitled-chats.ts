// SPDX-License-Identifier: MIT
/** packages/db/src/untitled-chats.ts — migration 0033_untitled_chats: a chat without a title keeps an empty one, which the interface shows in its own language, instead of the French default stored until 0.4.18. */
import type { Executeur } from "./base";
import type { Migration } from "./migration";

export const MIGRATION_UNTITLED_CHATS: Migration = {
  name: "0033_untitled_chats",
  tables: [],
  async migrer(x: Executeur) {
    await x.run("UPDATE chats SET title='' WHERE title='Nouveau chat'");
  },
};

// SPDX-License-Identifier: MIT
/** packages/db/src/schema/chats.ts — table definitions of the chats domain. */
import type { Table } from "./model";

export const projects: Table = {
  name: "projects",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "name", type: "text", null: false },
    { name: "instructions", type: "text", null: false, default: "" },
    { name: "folder", type: "text", null: false, default: "" },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    /** Random id the interface and the API know the project by; `id` stays inside the server. */
    { name: "public_id", type: "text" },
  ],
  unique: [["user_id", "name"]],
  indexes: [{ name: "idx_projects_public_id", cols: ["public_id"], unique: true }],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
};

export const chats: Table = {
  name: "chats",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "user_id", type: "int", null: false },
    { name: "title", type: "text", null: false },
    { name: "messages_json", type: "text", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "archived", type: "int", null: false, default: 0 },
    { name: "archived_at", type: "real" },
    { name: "meta_json", type: "text", null: false, default: "{}" },
    { name: "project_id", type: "int", default: null },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"] }],
  indexes: [
    { name: "idx_chats_user_archived", cols: ["user_id", "archived", "updated_at DESC"] },
    { name: "idx_chats_user_updated", cols: ["user_id", "updated_at DESC"] },
  ],
};

/** Text a reader sees of a chat, as written and without case nor accents, with the date and the title it was taken at: made by the search. */
export const chatTexts: Table = {
  name: "chat_texts",
  cols: [
    { name: "chat_id", type: "text", primary: true },
    { name: "chat_updated_at", type: "real", null: false },
    { name: "chat_title", type: "text", null: false },
    { name: "folded", type: "text", null: false },
    { name: "written", type: "text", null: false },
  ],
  fks: [{ cols: ["chat_id"], table: "chats", refCols: ["id"], onDelete: "CASCADE" }],
};

export const promptTemplates: Table = {
  name: "prompt_templates",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "name", type: "text", null: false },
    { name: "title", type: "text", null: false },
    { name: "content", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
  ],
  unique: [["user_id", "name"]],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_prompt_templates_user", cols: ["user_id"] }],
};

export const savedPrompts: Table = {
  name: "saved_prompts",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "title", type: "text", null: false },
    { name: "content", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"] }],
};

export const sessionMessages: Table = {
  name: "session_messages",
  cols: [
    { name: "id", type: "id" },
    { name: "user_id", type: "int", null: false },
    { name: "app", type: "text", null: false },
    { name: "session_id", type: "text", null: false },
    { name: "scope_key", type: "text", null: false, default: "" },
    { name: "role", type: "text", null: false },
    { name: "content", type: "text", null: false },
    { name: "ts", type: "real", null: false },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_sm_ts", cols: ["ts"] },
    { name: "idx_sm_session", cols: ["user_id", "app", "session_id"] },
    { name: "idx_sm_user", cols: ["user_id", "ts DESC"] },
  ],
};

export const sharedPrompts: Table = {
  name: "shared_prompts",
  cols: [
    { name: "id", type: "id" },
    { name: "from_user_id", type: "int", null: false },
    { name: "to_user_id", type: "int", null: false },
    { name: "title", type: "text", null: false },
    { name: "content", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
  ],
  fks: [
    { cols: ["to_user_id"], table: "users", refCols: ["id"] },
    { cols: ["from_user_id"], table: "users", refCols: ["id"] },
  ],
};

// SPDX-License-Identifier: MIT
/** packages/db/src/schema/jobs.ts — table definitions of the jobs domain. */
import type { Table } from "./model";

export const generatedImages: Table = {
  name: "generated_images",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "user_id", type: "int", null: false },
    { name: "chat_id", type: "text" },
    { name: "prompt", type: "text", null: false, default: "" },
    { name: "params_json", type: "text", null: false, default: "{}" },
    { name: "model", type: "text", null: false, default: "" },
    { name: "mime", type: "text", null: false },
    { name: "width", type: "int", null: false },
    { name: "height", type: "int", null: false },
    { name: "bytes", type: "int", null: false },
    { name: "rel_path", type: "text", null: false },
    { name: "thumb_rel_path", type: "text", null: false, default: "" },
    { name: "steps", type: "int", null: false, default: 0 },
    { name: "megapixels", type: "real", null: false, default: 0 },
    { name: "duration_s", type: "real", default: null },
    { name: "created_at", type: "real", null: false },
    { name: "parent_id", type: "text" },
    { name: "source", type: "text", null: false, default: "generated" },
    { name: "pending", type: "int", null: false, default: 0 },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_generated_images_user", cols: ["user_id", "created_at"] },
    { name: "idx_generated_images_chat", cols: ["user_id", "chat_id"] },
    { name: "idx_generated_images_model", cols: ["model", "created_at"] },
    { name: "idx_generated_images_parent", cols: ["user_id", "parent_id"] },
  ],
};

export const shellJobs: Table = {
  name: "shell_jobs",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "user_id", type: "int", null: false },
    { name: "chat_id", type: "text", null: false },
    { name: "call_id", type: "text", null: false, default: "" },
    { name: "label", type: "text", null: false, default: "" },
    { name: "command", type: "text", null: false, default: "" },
    { name: "cwd", type: "text", null: false, default: "" },
    { name: "state", type: "text", null: false, default: "starting" },
    { name: "wake_on_json", type: "text", null: false, default: "[]" },
    { name: "resume_note", type: "text", null: false, default: "" },
    { name: "wake", type: "int", null: false, default: 1 },
    { name: "depth", type: "int", null: false, default: 0 },
    { name: "turn_json", type: "text", null: false, default: "{}" },
    { name: "host", type: "text", null: false, default: "" },
    { name: "pid", type: "int", default: null },
    { name: "exit_code", type: "int", default: null },
    { name: "exit_signal", type: "text", default: null },
    { name: "kill_by", type: "text", null: false, default: "" },
    { name: "last_seq", type: "int", null: false, default: 0 },
    { name: "last_line", type: "text", null: false, default: "" },
    { name: "created_at", type: "real", null: false },
    { name: "started_at", type: "real", default: null },
    { name: "ended_at", type: "real", default: null },
    { name: "inline_result", type: "int", null: false, default: 0 },
    { name: "kind", type: "text", null: false, default: "shell" },
    { name: "detail_json", type: "text", null: false, default: "{}" },
  ],
  fks: [{ cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_shell_jobs_user", cols: ["user_id", "state"] },
    { name: "idx_shell_jobs_chat", cols: ["user_id", "chat_id"] },
  ],
};

export const shellJobEvents: Table = {
  name: "shell_job_events",
  cols: [
    { name: "id", type: "id" },
    { name: "job_id", type: "text", null: false },
    { name: "user_id", type: "int", null: false },
    { name: "chat_id", type: "text", null: false },
    { name: "seq", type: "int", null: false },
    { name: "kind", type: "text", null: false },
    { name: "payload_json", type: "text", null: false, default: "{}" },
    { name: "created_at", type: "real", null: false },
    { name: "delivered_at", type: "real", default: null },
    { name: "delivered_in", type: "text", null: false, default: "" },
  ],
  unique: [["job_id", "seq"]],
  fks: [
    { cols: ["job_id"], table: "shell_jobs", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
  ],
  indexes: [{ name: "idx_shell_job_events_pending", cols: ["user_id", "chat_id", "delivered_at"] }],
};

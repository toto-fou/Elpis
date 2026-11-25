// SPDX-License-Identifier: MIT
/** packages/db/src/schema/ax.ts — table definitions of the ax domain. */
import type { Table } from "../schema";

export const axCredentials: Table = {
  name: "ax_credentials",
  cols: [
    { name: "owner", type: "text", null: false, default: "" },
    { name: "site", type: "text", null: false },
    { name: "username", type: "text", null: false },
    { name: "password", type: "text", null: false },
    { name: "last_ok", type: "real" },
    { name: "use_count", type: "int", null: false, default: 1 },
  ],
  pk: ["owner", "site"],
};

export const axNodes: Table = {
  name: "ax_nodes",
  cols: [
    { name: "id", type: "id" },
    { name: "site", type: "text", null: false },
    { name: "path", type: "text", null: false },
    { name: "parent_id", type: "int" },
    { name: "node_type", type: "text", null: false },
    { name: "region_tag", type: "text" },
    { name: "role", type: "text", null: false },
    { name: "name", type: "text", null: false },
    { name: "node_key", type: "text", null: false },
    { name: "verified_count", type: "int", null: false, default: 0 },
    { name: "last_ok", type: "real" },
    { name: "stale", type: "int", null: false, default: 0 },
    { name: "stale_at", type: "real" },
  ],
  unique: [["site", "path", "parent_id", "node_key"]],
  fks: [{ cols: ["parent_id"], table: "ax_nodes", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_ax_nodes_parent", cols: ["parent_id"] },
    { name: "idx_ax_nodes_site_path", cols: ["site", "path", "stale"] },
  ],
};

export const axSelectors: Table = {
  name: "ax_selectors",
  cols: [
    { name: "id", type: "id" },
    { name: "node_id", type: "int", null: false },
    { name: "strategy", type: "text", null: false },
    { name: "value", type: "text", null: false },
    { name: "success_count", type: "int", null: false, default: 0 },
    { name: "failure_count", type: "int", null: false, default: 0 },
    { name: "last_ok", type: "real" },
    { name: "last_fail", type: "real" },
  ],
  unique: [["node_id", "strategy", "value"]],
  fks: [{ cols: ["node_id"], table: "ax_nodes", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_ax_sel_node", cols: ["node_id"] }],
};

export const axTransitions: Table = {
  name: "ax_transitions",
  cols: [
    { name: "id", type: "id" },
    { name: "site", type: "text", null: false },
    { name: "from_path", type: "text", null: false },
    { name: "action_node_id", type: "int", null: false },
    { name: "to_path", type: "text", null: false },
    { name: "verified_count", type: "int", null: false, default: 1 },
    { name: "last_ok", type: "real" },
  ],
  unique: [["site", "from_path", "action_node_id", "to_path"]],
  fks: [{ cols: ["action_node_id"], table: "ax_nodes", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [
    { name: "idx_ax_trans_to", cols: ["site", "to_path"] },
    { name: "idx_ax_trans_from", cols: ["site", "from_path"] },
  ],
};

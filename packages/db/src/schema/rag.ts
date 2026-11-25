// SPDX-License-Identifier: MIT
/** packages/db/src/schema/rag.ts — table definitions of the rag domain. */
import type { Table } from "../schema";

export const ragCollections: Table = {
  name: "rag_collections",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "owner_user_id", type: "int", null: false },
    { name: "name", type: "text", null: false },
    { name: "description", type: "text", null: false, default: "" },
    {
      name: "visibility",
      type: "text",
      null: false,
      default: "private",
      check: "visibility IN ('private', 'groups', 'all')",
    },
    { name: "allow_source_open", type: "int", null: false, default: 0 },
    { name: "embed_model", type: "text", null: false, default: "" },
    { name: "embed_dim", type: "int", null: false, default: 0 },
    { name: "chunk_json", type: "text", null: false, default: "{}" },
    { name: "status", type: "text", null: false, default: "ready" },
    { name: "doc_count", type: "int", null: false, default: 0 },
    { name: "chunk_count", type: "int", null: false, default: 0 },
    { name: "bytes", type: "int", null: false, default: 0 },
    { name: "created_at", type: "real", null: false },
    { name: "updated_at", type: "real", null: false },
    { name: "meta_json", type: "text", null: false, default: "{}" },
  ],
  unique: [["owner_user_id", "name"]],
  fks: [{ cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_rag_collections_visibility", cols: ["visibility"] }],
};

export const ragGrants: Table = {
  name: "rag_grants",
  cols: [
    { name: "collection_id", type: "text", null: false },
    { name: "principal_type", type: "text", null: false, check: "principal_type IN ('user', 'group')" },
    { name: "principal_id", type: "int", null: false },
    { name: "created_at", type: "real", null: false },
  ],
  pk: ["collection_id", "principal_type", "principal_id"],
  fks: [{ cols: ["collection_id"], table: "rag_collections", refCols: ["id"], onDelete: "CASCADE" }],
  indexes: [{ name: "idx_rag_grants_principal", cols: ["principal_type", "principal_id"] }],
};

export const ragDocuments: Table = {
  name: "rag_documents",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "collection_id", type: "text", null: false },
    { name: "rel_path", type: "text", null: false },
    { name: "name", type: "text", null: false },
    { name: "ext", type: "text", null: false },
    { name: "bytes", type: "int", null: false, default: 0 },
    { name: "sha256", type: "text", null: false, default: "" },
    { name: "pages", type: "int", default: null },
    { name: "chunk_count", type: "int", null: false, default: 0 },
    { name: "status", type: "text", null: false, default: "pending" },
    { name: "error_code", type: "text", default: null },
    { name: "error_message", type: "text", default: null },
    { name: "chunk_params_hash", type: "text", null: false, default: "" },
    { name: "added_by", type: "int", default: null },
    { name: "created_at", type: "real", null: false },
    { name: "indexed_at", type: "real", default: null },
  ],
  unique: [["collection_id", "rel_path"]],
  fks: [
    { cols: ["collection_id"], table: "rag_collections", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["added_by"], table: "users", refCols: ["id"], onDelete: "SET NULL" },
  ],
  indexes: [
    { name: "idx_rag_documents_status", cols: ["collection_id", "status"] },
    { name: "idx_rag_documents_sha256", cols: ["collection_id", "sha256"] },
    { name: "idx_rag_documents_added_by", cols: ["added_by"] },
  ],
};

export const ragJobs: Table = {
  name: "rag_jobs",
  cols: [
    { name: "id", type: "text", primary: true },
    { name: "collection_id", type: "text", null: false },
    { name: "owner_user_id", type: "int", null: false },
    { name: "kind", type: "text", null: false, check: "kind IN ('ingest', 'reindex', 'migrate', 'purge')" },
    { name: "status", type: "text", null: false, default: "queued" },
    { name: "total", type: "int", null: false, default: 0 },
    { name: "done", type: "int", null: false, default: 0 },
    { name: "failed", type: "int", null: false, default: 0 },
    { name: "params_json", type: "text", null: false, default: "{}" },
    { name: "heartbeat_at", type: "real", default: null },
    { name: "worker_boot_id", type: "text", default: null },
    { name: "error", type: "text", default: null },
    { name: "created_at", type: "real", null: false },
    { name: "finished_at", type: "real", default: null },
  ],
  fks: [
    { cols: ["collection_id"], table: "rag_collections", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["owner_user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
  ],
  indexes: [
    { name: "idx_rag_jobs_status", cols: ["status", "created_at"] },
    { name: "idx_rag_jobs_owner", cols: ["owner_user_id", "status"] },
    { name: "idx_rag_jobs_collection", cols: ["collection_id", "status"] },
  ],
};

export const ragHidden: Table = {
  name: "rag_hidden",
  cols: [
    { name: "user_id", type: "int", null: false },
    { name: "collection_id", type: "text", null: false },
    { name: "created_at", type: "real", null: false },
  ],
  pk: ["user_id", "collection_id"],
  fks: [
    { cols: ["user_id"], table: "users", refCols: ["id"], onDelete: "CASCADE" },
    { cols: ["collection_id"], table: "rag_collections", refCols: ["id"], onDelete: "CASCADE" },
  ],
  indexes: [{ name: "idx_rag_hidden_collection", cols: ["collection_id"] }],
};

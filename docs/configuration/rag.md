# RAG (`rag`)

Re-read on every call by the core (`packages/config/src/rag.ts`): a
change applies without a restart. Admin console › Models & services › RAG
writes it field by field; `./elpis configure` (RAG page) sets the address and
model of the embeddings, the reranking and the OCR. Without `embed.url`, RAG is
disabled (the RAG page says so, no indexing).

```json
"rag": {
  "service_url": "http://127.0.0.1:8000",
  "qdrant_url": "http://127.0.0.1:6333",
  "embed": { "url": "http://gpu.lan:8081", "model": "bge-m3", "api_key": "", "batch": 32, "timeout_s": 60 },
  "reranker": { "enabled": false, "url": "", "model": "bge-reranker-v2-m3" },
  "ocr": { "url": "", "model": "", "api_key": "", "timeout_s": 180, "max_side_px": 1280, "max_tokens": 8192 },
  "groups": [],
  "quotas": { "storage_mb": 2048, "collections": 10, "file_mb": 200, "docs_per_collection": 2000 },
  "indexation": { "concurrence": 2, "par_compte": 1 }
}
```

| Key | Role | Default |
|---|---|---|
| `service_url` | `rag_app` extractor (`RAG_SERVICE_URL` variable takes precedence) | `http://127.0.0.1:8000` |
| `service_token` | Extractor token, after `RAG_SERVICE_TOKEN` and the file `RAG_SERVICE_TOKEN_FILE` (with one account per service, `/etc/elpis/rag.token`, or the key `rag.token` handed by systemd: `%d/rag.token`; this value is then ignored); without either, `user_db/.rag_service_token` (written by `./elpis configure`, also read by the extractor) | — |
| `store_dir` | File store (`RAG_STORE_DIR` takes precedence): originals, extracts, rendered pages, per account and per collection; `./elpis` gives the same folder to the extractor | `<database folder>/rag` (`user_db/rag`) |
| `qdrant_url` | Qdrant, local (`./elpis` starts it on `127.0.0.1:6333`). Its API key comes from the environment only (`QDRANT_API_KEY`, then the file `QDRANT_API_KEY_FILE`) and goes to this address only: none by default; with one account per service and systemd 250 or later, the key `qdrant.key` handed by systemd (`%d/qdrant.key`) | `http://127.0.0.1:6333` |
| `qdrant_api_key` | Not read by the core; with one account per service and systemd 250 or later, `service install` moves a value found here into the key `qdrant.key` | — |
| `embed.*` | OpenAI-compatible embeddings server (`/v1/embeddings`), model, key, batch size (1 to 512), timeout (1 to 600 s). Changing the model reindexes all collections (console) | model `bge-m3` |
| `reranker.*` | Optional reranking (`/v1/rerank`) | disabled |
| `ocr.*` | OpenAI-compatible vision model that reads scanned pages ("grounding" format of the DeepSeek-OCR family); empty `url` = no OCR. The core sends these settings to the extractor on every extraction of a collection where OCR is enabled | disabled |
| `groups` | IDs of the groups that have the RAG permission; empty = all accounts; the admin always has it | `[]` |
| `quotas.*` | Per account: storage (MB), collections, file size (MB), documents per collection; a per-account override (Admin console › RAG › Per-account quotas, `settings_json.rag_quota`) replaces key by key | 2048, 10, 200, 2000 |
| `indexation.*` | Documents indexed at the same time on the instance (1 to 16) and per account (at most `concurrence`) | 2, 1 |

An unreadable or out-of-range value falls back to its default.

- **Permissions.** The account that creates a collection owns it and is the
  only one to modify it. It publishes it to the groups it belongs to; only an
  admin publishes to "All accounts". The accounts that read it (readers)
  search in it and see the passages; they open the original only if the
  owner allowed it. A publication keeps its value if its author leaves
  the group or loses the RAG permission, until their account is deleted. The admin
  sees the metadata of all collections and can delete one; the admin
  never reads the content of a collection that is not open to them.
- **Secrets.** `embed.api_key`, `ocr.api_key` and `service_token` are masked
  (`********`) in the console and the raw editor, and absent from the logs and from the
  accounts' configuration copies (`user_db/configs/`).
- **Extractor.** Its own settings (timeouts, memory, sizes, isolation
  `RAG_ISOLATION`) are environment variables:
  [`rag_app/README.md`](../../rag_app/README.md). `./elpis` sets `RAG_ISOLATION=bwrap`
  for the extractor in every installed mode: if bubblewrap cannot isolate, document
  analyses are refused (users see "ask your administrator"), not run unjailed. Fix:
  `apt install bubblewrap`, allow unprivileged user namespaces, check `./elpis doctor`
  (which also flags `office_preview.isolation = "none"`). `RAG_EXTRACT_TIMEOUT_S` also sets
  the core's timeout. It listens on `127.0.0.1:8000` (`RAG_HOST` for a core on
  another machine, which must then see the same store).

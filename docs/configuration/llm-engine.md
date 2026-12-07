# Declared inference engine (`llama.engine`)

The type written in `config.json` is authoritative: Elpis does not try to guess the
engine. It applies the profile of the declared type (a single table,
`apps/core/src/llm/profils.ts`): addresses, capabilities, metrics and recommended
launch options. An expected address that does not answer is flagged
(startup log, Admin console › Inference › Capabilities) without changing
behavior.

```json
"llama": {
  "engine": "vllm",
  "url": "http://gpu.lan:8000",
  "api_key": "",
  "model": "Qwen/Qwen3-8B"
}
```

- **`engine`**: `llamacpp` (aliases `llama.cpp`, `llama-cpp`, `llama`), `vllm`,
  `sglang` or `generic` (aliases `openai`, `tgi`, `ollama`, `lmstudio`; any
  other value means `generic`). Takes effect on restart.
- **`url`**: the server base (`http://host:port`); an address ending in
  `/v1` or `/v1/chat/completions` is accepted and normalized. Without `url`,
  `ip` and `port` give `http://ip:port`. Existing configurations
  (full URL) keep working.
- **`api_key`**: optional, the value of the server's `--api-key`, sent as
  `Authorization: Bearer` on every call to the default engine (`LLAMA_API_KEY`
  overrides it). It is never sent back to the interface: the console shows
  `********` and the raw editor keeps the key when this mask comes back unchanged; an
  emptied field removes it. It appears in no log.
- **`model`**: for vLLM, a served name (`--served-model-name`, otherwise the model
  path); vLLM refuses any other name, and the probe flags it.

What each profile does:

| | llama.cpp | vLLM 0.31 | SGLang 0.5.21 | generic |
|---|---|---|---|---|
| Health | `/health` | `/health` | `/health` | `/v1/models` |
| Version | `/props` (`build_info`) | `/version` | `/server_info` | — |
| Context | `/props` (per slot) | `max_model_len` from `/v1/models` | `max_model_len` from `/v1/models` | declared or guessed |
| Exact tokens | `/apply-template` then `/tokenize` | `/tokenize` (`messages` in one call) | `/v1/tokenize` (`messages` in one call) | estimated |
| Metrics | `/metrics` (`--metrics`) | `/metrics` (`vllm:*`) | `/metrics` (`--enable-metrics`) | — |
| KV cache of the gauge | `llamacpp:kv_cache_tokens` ÷ `n_ctx_total` | `vllm:kv_cache_usage_perc` × blocks from `vllm:cache_config_info` | `sglang:kv_used_tokens` ÷ `sglang:max_total_num_tokens` (`--dp` replicas added up, TP ranks counted once; otherwise `sglang:token_usage` and `max_total_num_tokens` from `/server_info`) | — |
| Engine prefill (load) | — | time to first token (`vllm:time_to_first_token_seconds`) | time to first token (`sglang:time_to_first_token_seconds`), prefill throughput (`sglang:realtime_tokens_total{mode="prefill_compute"}`) | — |
| Tokens reused from cache | `usage.prompt_tokens_details` or `timings.cache_n` | `usage.prompt_tokens_details.cached_tokens` (`--enable-prompt-tokens-details`) | same (`--enable-cache-report`) | if provided |
| Concurrency | engine's slots (`--parallel`) | engine's continuous batching | engine's continuous batching | parallel requests |
| Speeds of a call (bubble) | stream `timings` | measured by Elpis: generation = after the first token; reading (prefill = time to first token, engine queue included) only with the cached tokens reported (`--enable-prompt-tokens-details`) | same (`--enable-cache-report`) | — |
| Load / unload | router mode | no (model chosen at launch) | no | no |

Requests go out in parallel to every engine, which orders them itself
(llama.cpp `--parallel`, vLLM `--max-num-seqs`, SGLang
`--max-running-requests`). With vLLM and SGLang, the chat's model selector
shows neither "Load" nor "Unload"; the KV cache gauge and the
load line (running and waiting requests, throughput, prefill throughput,
time to first token, prefix cache) come from the engine's metrics. The
time to first token is the average of the requests finished between two reads;
with no new request, the last average stays displayed.

With vLLM and SGLang, the foot of the chat's model menu shows the context of
the open conversation ("Context"); the engine's KV pool, shared among
all conversations, stays in the tooltip. With no known usage
(new chat, after compression, old chat), the foot shows this pool under the
label "Engine". The per-conversation share of the cache that is read back
requires `--enable-prompt-tokens-details` (vLLM) or `--enable-cache-report` (SGLang).

Recommended launches (options checked in the code of these versions):

```bash
# vLLM 0.31 — the prefix cache is on by default; do not pass --disable-log-stats (metrics)
vllm serve Qwen/Qwen3-8B --host 0.0.0.0 --port 8000 \
  --max-model-len 32768 \
  --reasoning-parser qwen3 \
  --enable-auto-tool-choice --tool-call-parser hermes \
  --enable-prompt-tokens-details \
  --api-key "$CLE"

# SGLang 0.5.21
python -m sglang.launch_server --model-path Qwen/Qwen3-8B --host 0.0.0.0 --port 30000 \
  --context-length 32768 \
  --reasoning-parser qwen3 \
  --tool-call-parser qwen25 \
  --enable-metrics --enable-cache-report \
  --api-key "$CLE"
```

- **Thinking**: without `--reasoning-parser`, the thinking of a model that
  thinks arrives in the response. Names: `qwen3`, `deepseek_r1`,
  `openai_gptoss` (vLLM); `qwen3`, `deepseek-r1`, `gpt-oss` (SGLang).
- **Reasoning limit**: the limit of the generation settings goes in each
  request, in the engine's own field (the OpenAI API has none):
  `thinking_budget_tokens` (llama.cpp; with tools, from build b12994 — an older
  build closes the reasoning by its control request instead),
  `thinking_token_budget` (vLLM, with `--reasoning-parser`) and
  `custom_params.thinking_budget` (SGLang; exact only when the server runs with
  `--enable-strict-thinking`).
- **Reasoning kept** (llama.cpp and SGLang, off by default): the switch in the
  generation settings is offered when the model's template declares it
  (llama.cpp, `/props`) or when the server has a `--reasoning-parser` (SGLang).
  When on, the thinking of each tool call of the turn is sent back to the engine
  (`reasoning_content` of the assistant message); the model's template decides
  what it keeps (Qwen3, GLM-4.5/4.6, MiniMax-M2: the thinking that follows the
  last question). The prompt of a tool turn grows by that much, and the next
  question recomputes the tool calls of that turn: this thinking
  is never recorded in the history. vLLM does not receive it.
- **Tools**: without a tool-call parser, the model cannot call Elpis's
  tools: `--enable-auto-tool-choice --tool-call-parser hermes`
  (vLLM, Qwen; `llama3_json` for Llama) or `--tool-call-parser qwen25`
  (SGLang; `llama3` for Llama). The parser follows the model's call format,
  not just its family; SGLang names: `qwen25` (Qwen2.5, Qwen3: JSON in
  `<tool_call>`), `qwen3_coder` (Qwen3-Coder and models using the XML format
  `<function=…>`), `glm45` (GLM-4.5, 4.6), `glm47`, `kimi_k2`, `minimax-m2`,
  `gpt-oss`. An unsuitable parser swallows the calls or delivers them as text; the
  probe flags it when the model name allows. An empty response after
  thinking when tools were offered can come from the tool parser
  or the thinking parser. A call delivered as text runs only when the reply
  holds nothing else: with a sentence around it or inside a code block, it is
  shown as text (only SGLang without a tool parser accepts a sentence before
  `<tool_call>` or `<function=…>` tags at the end of the reply).
- **API key**: vLLM's `--api-key` protects only `/v1/*` (`/tokenize`,
  `/metrics`, `/version` stay open); SGLang's protects everything except
  `/health`, `/ready` and `/metrics`. Keep these servers on a closed network.

The installer (`./install.sh`, `./elpis configure`) offers these four types,
with the default key and port of each; its final note and `./elpis doctor`
recall these flags for vLLM and SGLang. `./elpis doctor` also probes
`GET /v1/models` with the key ("key rejected" on a 401) and, if `main` is running,
shows the core's last probe (`[moteur]` lines of its log, since the last
startup).

**Probe.** At startup, the `main` process probes the declared engine and writes a
summary line (`[moteur] vLLM 0.31.0 sur http://…, modèle …, contexte …
jetons, métriques oui, tokenisation exacte oui, concurrence gérée par le
moteur`), then each missing option with the exact flag to add. Admin console ›
Inference › Capabilities shows the same report; "Test" redoes it, with a
one-token response to check vLLM's cached-token details. During
chat, thinking received in tags, tool calls received as text, an empty
response after thinking when tools were offered, or a vLLM response with no `prompt_tokens_details` add the
matching advice (log and console), once per engine. Testing a
`llamacpp`, `vllm` or `sglang` connector shows the same report.

**Connectors.** The `vllm` and `sglang` types (presets "vLLM (local)" and
"SGLang (local)") use the same profile as the default engine; their
address is the server base followed by `/v1`.

**Connector keys.** The API key of a connector, personal (Settings › AI models) or shared
(Admin console › Connections, `./elpis configure`), is kept in the
[secrets vault](environment-variables.md#secrets-vault): a secret of kind `llm` named `llm-<provider>-<id>`, owned by
the account or, for a shared connector, by the instance, scoped to its connector. The form keeps
its key field, write-only: an empty field leaves the key as it is, and deleting the connector
deletes its secret. The key can also be rotated or deleted from the secrets lists. It is read
from the vault each time a conversation, a routine or a test resolves the connector, so a
rotation applies to the next turn. A connector whose key cannot be used shows "clé à ressaisir"
in the console (`has_key: false` and `key_error` in the API: vault key unavailable,
undecryptable, deleted from the vault, or an old key that could not be moved); using it fails
with "Le serveur sélectionné est illisible (clé)." instead of calling the provider without a key.
Each key counts toward the vault limits (200 secrets per account; the instance's 200 are shared
by the shared connectors, the image engine key and the console's instance secrets). The
`subagents`, `routines` and `tls` policy of these secrets is not used: a connector's key goes to
its provider whoever calls it, with the connector's TLS settings.

# Cloud providers for accounts (`llm.allowed_provider_types`)

An account connects a cloud provider with its own key in Settings › AI
models. `llm.allowed_provider_types` lists the types that **non-administrator**
accounts (moderators included) can choose there: `anthropic`, `openai`,
`mistral`, `groq`, `openrouter`, `deepseek`, `moonshot`, `opencode`.

- **Missing, empty or unreadable: none** (default since 0.1.0; before, all
  cloud types were open). An item of the list that is not one of these
  types is left out and the others stay open; a key that is not a list opens none. An offline instance thus lets no data
  leave for a cloud service without an administrator decision.
- **Administrator** accounts are not affected: their personal connectors
  keep all cloud types, and shared connectors
  (Admin console › Models & services, including `llamacpp`, `vllm` and `generic`) do not change.
- The local types (`llamacpp`, `vllm`, `generic`) stay reserved for shared
  connectors: a non-administrator account uses them through the servers the
  administrator shares and through the built-in engine.
- The list is re-read on every creation and every generation: a personal
  connector of a closed type stays in the database, marked "closed by the administrator"
  in Settings, but is no longer usable ("This provider is no longer
  allowed on this instance.") until its type is reopened.

Setting: Admin console › Models & services › User access › Allowed providers, or by
hand:

```json
{ "llm": { "allowed_provider_types": ["anthropic", "mistral"] } }
```

**Upgrading from 0.0.1**: without this key, the personal cloud connectors
of non-administrator accounts stop working after the
upgrade; check the types to keep in the console.

Each user also has settings in the database (`users.settings_json`);

`user_db/configs/{user_id}.json` keeps only the sections that are already
public (`welcome`, `app_info`, `login_page`): `GET /api/config` returns only
them and `PUT /api/config` writes only them. No setting is read from this file.

> **GLOBAL feature flags** (`config.json › features`): read by
> `feature_enabled(name)` (default `true` if missing), **re-read from disk on every
> call** (so multi-worker-safe and no restart needed), exposed to the front end by
> `GET /api/public-config`, and **enforced on the backend** (404). Today:
> `office_preview`. The front end also receives `agents` (derived from `llm.task.enabled`),
> the master switch for subagents, as well as `voice_stt` and `voice_tts`
> (derived from `voice.enabled` **and** from the presence of an address). These two
> default to strict **OFF**: unlike the others, a feature that
> opens the microphone or produces sound is not turned on for backward compatibility.

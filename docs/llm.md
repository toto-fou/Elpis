# LLM scheduling and providers

> Scheduling, resilience, inference targets and the sampling parameter cascade.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## LLM scheduling and resilience

Every generation call goes through the process scheduler
(`apps/core/src/llm/scheduler/`, `LLMQueue` and `withLLM`), one queue per
inference server:

| Level | Role |
|---|---|
| Model (level 1) | Prevents a server-side model switch during a generation: the model held accepts any request, a switch waits for the turns to finish. `high` priority (chats) before `low` (compaction, routines), with an 8 s grace period and a rank given back to a `low` request that has waited more than 30 s |
| Slots (level 2) | Limits concurrency per model (`/props.total_slots`, fallback `LLAMA_MAX_CONCURRENCY`, or connector settings) |
| Circuit breaker (`disjoncteur.ts`) | ≥ `LLM_BREAKER_FAILS` consecutive **transport** failures → circuit open `LLM_BREAKER_COOLDOWN_S` → immediate failure without occupying a slot |

Details: [apps/core/src/llm/scheduler/README.md](../apps/core/src/llm/scheduler/README.md).

**Scheduling modes** (`llm.scheduling_mode`):

- `classic` — slot held during the **entire** tool loop. During a
  30 s `execute_shell`, the slot is reserved on the backend even if it is
  physically free.
- `optimized` — slot taken then released around each LLM call, the model
  staying held during tools; on return, the server restores the KV cache
  (`--cache-ram`). Requires `/slots`.
- `auto` — probes `/props` and `/slots` at startup and resolves to one of the two.

**Error taxonomy** (`llmErrorKind`, `apps/core/src/llm/reprises.ts`): each failure is classified as
`context_overflow`, `invalid_request`, `rate_limited`, `loading`, `unreachable`,
`timeout`, `unknown`. Each kind has a dedicated user message and its own
retry policy (full-jitter exponential backoff capped at
`LLAMA_RETRY_BACKOFF_CAP_S`). A 503 "model loading" on a local server
does not burn retries: `/health` is polled up to
`LLAMA_LOADING_WAIT_S`.

> ⚠ When streaming, read the body of an error response BEFORE throwing,
> otherwise the provider's diagnostic disappears.

## Inference targets and providers

`LlmTarget` (`apps/core/src/llm/cible.ts`) describes the backend to use
**for the current request**: wire format, base_url, key, model. It is carried
by an `AsyncLocalStorage` set at the head of the turn and read by the transport — it
propagates to async tasks, with no need to pass it through N signatures.

```mermaid
flowchart LR
    Req["chat request<br/>(connector_id?)"] --> Res{"connector?"}
    Res -- no --> Def["default LlmTarget<br/>is_default=True · LLAMA_URL"]
    Res -- yes --> Conn["database resolution<br/>+ key decryption"]
    Def --> W1["wire openai"]
    Conn --> W2{"wire"}
    W2 -- openai --> P1["fournisseurs/openai-compat"]
    W2 -- anthropic --> P2["fournisseurs/anthropic (/v1/messages)"]
```

- **`isDefault`** = local engine (`LLAMA_URL`), whatever its type.
- **Engine profile** (`apps/core/src/llm/profils.ts`): the declared type
  (`llama.engine` of the local engine, `provider_type` of a connector) gives
  `EngineRef.profil` / `LlmTarget.profil` — addresses (`/props`, `/slots`,
  `/tokenize`, `/v1/tokenize`, `/version`, `/server_info`, `/metrics`…),
  capabilities (window read from `/props` or `max_model_len`, exact tokenization,
  Elpis queue or the engine's continuous batching, on-demand loading, slots),
  metrics and dialect (extended vLLM and SGLang fields, thinking fields read). The LLM code reads these capabilities instead of testing `llamacpp`; no type
  is guessed. `isLlamacpp` / `isLocalLlamacpp` remain as shortcuts.
  A probe (`llm/sonde-moteur.ts`) checks the profile's addresses at startup and on "Test", and
  suggests the missing launch option. See
  [configuration.md](configuration/llm-engine.md#declared-inference-engine-llamaengine).
- **Connectors** (`apps/core/src/llm/connecteurs.ts`): `user` scope
  (personal key) or `shared` (published by the admin). Types: `llamacpp`, `vllm`,
  `sglang`, `openai`, `anthropic`, `mistral`, `groq`, `openrouter`, `deepseek`,
  `moonshot`, `opencode`, `generic`. The local types (`llamacpp`, `vllm`,
  `sglang`, `generic`) are reserved for shared connectors. A non-admin
  account can only plug in the cloud types of
  `llm.allowed_provider_types`: absent or empty, **none**; an admin
  account is not affected. The list is rechecked at each
  resolution: a personal connector of a closed type is no longer used. The
  `base_url` of a user connector comes from the preset (anti-SSRF); only the
  admin enters a free one.
- **OpenCode Zen** (`opencode`): gateway of the opencode project,
  OpenAI-compatible, `https://opencode.ai/zen/v1`. `llm/providers/decouverte.ts`
  spots the free models (suffix `-free`, the provider's convention —
  `GET /v1/models` carries no price), moves them to the top of the list and
  returns them in `free`, which the selector marks with a "Free" chip.
  ⚠ **Its free tier is reserved for the opencode client.** Verified with a
  real key: called from the application, it answers `400 MissingSessionID`
  — "OpenCode's free tier can only be used in OpenCode" — or `500` on the
  "contributor" models; the same key and the same model work in
  opencode itself. A free-tier key also lists only these 6
  models. **No special handling in the app**: it is the provider's error
  message, passed through as is, that tells the user they need a
  key that opens the model.
  The context window of these models matches no known family,
  so `PROVIDER_DEFAULT_WINDOWS` (`llm/fenetre-contexte.ts`) gives a conservative default
  (131,072): without it the window would stay "unknown" and compaction, pruning
  and the hard budget would be inactive on these models.
- **Provider refusal ≠ invalid request** (`llm/reprises.ts`):
  `KIND_FORBIDDEN` covers 401/403 and any 4xx whose body talks about access.
  And `llmErrorUserMessage` follows its advice with the PROVIDER's message
  when it gives one (`providerMessage`: JSON
  `error.message`, one line, 220 characters, never an HTML page). Without that,
  a specific refusal arrived as "generation failed for an unexpected
  reason".
- **Admin console › Models & services › Inference**: the engines are a
  LIST of rows (built-in + shared connectors), not a drop-down menu —
  each row shows the address, the key state and carries its actions
  (test, delete). Same grammar as the archive list of the
  Settings modal.
- The **(connector, model) pair is atomic** — it is impossible to route an
  Anthropic model to an OpenAI endpoint by mistake.

## Sampling parameter cascade

```mermaid
flowchart LR
    A["Model defaults<br/>GET /props (cached)"] --> B["Task profile<br/>chat · tools · thinking · infill"]
    B --> C["User override<br/>Generation panel (empty fields ignored)"]
    C --> D["Effective params<br/>resolveSampling()"]
```

`resolveSampling` (`apps/core/src/llm/parametres.ts`) returns the effective
parameters; `getModelContextSize` and `getModelTotalSlots` give the window and
the slots of a model.

1. **Model defaults** — `GET /props?model=xxx`, cached. Accessible
   via `default_generation_settings.params.*` (router mode) or
   `.default_generation_settings.*` (single model). Falls back to the values of
   the configuration if `/props` is unavailable.
2. **Task profile** — each request type can override (the `tools` profile
   forces a low temperature for deterministic calls; profiles live in
   `context_config.json › model_profiles`).
3. **User override** — Generation panel. Empty fields are ignored.

> ⚠ **`GET /props?model=X` LOADS the model X** on the router side. Never probe
> a model "just to see": that is why the model selector auto-loads
> nothing.

**Cache invalidation**: when a model is loaded or unloaded,
through `POST /api/admin/cache/invalidate`, or with the admin button.

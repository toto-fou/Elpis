# LLM concurrency and providers

> Concurrency, resilience, inference targets and the sampling parameter cascade.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## LLM concurrency and resilience

Elpis queues no generation call: every engine (llama.cpp, vLLM, SGLang, an
OpenAI-compatible or cloud provider) receives the requests as they come and
orders them itself (llama.cpp: its request queue, `--parallel` slots and, in
router mode, loading models on demand). Two things stay on the Elpis side:

| Piece                                                  | Role                                                                                                                                                                           |
| ------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Account share (`apps/core/src/llm/part-compte.ts`)     | `llm.max_requests_per_user` caps the simultaneous engine requests of one account (0, the default: no cap); interactive calls go before background subagents and routines       |
| Model state (`apps/core/src/llm/scheduler/process.ts`) | before a turn, the router inventory of an engine that loads its models on demand tells the chat that the chosen model is being loaded (`queue_status`, then the load progress) |

Unloading a model waits only for the generations in flight: an unload between two calls of an
agent turn (while a tool runs) goes ahead, and the turn's next call loads the model again. On a
router, a request naming another model can switch the loaded model.

Image generation keeps its own slots per OpenAI image service: `max_concurrent` generations at a time,
the next ones in the order they arrive (`takeSlot`, `apps/core/src/images/service.ts`).

**Error taxonomy** (`llmErrorKind`, `apps/core/src/llm/reprises.ts`): each failure is classified as
`context_overflow`, `invalid_request`, `forbidden`, `rate_limited`, `refused`, `loading`,
`unreachable`, `timeout`, `unknown`. Each kind has a dedicated user message and its own
retry policy (full-jitter exponential backoff capped at
`LLAMA_RETRY_BACKOFF_CAP_S`). A 503 "model loading" on a local server
does not burn retries: `/health` is polled up to
`LLAMA_LOADING_WAIT_S`.

A reply the provider stops on its own policy comes back as HTTP 200: Claude's
`stop_reason: "refusal"` (with its `stop_details` category) and the OpenAI
`finish_reason: "content_filter"` end the turn as `refused`, never retried, the
declined partial output discarded and the work of the earlier steps kept. A failure
the loop reports is stored on the assistant message (`error`), so a reloaded chat
still shows it. Claude's
`model_context_window_exceeded` cuts the reply like `max_tokens`; any other stop
reason is logged as a warning.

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
    Res -- no --> Def["default LlmTarget<br/>isDefault = true<br/>LLAMA_URL"]
    Res -- yes --> Conn["database resolution<br/>+ key decryption"]
    Def --> P1["wire <b>openai</b><br/>providers/openai-compat"]
    Conn -- openai --> P1
    Conn -- anthropic --> P2["wire <b>anthropic</b><br/>providers/anthropic<br/>(/v1/messages)"]
```

- **`isDefault`** = local engine (`LLAMA_URL`), whatever its type.
- **Engine profile** (`apps/core/src/llm/profils.ts`): the declared type
  (`llama.engine` of the local engine, `provider_type` of a connector) gives
  `EngineRef.profil` / `LlmTarget.profil` — addresses (`/props`, `/slots`,
  `/tokenize`, `/v1/tokenize`, `/version`, `/server_info`, `/metrics`…),
  capabilities (window read from `/props` or `max_model_len`, exact tokenization,
  on-demand loading, slots),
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
  account can only plug in the cloud types its
  [rights](configuration/rights.md) open (`own_keys`): **none** by default; an admin
  account is not affected. They are rechecked at each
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
- **Admin console › Models › Engines**: one line per engine (the main one,
  then the shared connectors) with its name, its address and its state,
  which unfolds to its settings. The address is tried as it is typed
  (`llm/engine-probe.ts`): the type, the models and the exact address come
  from the engine's answer.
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
2. **Task profile** — each request type can override (`TASK_PROFILES`,
   `apps/core/src/llm/parametres.ts`; today, only the length of `infill` and
   `debug`).
3. **User override** — Generation panel. Empty fields are ignored.

> ⚠ **`GET /props?model=X` LOADS the model X** on the router side. Never probe
> a model "just to see": that is why the model selector auto-loads
> nothing.

**Cache invalidation**: when a model is loaded or unloaded, or
through `POST /api/admin/cache/invalidate`.

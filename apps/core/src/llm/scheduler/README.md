# Slot queue (`LLMQueue`)

In-memory queue of engine slots, one per process. Each server has a number of slots; a request beyond it waits its turn, in the order of arrival. A raised number serves the waiting requests at once, a lowered one lets the running ones finish; an `AbortSignal` ends a wait at once.

LLM calls do not go through it: every LLM engine (llama.cpp, vLLM, SGLang, generic) manages its own concurrency. The queue serves the image slots: one server per image engine address (`image:<url>`, `images/ports.ts`), the engine's `max_concurrent` slots; `takeSlot` (`images/service.ts`) takes one with `acquire` and gives it back with `release`.

- `process.ts`: the chat's model-loading state (`queue_status` of kind `loading`), read from the router inventory of an engine that loads its models on demand (llama.cpp); any other engine is ready.
- `etat.ts`: the state built from that inventory (`construireEtat`).

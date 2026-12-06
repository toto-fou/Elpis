# Slot queue (`LLMQueue`)

In-memory queue of engine slots, one per process. Per server, level 1 (model exclusivity): the held model accepts any request, a change waits for the holders to finish; a `low` stops at the gate in front of a registered `high` (as long as one remains) or in front of another model's 8 s grace, up to 30 s after its first block, then queues behind the `high` requests already registered; registered requests are re-examined at each release, in their waiting order. Level 2 (concurrency): a model place, then a slot, `high` before `low`, a `low` that has waited more than 30 s moving up to its turn.

LLM calls do not go through it: every LLM engine (llama.cpp, vLLM, SGLang, generic) manages its own concurrency. The queue serves the image slots: one server per image engine address (`image:<url>`, `images/ports.ts`), one model, the engine's `max_concurrent` slots; `prendreCreneau` (`images/service.ts`) takes one with `acquire` and gives it back with `release`.

One process generates: there is no sharing between workers, and an `AbortSignal` ends a wait at once.

- `process.ts`: the chat's model-loading state (`queue_status` of kind `loading`), read from the router inventory of an engine that loads its models on demand (llama.cpp); any other engine is ready.
- `etat.ts`: the state built from that inventory (`construireEtat`).

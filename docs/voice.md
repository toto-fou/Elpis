# Voice engine

> Speech input and output.
> Overview and cross-cutting parts: [architecture.md](architecture.md).

## Voice engine

Dictation (voice → text) and reading responses aloud (text → voice). The application
host computes **nothing**: it validates, bounds and relays to two remote services,
described in `deploy/voice/`.

| Endpoint | Description |
|---|---|
| `GET /api/voice/status` | Availability (instance + account settings), language, caps, voices |
| `POST /api/voice/transcribe` | One utterance as **16 kHz mono 16-bit PCM WAV** → `{text}`. Empty text is not an error: it is the normal case when the utterance was only breath |
| `POST /api/voice/speak` | `{text, auto?}` → `audio/wav`. `auto: true` signals automatic playback and requires the "Voice reply" setting |
| `POST /api/admin/voice/test` | Probes both services, **always HTTP 200** (`{ok, stt, tts}`), accepts URL overrides to test before saving |

`/transcribe` error codes: `403` disabled (instance or account) ·
`413` too large · `415` not a 16 kHz mono WAV · `429` too many requests in one minute ·
`502` unreachable · `503` engine busy · `504` timeout.

**What lives where.** The browser captures, detects speech and produces the WAV —
exactly the format whisper expects, so no transcoding server-side. Splitting the
response into sentences also lives in the browser:
it works on a stream that is still being generated. The server cleans up the
markdown of each chunk (`apps/core/src/voice/texte.ts`) and filters whisper
hallucinations (`voice/filtre.ts`) — two runtime guarantees that hold
for any caller.

**Reading a tool-using turn.** Once a `tool_call` has passed, the frontend routes
**all** content to the pre-content buffer (`preContentBuf`), step narration
AND final answer — it cannot tell them apart. The
`voice_reply_tools_enabled` setting opens this channel to voice; without it, a tool-using turn
stays silent until `final`. At the end of the turn, `data.assistant` carries the
FULL text: the module aligns by **prefix** (not by length) what it has already
spoken, and stays silent rather than re-reading the whole response when alignment
fails.

**Anti-echo** (`apps/frontend/src/features/voice/`): half-duplex first (the microphone is
suspended during playback, resumed 400 ms after), then the browser's echo
cancellation, and finally a text guard that discards any transcription
arriving less than 800 ms after playback and contained in what had just been
spoken.

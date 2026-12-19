# Image generation

A single engine, set in Admin console › Models & services › Images
(`config.json › image`, re-read live):

| Engine | API | Queue and stop |
|---|---|---|
| `sdcpp` | stable-diffusion.cpp `sd-server`, `/sdcpp/v1` (`capabilities`, `img_gen`, `jobs/{id}`) | sd-server queue, position displayed; Stop cancels a queued job, a job already started is abandoned and its result ignored |
| `openai` | `POST /v1/images/generations` and `/v1/images/edits` (LocalAI, sd-server in OpenAI dialect, gpt-image…) | `max_concurrent` generations at a time, all workers combined (file locks in the run directory) |

- **One model per process** on the sd-server side: changing the model means
  changing the address. "Test" reads the announced limits (`capabilities`).
- **Sizes**: `free` = width × height in multiples of 64, longest side
  ≤ `max_side`; `fixed` = closed `sizes` list (OpenAI models, default
  1024x1024, 1536x1024, 1024x1536). sd-server is always `free`, and
  `max_concurrent` applies only to an OpenAI service.
- **TLS**: system certificate store, plus the authority pasted into
  `ca_pem` (internal PKI). `verify: false` is for testing only.
- **API key**: in the [secrets vault](environment-variables.md#secrets-vault), as the instance secret `image-engine`
  (kind `token`), written by `PUT /api/admin/image/key` and never sent back. Its scope is the
  exact origin of the engine (scheme, host and port): the key is used only while `url` keeps
  that origin, so after moving the engine to another machine, enter it again (the console says
  so, `stale`). A test against another address uses only the key entered in the form. A key
  written by an earlier version in `config.json › image.api_key_enc` is moved to the vault at
  startup, then removed from `config.json` and `config.json.bak`; if it cannot be decrypted it
  stays there, reported as `stale` and in the log, until it is entered again. Edit it here rather
  than in the secrets lists: among tokens, only this instance secret takes an origins scope.
- **Access**: `enabled` and an address; `groups` (ids, empty = everyone,
  administrators always allowed) is checked on every turn and on every
  call of the image tools. Each account can then turn off
  "Images" and "Images by the model" in its Settings.
- **Creation** (Studio): `POST /api/images/generate` takes the description, the size and the
  options, and streams NDJSON events. The images belong to no conversation.
- **Editing** (Studio): `POST /api/images/:id/edit` streams NDJSON events. What the
  interface offers follows the engine: sd-server announces it in `capabilities`
  (`ref_images` for an instruction, `mask_image` for a zone); an OpenAI service has both,
  except `dall-e-3`. The result has the size of the source image, within `max_side` and
  the engine's limits, or the closest of the fixed `sizes`.
- **Rewriting** (`enhance_enabled`): the model picked in the chat can rewrite a description or
  an edit instruction before the engine gets it. It reads the earlier requests of an edited
  image. Its two prompts, `IMAGE_PROMPT_ENHANCE` and `IMAGE_EDIT_ENHANCE`, are editable in
  the console.
- **Model tools**: `generate_image` makes square images, `default_side` pixels wide (or the
  closest to a square of the fixed `sizes`). `edit_image` modifies an existing one in its own
  format: a file of the sandbox, an image of the store by its id, or by default the one attached to
  the question, else the latest of the conversation. The engine gets that image as a reference when
  it announces `ref_images`; otherwise the edit starts from it (`edit_mode`). At most
  `tool_max_calls` calls of the two and `max_n` new images per turn, refused in plan mode.
- **Storage**: `user_db/generated_images/<account>/` (database folder),
  relative paths in the database, WebP thumbnails; the `keep_per_user` most
  recent images of each account are kept (never fewer than the batch just
  produced). Saved versions count; the oldest original goes with all its versions. A
  variant of an edit that is not kept is deleted after one hour. Imports are decoded and
  re-encoded, at most 4096 pixels per side. Deleting a conversation or an account deletes its
  images, versions included. Daily
  maintenance sweeps orphan files and rows whose
  file is gone, and applies retention to all accounts. Images
  are included in `./elpis backup` (scopes `full` and `db`), with
  `user_db/` or separately if the database is elsewhere.
- **Video**: see [below](#video). Videos count in `keep_per_user`.
- ⚠ **Several hosts** on the same PostgreSQL database: each file
  stays on the host that wrote it.

## Video

The Studio makes short videos with a second sd-server, started with a video model (Wan 2.2
TI2V 5B, for example) and set on the same console page (`config.json › video`). "Test" refuses a
server that runs an image model.

- **Who**: the accounts that have images. Video needs the image engine to be on: both live in
  the Studio. No API key is sent to the video engine.
- **From a text or an image**: an image of the Studio can be animated when the server announces
  `init_image`. The video then keeps the format of that image.
- **Length**: up to `max_seconds`, at the images per second the server announces (24 without).
  The computing time grows faster than the size and the length.
- **One at a time per account**: `POST /api/images/video` starts it, `GET` follows it, `DELETE`
  stops it. The job goes on when the page is closed, and is lost if the core restarts. A
  sd-server that cannot cancel a running job finishes it for nothing.
- **Storage**: WebM files beside the images. Browsers play them by ranges and show their first
  image: there is no thumbnail.
- **Rewriting**: its own prompt, `VIDEO_PROMPT_ENHANCE`.

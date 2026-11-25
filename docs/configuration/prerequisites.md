# Prerequisites

- **System**: Debian 12/13 or Ubuntu 24.04 (amd64).
- **Docker**: the per-user sandbox (shell tools, terminal, editor)
  runs in a container.
- **An inference engine**: `llama-server` (llama.cpp) or any
  OpenAI-compatible server (vLLM, TGI, Ollama, LM Studio), or a remote provider
  (OpenAI-compatible connectors, Anthropic).
- **System packages**: those listed in
  [deploy/prerequis-apt.txt](../../deploy/prerequis-apt.txt) (a base set, plus one
  group per component), which `install.sh` installs with apt (sudo);
  `--no-apt` only checks them. apt commands:
  [operations.md](../operations/system-prerequisites.md#system-prerequisites-apt-packages).
- `install.sh` installs the rest: the Python venv and its dependencies, Node.js
  24 without npm in `node/` (core and browser service) and the core bundle
  (`apps/core/dist`), Qdrant (RAG), the Chromium headless shell, and the sandbox
  image.

## Inference engine

Built for `llama-server` in **router mode** (several models, several
slots), **vLLM** and **SGLang**: the type declared in `llama.engine` is
authoritative, and Elpis uses all of that engine's addresses and capabilities (see
[Declared inference engine](llm-engine.md#declared-inference-engine-llamaengine)). Other
OpenAI-compatible engines (TGI, Ollama, LM Studio) work as `generic` —
see [Inference targets](../architecture.md#inference-targets-and-providers).

> **Recommended minimum version**: a version that includes the GLM XML
> tool-call parser (look for `arg_key` / `arg_value` in `common/chat-auto-parser.h`).

> **Router and model loading.** Elpis loads a model only when a message is
> sent (or with the Load button). Its information reads
> (`/props`, `/slots`, `/metrics`) pass `autoload=false` and name only the
> loaded model. The KV gauge and the metrics require models started with
> `--metrics` (otherwise the server answers 501, and Elpis stops asking
> for 5 minutes).

> **`--jinja` is required for native tool calling.** Without this flag, the model
> cannot emit structured `tool_calls` and writes its calls as free-form
> text. Symptom: markup (`<tool_call>`, `<function=write_file>`) appears
> in the response bubble. The backend strips this markup at display time
> (`_strip_tool_call_markup`), so it no longer leaks visually, but tool calling
> **stays degraded**. Diagnosis: the log line `markup d'appel d'outil
> nettoyé du flux final` (tool-call markup stripped from the final stream) in the backend logs.

```bash
git clone https://github.com/ggml-org/llama.cpp && cd llama.cpp
cmake -B build                     # CPU
cmake -B build -DGGML_CUDA=ON      # CUDA
cmake --build build --config Release -j$(nproc)
```

## Office previews in the editor (optional)

docx and pptx files appear in the editor after conversion by LibreOffice
**on the host**, in a `bubblewrap` jail with no network and no host files.
PDFs need nothing, and xlsx files are streamed directly
(`apps/toolhost/src/office/xlsx.ts`): LibreOffice is used only for the
spreadsheet "Pages" view. A heavy document shows its first pages right
away, then the full document once the conversion finishes.

Install with `./install.sh --with-office`.

- Ubuntu 24.04 restricts unprivileged user namespaces
  (`kernel.apparmor_restrict_unprivileged_userns`): if `bwrap` is blocked,
  the installer adds the AppArmor profile `/etc/apparmor.d/elpis-bwrap`;
  otherwise the preview answers "Isolation unavailable".
- Settings: `config.json › office_preview` (`isolation` `auto`|`none`,
  `timeout_s`, `slots`, `max_mb`, `max_pages`, `xlsx_max_rows`, `cache_mb`…);
  admin switch "Office preview" (`features.office_preview`). Cache:
  `user_sandboxes/.office-cache` (pruned by maintenance).

## Git in a sandbox

The Git commands of the agent tools and of the editor's Git panel
run in the user's container, through the user's agent and under the user's UID:
whatever a repository makes run stays in the sandbox (hooks stay
disabled for these commands). The network operations Elpis starts
(`clone`, `fetch`, `pull`, `push`, `ls-remote`; `https` and `http`
only) go through the host relay, even with an isolated network profile:
one ticket per operation, only the operation's repository reachable,
the Git connector credential added by the host (never inside the sandbox),
the anti-SSRF guard redone on every request and, on an editor push, only the
refs that `git push` would update according to the repository configuration,
with no deletion, no unrequested forced update and no rewriting of an existing
tag (the assistant pushes only its own branch). A relay refusal is returned as a
409, with its reason; an upstream rejection (behind) as a 400. Credentials
entered: sent after an upstream 401 on discovery (`info/refs`); an
upstream that asks for them only on `POST` is not supported.

The relay listens on `user_sandboxes/.elpis-relay/<pid>.sock` (one socket per
app process), a folder mounted read-only in the containers: a connection
without a valid ticket is closed without relaying anything. During an
operation, any process in the sandbox can use the agent's local listener,
but only toward the ticket's repository, service and refs.

TLS certificates: the system store (`/etc/ssl`, `SSL_CERT_FILE`,
`SSL_CERT_DIR`), plus `GIT_SSL_CAINFO` / `GIT_SSL_CAPATH` if they are set
for the service. **No proxy**: the relay reaches the upstream directly
(`*_PROXY` variables are ignored). An upstream redirect is refused, with
the address to which to correct the remote URL. An `http://` remote goes
in clear text, connector credential included: prefer `https://`.

Upgrading from a version where Git ran on the host: the service account's
Git configuration (`http.sslCAInfo` of `/etc/gitconfig`, `http.proxy`,
`http.extraHeader`) no longer applies to Git network access. Declare an internal CA
in the system store or with `GIT_SSL_CAINFO` in the service
environment.

Ubuntu ≥ 23.10 reserves user namespaces for programs that have an AppArmor
profile. If `bwrap` is blocked, the installer (unless `--skip-system`) adds
`/etc/apparmor.d/elpis-bwrap`. Trade-off: this profile applies to every account
on the machine that runs `bwrap`, and so reopens for that account the kernel surface that
the restriction reduces. Removing it (`apparmor_parser -R`, then deleting the
file) disables the Office previews jail.

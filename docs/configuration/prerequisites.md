# Prerequisites

- **System**: Debian 12/13 or Ubuntu 24.04 (amd64).
- **Docker**: the per-user sandbox (shell tools, terminal, editor)
  runs in a container.
- **An inference engine**: `llama-server` (llama.cpp) or any
  OpenAI-compatible server (vLLM, TGI, Ollama, LM Studio), or a remote provider
  (OpenAI-compatible connectors, Anthropic).
- **System packages**: those listed in
  [deploy/apt-prerequisites.txt](../../deploy/apt-prerequisites.txt) (a base set, plus one
  group per component), which `install.sh` installs with apt (sudo);
  `--no-apt` only checks them. apt commands:
  [operations.md](../operations/system-prerequisites.md#system-prerequisites-apt-packages).
- `install.sh` installs the rest: the Python venv and its dependencies, Node.js
  24 without npm in `node/` (core and browser service) and the core bundle
  (`apps/core/dist`), the Chromium headless shell, and the sandbox
  image.

## Inference engine

Built for `llama-server` in **router mode** (several models, several
slots), **vLLM** and **SGLang**: the type declared in `llama.engine` is
authoritative, and Elpis uses all of that engine's addresses and capabilities (see
[Declared inference engine](llm-engine.md#declared-inference-engine-llamaengine)). Other
OpenAI-compatible engines (TGI, Ollama, LM Studio) work as `generic` —
see [Inference targets](../llm.md#inference-targets-and-providers).

> **Recommended minimum version**: a version that includes the GLM XML
> tool-call parser (look for `arg_key` / `arg_value` in `common/chat-auto-parser.h`).

> **Router and model loading.** Elpis loads a model only when a message is
> sent (or with the Load button). Its information reads
> (`/props`, `/slots`, `/metrics`) pass `autoload=false` and name only the
> loaded model. The KV gauge and the metrics require models started with
> `--metrics` (otherwise the server answers 501, and Elpis stops asking
> for 5 minutes).

> **`--jinja` is required for native tool calling.** Without this flag, the model cannot emit structured
> `tool_calls` and writes its calls as free-form text: tool calling is degraded, and markup (`<tool_call>`,
> `<function=write_file>`) can show in the answer. Diagnosis: the line `tool-call markup in the final answer,
> not run` in the log of `main`.

```bash
git clone https://github.com/ggml-org/llama.cpp && cd llama.cpp
cmake -B build                     # CPU
cmake -B build -DGGML_CUDA=ON      # CUDA
cmake --build build --config Release -j$(nproc)
```

## Office previews in the editor

docx, pptx and xlsx files appear in the editor without any office suite: a
thread of the tool host draws their pages as a PDF (`reamkit`, called by
`packages/office/src/pdf/`), with no network access, and the grid of a
workbook is read as a stream (`apps/toolhost/src/office/xlsx.ts`). PDFs are
shown as they are. The "Pages" view of a workbook shows its first 25,000
cells; `office_export` refuses a workbook of over 100,000.

- Fonts: Carlito, Caladea and Liberation, as wide as those Office files name,
  DejaVu and Symbola for the signs; packages of the `fonts` group, which
  `./elpis doctor` checks. Without them the preview answers "Fonts not
  installed". Chinese, Japanese and Korean text is not
  drawn.
- Settings: `config.json › office_preview` (`max_mb` per format,
  `xlsx_max_rows`, `cache_mb`, `cache_user_mb`, `cache_ttl_days`); who gets it
  is the right "Office preview" ([Rights](rights.md)). Cache:
  `user_sandboxes/.office-cache` (pruned by maintenance).

## Network of a sandbox

The commands of a sandbox reach the network through a proxy that the tool host starts on its
own machine ([Network path](../sandbox.md#network-path)). Their connections leave from that
machine, which must reach the destinations itself and resolve their names (hosts file, DNS
servers, search domains). **No outgoing web proxy**: connections are direct (`*_PROXY`
variables are ignored).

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

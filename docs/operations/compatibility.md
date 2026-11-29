# Compatibility

| Component | Versions |
|---|---|
| System | Debian 12 and 13, Ubuntu 24.04 (amd64) |
| Python | 3.11 to 3.13 (tested in CI: 3.11 and 3.13) |
| Node.js (core and browser) | 24.x, 24.9 at least; installed by `install.sh` in `node/`, without npm (version and fingerprint from `deploy/node/node.env`) |
| Database | SQLite (default); the distribution's PostgreSQL — tested in CI: PostgreSQL 17 |
| Docker | distribution package (`docker.io`) |
| bubblewrap | distribution package, user namespaces allowed (`./elpis doctor`) |
| Inference | `llama-server` (llama.cpp, with `--jinja`), any OpenAI-compatible server, or a remote provider |

# RC4.1 — operator-only Docker test

Run from the checkout root with Node 22.11+, the installed workspace dependencies and a local Linux Docker engine (Docker Desktop on macOS or Docker Engine on Linux). Use the default local Unix socket context. The proxy does not run this launcher or receive Docker credentials. No changes to the root `.env` or running services are needed.

```sh
node --test tests/rc41.test.mjs
node scripts/rc41/run.mjs
```

The first command tests the contract with an in-memory MCP peer. Only the second command validates the [official server](https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem) and the Linux mounts. An offline test pass alone is insufficient.

## Build and isolation

- The launcher requires the reviewed Node digest, matching Dockerfile default and npm lock in this directory. Missing pins stop validation before pulling an image. The image embeds server version 2.6.0 with lifecycle scripts disabled. The three-file build context contains the Dockerfile and two npm descriptors. Network access is needed for pulling and installing dependencies.
- The fixed launcher creates a fresh local Docker volume named for a random revision. A disposable publisher writes only the four embedded synthetic strings to that volume. It uses UID 0 with all capabilities dropped for initial file creation, without networking or a writable root filesystem. No user paths, file imports, host mounts or real credentials are accepted.
- The server uses an immutable local image ID and `--read-only /data`. The runtime has a read-only root and volume, UID/GID 1000, no network, no TTY, no published ports, no added capabilities, no privilege escalation, no Docker log driver, one CPU, 256 MiB and 64 processes. Docker configuration is checked before starting. A separate probe checks mount flags, regular files and link counts under the same runtime restrictions.
- The client uses stdio with a 512 KiB frame limit and a 10-second timeout per request. It advertises no Roots. It checks the reviewed read-only tool inventory, invokes only `list_directory` and `read_text_file`, and compares the text and structured representations. File length and SHA-256 must match for UTF-8 accents, CRLF, an empty file and exactly 64 KiB. No document text is logged on success.
- A successful run ends with `RC4.1 PASS`. The ignored `.rc41/<revision>/` contains a read-only manifest and a result file with the negotiated protocol. These are test records, not active collections. The temporary server and volume are removed. The temporary Filesystem image is removed. The Node base and build cache remain local. If cleanup is interrupted, inspect resources with the printed run label before removing anything. Never prune unrelated resources.

## Scope

This test has no HTTP endpoint, public filesystem tools, persistent user data or proxy policy changes. The only supported input is the embedded synthetic set. Production provisioning, request validation, authorization and dashboard integration are separate release steps. Recheck both macOS and Linux before enabling any public access. A failing run must not trigger fallback to a writable server.

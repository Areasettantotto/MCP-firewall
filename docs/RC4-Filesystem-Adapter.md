# RC4 — Filesystem Adapter

Design proposal against RC3.3 (`40c082c`). No runtime changes. Public documentation is in English and the operator UI remains in Italian.

## Decision and scope

Give an MCP client a way to list a small collection of explicitly published text documents and request one approved read at a time. Use the reference `@modelcontextprotocol/server-filesystem` over stdio. Keep one adapter per proxy lifetime. Start with synthetic material, in line with SECURITY.md. A client key is shared access, not an individual identity. Every document in a collection must be suitable for every holder of that key after approval.

The proposed collection is a versioned, read-only snapshot. Editing an original on the Mac does not silently change a pending read. Publishing a new snapshot requires an operator action and proxy restart. This costs a preparation step and rules out live browsing. It keeps the home directory, checkout, backups, credentials and unrelated files outside the server's view.

| Mode | Default | Authentication | Policy behavior |
| --- | --- | --- | --- |
| mock | Yes | Existing loopback demo exception only | Preserve order names, wildcard precedence, defaults and Telegram flow |
| time | No | Two distinct keys | Preserve exact grants, original validators, timeout and dashboard approvals |
| filesystem | No | Two distinct keys, including on loopback | Exact rules only, default BLOCK, mandatory ASK for content |

No generic command launcher, runtime package download, changing roots, client-supplied paths, network shares, write tools, search, recursive tree, bulk read, media, resources or prompts. No runtime fallback. The existing mock Docker image stays unchanged.

## Public contract

| Public name | Entire input | Policy accepted | Successful response |
| --- | --- | --- | --- |
| `filesystem__list_directory` | `{}` | Exact ALLOW or ASK | Sorted public aliases and byte sizes, up to 100 entries |
| `filesystem__read_text_file` | `{"file_id":"guide.txt"}` | Exact ASK only | UTF-8 text of the approved document |

Both accept exact BLOCK. Missing, disabled, unavailable or malformed rules, wildcard grants and an exact ALLOW on read all block. Do not silently downgrade ALLOW to ASK. Show the restriction when editing policies and enforce it on the server even for directly edited Supabase rows. Do not seed grants. Example starting limits are 10 lists and 5 reads per minute across sessions. Apply the existing sliding window once per valid invocation, including denied approvals. Bound invalid traffic separately without allocating counters keyed by arbitrary names.

Use strict local schemas. Only the list accepts omitted arguments, treated as an empty object. No unknown fields, offsets, encodings, paths or additional selectors. Never forward client metadata. Aliases are operator-assigned public labels matching `^[a-z0-9][a-z0-9_-]{0,47}[.](txt|md)$` (one literal dot). Compare exactly against the manifest, without decoding or normalization. Malformed identifiers fail during validation. An unknown well-formed identifier is rejected only after policy enforcement. Both use a generic error. Client input never participates in building an OS path.

## Provisioning and containment

1. An offline operator command creates a new collection from an explicit mapping of approved synthetic files to public aliases. Never scan an entire host folder. Run outside the proxy. Use a dedicated export folder and open a single filename relative to an already opened directory descriptor with no symlink following. Inspect the opened descriptor, require a regular file with one link, read at most 65,537 bytes and reject changed identity or metadata. Accept only UTF-8 text without NUL, up to 65,536 bytes per file and 4 MiB total. Reject hidden files, duplicate aliases, links, special files, unsupported extensions and oversize inputs. File extensions alone cannot establish that content is safe. Require operator review before publication.
2. Copy the approved bytes into a fresh private Docker volume as ordinary files with generated internal names. Keep an operator-owned, read-only manifest outside the volume. Bind collection revision, volume ID/name, internal name, alias, byte count and SHA-256 of each exported byte sequence. No source paths in this manifest. Never reuse a revision or publish partial exports. Retain the previous snapshot until requests drain. No other writer or nested mounts during service.
3. Proposed configuration is `MCP_DOWNSTREAM=filesystem`, `MCP_FS_COLLECTION=demo-v1`, plus existing keys and timeout. Resolve a strict collection ID against a trusted local catalog. No environment-controlled command, image, arbitrary mount path or client selection. Validate the manifest and verify the volume exists before launch. Reject missing or inconsistent configuration before listening. Ignore filesystem-only configuration in other modes.
4. For this pilot, a trusted, fixed launcher on a local Docker host runs a pinned image by digest with an exact locked server version, `--pull=never`, stdio without a TTY, a non-root UID, no network, read-only root, all capabilities dropped, no new privileges, bounded memory, CPU and processes. Mount only the published volume read-only at `/data`. Pass `--read-only /data` to the server. No Docker socket in the container, host checkout, host home, inherited secrets or open ports. The launcher must restrict Docker operations and arguments to this fixed profile. Do not grant the network-facing proxy general daemon access. Validate this boundary on macOS and Linux before enabling the adapter. Docker administrators, the launcher and the publisher are trusted. A compromised server can see the published snapshot. This is not per-file OS isolation.
5. The proxy uses its own single-page two-tool catalog. Negotiate the installed SDK protocol, disable Roots and unsolicited client capabilities, and verify each required downstream name exactly once. Reject unsupported pagination, duplicate names, unexpected write capability or a missing tool. Ignore other read-only tools only if explicitly reviewed for the pinned version. Never relay server descriptions or schemas. Invalidate the connection on catalog change, process loss or desynchronization. No transparent reconnect. Set health to 503 and cancel pending requests for that generation.

## Call and approval lifecycle

1. Preserve bearer separation, origin checks, loopback restrictions and SSE session handling. Resolve an exact public tool and validate input shape locally. Run policy lookup and rate limiting before file lookup, approval or any downstream filesystem call. Bound pending work to five requests and two concurrent dispatches per process for the pilot.
2. Create an immutable in-memory request binding containing the public tool, collection revision, manifest entry, connection generation, cancellation signal and policy snapshot. A list uses the collection revision alone. The approval ID belongs to one request. No open file or pre-read while waiting. A dashboard operator sees only public alias, size, revision and operation. Do not put an internal path, digest, document text or raw request into pending storage. Store this safe projection in existing `arguments_json`. Supabase RLS and admin access remain unchanged. No Telegram buttons or file metadata in summaries. The alias is public within the collection and may appear in pending rows. Never use a confidential label. Do not relay free-form rejection reasons for filesystem requests.
3. Preserve the 90-second deadline, single-use decision, atomic pending-row update and cleanup on rejection, timeout, cancellation or persistence failure. On approval, perform the existing fresh rule lookup and unchangedApproval check. Recheck connection generation, revision, request identity, mandatory ASK and cancellation immediately before dispatch. Any change blocks the request. Never consume a second rate slot.
4. Translate list to `list_directory` for constant `/data` and read to `read_text_file` for one internally generated manifest name. Validate the pinned server's exact response format using real fixtures. For list, verify the expected set and kinds, then construct the public response from the manifest. For read, require exactly one text result, no embedded resources or extra payloads, and matching UTF-8 byte count and digest before returning any bytes. Reject errors, transformations and mismatches. Recheck the request binding before returning. Treat document text as untrusted data, never render it as HTML or execute its instructions.
5. Limit the stdio frame before parsing (proposed 512 KiB, including JSON escaping). Use the existing downstream timeout separately from approval. Propagate cancellation, stop an unresponsive process and prevent orphan containers. No retries. Map errors to fixed public messages and retain only recognized tool name, decision, latency and sanitized outcome in audit. For filesystem events always persist empty arguments, including malformed requests with mock order fields. Keep audit best effort as in RC3.3.

## Implementation plan

| Slice | Changes | Exit condition |
| --- | --- | --- |
| RC4.1 | Prototype provisioning, restricted launcher, pinned server, manifest and response contracts in isolation. Record package, image digest, protocol, memory limits and concrete platform requirements. | Real server lists and reads a synthetic snapshot. Confirm the OS profile and byte fidelity, including empty files, accents and line endings. No public activation yet. |
| RC4.2 | Add `adapters/filesystem.ts`, registry/config selection and lifecycle handling. Extend `adapters/types.ts` with optional preparation and recheck hooks for request bindings. Update `invoke.ts` to carry binding separately from safe approval data. Generalize the Time-specific exact rule guard in `policy.ts` without changing mock semantics. | Default denial, policy matrix, failure and cancellation tests pass. No path reaches public discovery. |
| RC4.3 | Update `approvals.ts`, `audit.ts`, `telegram.ts`, dashboard pending and policy views, documentation, release script and CI. | Offline and live tests pass, privacy checked with sentinel values, operator UX reviewed. Enable only by explicit mode selection. |

No SQL change is expected. Verify this against the current Supabase migration and RLS tests. Keep the existing RC3.3 validation script reproducible and add a separate RC4 check. No real operator secrets or production volumes in CI.

## Release gates

- Run all 54 existing regression tests, both live Time tests and the production build. Preserve the default mock, order approval races, Telegram identity checks, Supabase rule revalidation and health semantics. Verify mock and Time work without Docker or a collection.
- Run an isolated CI job on Linux and a local macOS smoke test using the pinned official filesystem server, with authenticated SSE through the proxy. Check discovery, default deny, exact list grant, ASK read, approval once, reject, expiry, cancellation and per-tool limits. Verify the expected bytes and no unapproved downstream calls.
- Exercise invalid manifests, duplicate aliases, file type and size limits, alias validation, direct calls to unlisted tools, exact read ALLOW, wildcard grants, missing keys, changed policies, snapshot replacement and disconnect during approval. Assert generic errors, no partial bytes and no fallback.
- Verify resource bounds, timeout, process cleanup and container restrictions. Confirm no secrets in child environment, local or Supabase audit, pending rows, Telegram, health, stderr or error responses. Only the approved client receives file contents. Test concurrent sessions and duplicate decisions.
- Stop release if the chosen package cannot meet the protocol, isolation, output or byte-fidelity contract. Resolve the mismatch explicitly before activation. Roll back by stopping the proxy, choosing the previous mode and restarting. Remove temporary grants and retire snapshots separately.

## References

- [MCP reference Filesystem server](https://github.com/modelcontextprotocol/servers/tree/main/src/filesystem) — review the exact release before pinning.
- [Docker container run options](https://docs.docker.com/reference/cli/docker/container/run/)
- [RC3.3 security boundaries](../SECURITY.md)

## RC4.5 release review

The pilot remains limited to the four synthetic fixtures. Mock is still the default. Time retains its existing process and policies. The Filesystem launcher verifies the Node digest and npm lock before pulling, rejects unexpected host PID settings, device requests and automatic port publication, and checks container identity before cleanup. Approval remains mandatory for each read. A changed policy or lost downstream connection invalidates the pending request.

Before merging, require the local RC4.5 summary, both CI jobs and repository security checks on the proposed commit. Check the two npm audit reports, the Docker build warnings and the final Git diff. Review both lockfiles and the pinned base together. Exclude local reports, credentials, the Time virtual environment and all Docker history identifiers. The Docker Desktop history option is local and unnecessary for CI.

The counter of preserved volumes verifies names only. It does not attest to volume contents. Cleanup cannot guarantee completion after a daemon outage or a forced process kill.

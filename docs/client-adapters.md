# Additional read-only client adapters

The monitor registry includes Codex, Claude Code, DeepSeek Harness, Antigravity, WorkBuddy, Kimi, ZCode and 千问办公. Projects and conversations remain independent from Todo. The visible client list, source rows and counts respect the selected date/project/status range. Clients with no recorded positive input, output or total usage are hidden; unknown peers inside a visible client remain unknown.

## Local formats

| Client | Read-only source | Usage and state |
| --- | --- | --- |
| DeepSeek Harness | `.dsh/sessions/<workspace>/<session>/session.v4.jsonl.zstd`, or corresponding plain v3/v4 JSONL | Independently framed zstd JSONL; `assistant/message` usage deduplicated by model-message ID. Input includes uncached, cache-read and cache-write counts. Explicit turn boundaries supply status. Events inherited before a branch's creation do not become new consumption. |
| WorkBuddy | `.workbuddy/projects/<workspace>/<session>.jsonl`, optional `workbuddy.db` | Raw provider prompt/completion counts preferred; normalized usage is a fallback. Model-message IDs deduplicate tool/message copies. Prompt cache details are already included in prompt input. Native titles/completion/error metadata are queried with SQLite read-only/query-only settings. `session_usage` context size/credits are not consumed tokens. |
| Kimi CLI | `.kimi/sessions/<workspace-hash>/<session>/wire.jsonl`, `kimi.json`, per-session `state.json` | `StatusUpdate.token_usage` is deduplicated within a turn/step/attempt. Input includes `input_other`, cache-read and cache-creation values. Wire turn/approval/interruption records supply state. Metadata supplies real directory identities instead of decoding a hash. |
| Kimi Work / v2 | Desktop `kimi-desktop/daimon-share/daimon/runtime/kimi-code/home`, with `sessions/<workspace>/<session>/agents/<agent>/wire.jsonl`, `projects.json` and `state.json` | Native `agent.message.appended` records supply assistant metadata usage. Context mirrors do not add another charge. Child-agent usage is merged under the parent conversation by message identity. A fork marker excludes inherited usage. Native turn outcomes supply done/error/interrupted state. |
| Antigravity / T3 Code | `.gemini/antigravity` and `.t3/userdata/providers/antigravity/<64-hex-profile>/antigravity-acp`, with `conversation_summaries.db` and `conversations/<id>.db` | Native summaries supply title, workspace URI, source timestamp and explicit idle/running/stopped state. Per-conversation `steps.metadata` / `gen_metadata.data` protobuf fields supply actual model usage, deduplicated through request aliases across steps, generations, retries and copied profiles. Input includes cache read/write; output includes reasoning/text subitems once. Summary-only or undated usage remains unknown/partial. Quota, credits and context size are never consumed tokens. |
| ZCode | `.zcode/cli/db/db.sqlite` and optional `.zcode/v2/tasks-index.sqlite` | Sessions and task metadata join by native ID. Model request rows, dated by request start, supply usage. Input already includes caches. Turn records supply status and execution history. Turn totals are not added to request totals. |
| 千问办公 | `%APPDATA%/QwenWorkCN/data/agents.db` and `.qwenworkcn/.harness/flash-cli/qwenwork/qwenwork.db` | Desktop tasks and projects join to the Flash engine by its explicit native session binding. Dated assistant message counters supply usage. Task state and engine completion records supply status. |

Root overrides: `DSH_HOME`, `WORKBUDDY_HOME`, `ANTIGRAVITY_HOME`, `ANTIGRAVITY_DATA_DIR` (comma-separated data directories or their conversations directories), `ORBIT_T3_HOME` (T3 root), `KIMI_SHARE_DIR` / `KIMI_HOME`, and `KIMI_WORK_HOME`. Codex and Claude overrides remain unchanged. Root paths are only for allowlisted transcript/catalog locations; credential, authentication and client-settings files are not collection sources. Symlinks are skipped. No hooks, task dispatch, chat input, approvals or client configuration writes were added.

ZCode uses `ZCODE_HOME` or `ZCODE_DATA_BASE_DIR` for an alternate data root. 千问办公 uses `ORBIT_QWENWORK_HOME` and `ORBIT_QWENWORK_DESKTOP_HOME` for alternate engine and desktop roots.

## Framing and daily usage

DSH appends multiple zstd frames. Node's synchronous decoder can return output for an incomplete frame, so the reader validates the complete standard frame boundary before accepting any of its text. An unfinished trailing frame is retried after the next write; valid frames are not repeatedly charged. Replaced/truncated logs reset their cached parser. Corrupt or excessive records retain partial-usage diagnostics.

Daily counters use the same UTC+8 date as existing monitoring. Each client's dated, deduplicated model usage supplies today's subtotal. Filtering a conversation by today's activity never substitutes its lifetime total for missing daily data.

Antigravity metadata is decoded with bounded protobuf parsing, without decoding prompt/tool payloads. Primary and retry usage share identity aliases. The earliest exact timestamp of duplicate request copies supplies the usage date; filesystem modification times only invalidate the read cache. Missing request IDs in overlapping tables retain a partial lower bound. SQLite reads use read-only/query-only transactions and cache fingerprints include the WAL. Empty setup/catalog sessions are omitted. A copied conversation retains unique requests in one row; inherited requests are charged only once across conversations.

The source footer uses each client's actual brand image, bundled locally. Codex has separate light/dark marks. Refresh cadence and the latest update time occupy one row. There are no runtime image downloads. See [asset provenance](../src/assets/agents/README.md).

## Evidence and validation

- DSH 0.2.2-rc.3 installed transcripts and WorkBuddy 5.9.3 installed transcripts/SQLite schema supplied the observed field layouts. The backend diagnostic reads actual local records but exports only counts, timing and aggregate usage. Test data is synthetic.
- Kimi Work 3.2.24 ships the `kimi-code-v2/kernel-bundle.mjs` source, including native workspace/session addressing and wire metadata/events. Those source declarations were inspected without executing bundle bootstrap code. The installed desktop has no local conversations for an end-to-end Kimi data probe; format behavior is checked with synthetic v1/v2 records.
- Antigravity 2.32.2's actual local SQLite schema and T3-managed per-conversation usage databases were inspected read-only. Usage field mappings were cross-checked against T3 Code's public reader. The current local probe found four nonempty managed conversations across three workspaces. Prior REA inspection covered selected `package.json` and `dist/storage.js` only; no full native semantic analysis or UI acceptance is claimed.
- Kimi's selected full desktop-ASAR REA analysis hit a native-member integrity discrepancy; a record-and-continue attempt reached its analysis time limit. It is not claimed as complete semantic analysis. Useful implementation evidence instead comes from the shipped readable kernel source and the official CLI format declarations below. No MCP/client configuration was repaired or changed.

Primary format references: [DSH source repository](https://github.com/deepseek-ai/deepseek-harness), [Kimi CLI wire persistence](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/wire/file.py), [Kimi wire messages](https://github.com/MoonshotAI/kimi-cli/blob/main/src/kimi_cli/wire/types.py), [Kimi token schema](https://github.com/MoonshotAI/kimi-cli/blob/main/packages/kosong/src/kosong/chat_provider/__init__.py), [Zstandard framing specification](https://github.com/facebook/zstd/blob/dev/doc/zstd_compression_format.md).

Antigravity format references: [T3 provider documentation](https://github.com/pingdotgg/t3code/blob/main/docs/user/providers-antigravity.md), [T3 usage reader](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/provider/Drivers/antigravityUsageReader.ts), [T3 session files](https://github.com/pingdotgg/t3code/blob/main/apps/server/src/provider/acp/AntigravitySessionFiles.ts).

ZCode uses the schema verified in ZCode 4.0.0.10870 and its [public usage design](https://github.com/zai-org/ZCode/blob/main/apps/zcode-cli/docs/design/v2/usage-observability.md). 千问办公 uses the schema observed in the installed QwenWorkCN 2.1.0 desktop client and local Flash engine.

The 0.4.1 checks, packaged-source integrity and read-only backend probe are recorded in `v13-t3-antigravity-checks.json`. Synthetic Antigravity fixtures also run under Electron's embedded Node runtime, without UI actions. Interactive acceptance remains with the user.

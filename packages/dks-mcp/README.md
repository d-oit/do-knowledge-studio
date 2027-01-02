# dks-mcp — Optional Read-Only MCP Server

`dks-mcp` is an **optional interoperability adapter**, not a required
interface. The standalone [`dks` CLI](../dks-cli/README.md) is the primary
executable interface for the same data; reach for `dks-mcp` only when your
agent host speaks MCP and cannot run the CLI.

It exposes an exported do-knowledge-studio OKF v0.2 bundle to MCP agent
clients (Claude Code, Cursor, Claude Desktop) over stdio. No network, no
writes, no live sync: point it at a bundle file and it serves what the export
contains. Decision record: [`plans/ADRs/050-mcp-bridge.md`](../../plans/ADRs/050-mcp-bridge.md).

## Install

```bash
pnpm install
pnpm --filter dks-mcp build
```

## Serve a bundle

```bash
node packages/dks-mcp/dist/cli.js serve ~/backups/do-knowledge-studio-okf-2026-11-05.zip
# or a directory of `.md` files:
node packages/dks-mcp/dist/cli.js serve ~/vault-export/
```

The bundle must be a studio OKF export (zip with an `okf-bundle/` prefix or a
plain directory): `index.md` declaring `okf_version 0.2.x`, one `.md` file per
concept, `log.md` ignored. Oversized, malformed, or version-incompatible input
exits non-zero and serves nothing (fail-closed).

## Supported clients and compatibility

No external consumer has reported an MCP-only requirement; the register and the
retention/deprecation decision are recorded in
[ADR 057](../../plans/ADRs/057-mcp-optional-adapter.md).

| Host | Configuration | Status |
| --- | --- | --- |
| MCP SDK client | `src/contract.test.ts` (official `Client`, in-memory transport) and `src/stdio-smoke.test.ts` (official `Client` over a spawned `dist/cli.js`) | Verified in CI — tools, results, error shapes, exit codes and the real stdio boundary |
| Claude Code | `claude mcp add` entry below | Documented; not run against a live host here |
| Claude Desktop | `claude_desktop_config.json` below | Documented; not run against a live host here |
| Cursor | stdio server entry, same command/args | Documented; not verified against a live host |

The verified compatibility evidence is the SDK contract test, the spawned-stdio
smoke test, and [`tests/mcp-cli-parity.test.ts`](../../tests/mcp-cli-parity.test.ts),
which proves the tools return the same concepts, ranking and graph results as the
shared `dks-core` services. The smoke test builds the package, launches the
published `dist/cli.js` binary as a child process, and asserts both the MCP
handshake and the fail-closed exits (missing argument, unreadable bundle) — so a
broken entrypoint cannot pass on the in-memory suite alone. A GUI host's own
handshake is still not exercised here: that run stays manual and is not claimed.

## Client configuration

Claude Code:

```bash
claude mcp add dks-mcp -- node /path/to/do-knowledge-studio/packages/dks-mcp/dist/cli.js serve /path/to/bundle.zip
```

Claude Desktop (`claude_desktop_config.json`):

```json
{
  "mcpServers": {
    "dks-mcp": {
      "command": "node",
      "args": ["/path/to/do-knowledge-studio/packages/dks-mcp/dist/cli.js", "serve", "/path/to/bundle.zip"]
    }
  }
}
```

## Tools

Core tools are read-only:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `search` | `query`, `limit?` (1–50, default 5) | Ranked concepts (shared BM25 engine: same ranking as the studio app and `dks` CLI) |
| `get_entity` | `ref` (id or unique name) | Content, sources, related ids, trust tier |
| `get_claims` | `ref`, `verifiedOnly?` | Claims with verification + source provenance |
| `neighborhood` | `ref` | One-hop outgoing/incoming related concepts |
| `find_path` | `from`, `to` | Shortest relation path between two concepts |
| `list_tags` | — | Tag census by usage count |

Opt-in bridge tools (set `DKS_MCP_BRIDGE=propose`; off by default, per ADR 054)
return append-only proposals for studio-side review and never write to the
bundle:

| Tool | Arguments | Returns |
| --- | --- | --- |
| `propose_claim` | `entityRef`, `statement`, `confidence?`, `source?` | Claim proposal (`requiresReview: true`) |
| `propose_entity` | `name`, `type?`, `description?`, `content?`, `tags?` | New-entity proposal |
| `propose_link` | `from`, `to`, `relation` | Relation proposal between two concepts |

Every propose_* result is one complete `dks.proposal-batch` document
(`schemaVersion: "1"`, validated by `dks-core`'s shared schema) plus the legacy
`kind` / `requiresReview` / `proposedAt` / `proposal` fields existing consumers
already read. Save the tool result verbatim as a local `.json` file and open it
in Studio with **Import proposals** (Synthesis inbox): the batch is previewed
with its bundle identity/digest, per-item source concept revision, and explicit
`Import` / `Skip` / `Refuse` outcomes before anything is stored. Adding a batch
to the review inbox still creates no entities, claims or links — each item needs
the normal per-item **Accept**, and an imported claim is `unverified` whatever
confidence or label the producer sent.

The import path reads ONE local JSON file: it never fetches a URL, never treats
an OKF bundle zip (or any other export) as a proposal batch, and never modifies
the file it read. Re-importing the same batch is idempotent: proposal ids are
content-addressed, so an existing Accept/Reject decision is kept and a batch
produced against a different bundle revision is reported, not merged.

Ambiguous names resolve to an error naming the candidate ids; every result
carries `trustTier` (`human-reviewed` only with a `human:` verifier, else
`machine-confirmed`/`unverified`) and source `resource`/`title` where the
bundle records them.

## Trust notes

- **Library content is untrusted data.** Results transport bundle text with
  provenance attached; agents must verify before acting on it. The server never
  executes, renders, or follows bundle content.
- **No writes.** There are no mutation tools; the server performs no filesystem
  writes at runtime. A proposal batch is data an agent may save; the bundle it
  was produced from is only read, and the digest in the envelope is a content
  identity (FNV-1a), not a signature.
- Bundle parsing mirrors `src/lib/okf/import.ts` semantics (reserved files,
  `[^id]` footnote join, trust derivation, `# Related` links) without
  importing app code. If the OKF export shape changes, update this reader and
  its fixtures together.

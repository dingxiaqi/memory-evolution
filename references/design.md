# Memory Evolution — Design Document

## Problem

OpenClaw memory is static: MEMORY.md grows unbounded or gets manually trimmed with no recovery mechanism.

## Solution: Decay + Rehydration

Memories auto-compress over time (70% retention per cycle) and restore detail on demand via session transcript search.

```
Session JSONL → archive to MEMORY.md (with sid) → decay over time → rehydrate on demand
```

## Architecture

| Layer | Component | Role |
|---|---|---|
| Raw | Session JSONL files | Full conversation history with session ID |
| Vector | LanceDB + BGE-M3 | Semantic index with metadata filter (session_id) |
| Active | MEMORY.md | Condensed entries with `<!-- m|sid:xxx|d:N|r:N -->` |
| Search | OpenClaw memory_search | Daily semantic recall from MEMORY.md |

## Memory Entry Format

```markdown
<!-- m|sid:<session_id>|d:<decay_level>|r:<recall_count> -->
### Title
Content at current detail level.
```

Fields:
- `sid`: Session ID (UUID) for rehydration lookup
- `d`: Decay level (0=full, 1=summary, 2=compressed)
- `r`: Recall count (times used; r>0 blocks decay)

## Parameters

| Parameter | Default | Description |
|---|---|---|
| decay_ratio | 0.7 | Keep 70% each cycle |
| min_chars | 80 | Minimum entry length |
| decay_interval_days | 14 | Days before next decay |
| max_decay_level | 4 | Stop after N decays |

## Decay Curve (300 char start)

| Level | Chars | Status |
|---|---|---|
| 0 | 300 | Full |
| 1 | 210 | Summary |
| 2 | 147 | Compressed |
| 3 | 103 | Further |
| 4 | 80 | Minimum, stop |

## Workflow

### Archive
1. Write to MEMORY.md with `d:0|r:0`
2. Run `index.mjs memory`

### Search & Rehydrate
1. memory_search hits a d>0 entry
2. If detail insufficient: `search.mjs "topic" --sid <sid>`
3. Use returned context to expand the entry
4. Update: d-1, r+1, write back

### Decay (cron)
1. `decay.mjs` scans MEMORY.md
2. Entries with r>0 are skipped
3. Others decay by 70% until min_chars

## Why BGE-M3 + LanceDB

- BGE-M3: 567M params, 1024 dims, strong Chinese, dense+sparse, 8K context
- LanceDB: Node.js native, metadata filter, zero-dependency, columnar storage
- OpenClaw memory_search lacks metadata filter (can't search by session_id)

## Risks

1. Decay may drop counter-intuitive info → sentence scoring prioritizes key sentences
2. LLM rehydration may hallucinate → spot-check rehydrated content
3. Session files grow → incremental indexing (skip already-indexed sessions)
4. LanceDB as new dependency → rebuildable from JSONL source data

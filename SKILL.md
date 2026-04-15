---
name: memory-evolution
description: Dynamic memory system with decay and rehydration. Memories auto-compress over time and restore detail on demand via session transcript search. Use when archiving memories to MEMORY.md, when searching for detailed context from past sessions, when running memory decay consolidation, or when rehydrating compressed memories back to higher detail. Triggers on memory operations, archiving, recall, memory search, session lookup, or memory maintenance.
---

# Memory Evolution

Memories decay over time and rehydrate on demand. This keeps MEMORY.md lean while preserving full detail in indexed session transcripts.

## Memory Format

Every entry in MEMORY.md must include metadata:

```markdown
<!-- m|sid:<session_id>|d:<decay_level>|r:<recall_count> -->
### Title
Content at current detail level.
```

- `sid`: Session ID (full UUID) for rehydration lookup
- `d`: Decay level (0=full, 1=summary, 2=compressed)
- `r`: Recall count (times this entry was used in answers)

## Scripts

All scripts live in `scripts/` relative to this skill directory.

### Indexing

```bash
node scripts/index.mjs all        # Index MEMORY.md + sessions
node scripts/index.mjs memory     # MEMORY.md entries only
node scripts/index.mjs sessions   # Session transcripts only
```

Run after: first setup, significant memory changes, new session files.

### Searching

```bash
node scripts/search.mjs "query"                    # Search all
node scripts/search.mjs "query" --sid <session_id> # Search within session
node scripts/search.mjs "query" --source memory    # MEMORY.md only
node scripts/search.mjs "query" --json             # JSON output
```

### Decay (consolidation)

```bash
node scripts/decay.mjs              # Dry run
node scripts/decay.mjs --apply      # Apply decay
node scripts/decay.mjs --apply --days 14  # Custom interval
```

Config: `DECAY_RATIO=0.7`, `MIN_CHARS=80`, `DECAY_DAYS=14`.

### Rehydration

```bash
node scripts/rehydrate.mjs --sid <session_id> --topic "topic"
```

Returns context from session transcripts for the agent to expand the memory entry.

## Workflows

### Migrating existing MEMORY.md entries

If MEMORY.md entries lack metadata, add `<!-- m|sid:<session_id>|d:0|r:0 -->` before each section. Use the current session ID (from session file name in `~/.openclaw/agents/main/sessions/`). All entries start at d:0, r:0.

### Archiving a new memory

1. Write entry to MEMORY.md with `<!-- m|sid:<current_session_id>|d:0|r:0 -->`
2. Run `node scripts/index.mjs memory` to update index

### Updating recall count

When a memory entry is used to answer a question, increment r: if entry has `r:0` set to `r:1`, if `r:1` set to `r:2`, etc. Update directly in MEMORY.md.

### Answering from memory

1. Use `memory_search` for quick recall from MEMORY.md
2. If entry has `d > 0` and detail is insufficient:
   - Run `search.mjs` with topic + session_id from the entry
   - Use returned context to expand the answer
   - Update the MEMORY.md entry: `d-1`, `r+1`

### Decay run (cron task)

1. Run `node scripts/decay.mjs` (dry run) to preview
2. Run `node scripts/decay.mjs --apply` to execute
3. Entries with `r > 0` are skipped (recently used)
4. Entries at `min_chars` are skipped (already at minimum)

## Parameters

| Parameter | Default | Description |
|---|---|---|
| `DECAY_RATIO` | 0.7 | Keep 70% of content each decay |
| `MIN_CHARS` | 80 | Minimum characters per entry |
| `DECAY_DAYS` | 14 | Days without recall before decay |
| `OLLAMA_URL` | localhost:11434 | Ollama API endpoint |
| `EMBED_MODEL` | bge-m3 | Embedding model name |

## Dependencies

- **Ollama** with `bge-m3` model (`ollama pull bge-m3`)
- **@lancedb/lance** (npm install in skill directory)

# memory-evolution

OpenClaw skill for dynamic memory management with decay and rehydration.

Memories auto-compress over time (70% retention per cycle) and restore detail on demand via session transcript search. Keeps your MEMORY.md lean while preserving full detail in indexed session transcripts.

## How It Works

```
Session JSONL → archive to MEMORY.md (with session ID) → decay over time → rehydrate on demand
```

- **Decay**: Unused memories compress to 70% of their current size every 14 days (configurable)
- **Rehydration**: When a compressed memory is needed, search the original session transcript to restore detail
- **Minimum floor**: Memories never compress below 80 characters (configurable)

## Requirements

- [OpenClaw](https://github.com/openclaw/openclaw)
- [Ollama](https://ollama.com) with `bge-m3` model
- Node.js 18+

## Installation

```bash
# 1. Pull the embedding model
ollama pull bge-m3

# 2. Clone into your OpenClaw skills directory
git clone https://github.com/your-username/memory-evolution.git ~/.openclaw/workspace/skills/memory-evolution

# 3. Install dependencies
cd ~/.openclaw/workspace/skills/memory-evolution
npm install

# 4. Register in OpenClaw config (openclaw.json)
# Add to top level:
# "skills": { "load": { "extraDirs": ["~/.openclaw/workspace/skills"] } }

# 5. Restart OpenClaw
openclaw gateway restart
```

## Memory Format

Every entry in MEMORY.md must include metadata:

```markdown
<!-- m|sid:<session_id>|d:<decay_level>|r:<recall_count> -->
### Title
Content at current detail level.
```

- `sid`: Session ID (UUID) for rehydration lookup
- `d`: Decay level (0=full, 1=summary, 2=compressed)
- `r`: Recall count (times used; r>0 blocks decay)

## Scripts

### Index

```bash
node scripts/index.mjs all        # Index MEMORY.md + sessions
node scripts/index.mjs memory     # MEMORY.md entries only
node scripts/index.mjs sessions   # Session transcripts only
```

### Search

```bash
node scripts/search.mjs "query"                    # Search all
node scripts/search.mjs "query" --sid <session_id> # Search within session
node scripts/search.mjs "query" --source memory    # MEMORY.md only
node scripts/search.mjs "query" --json             # JSON output
```

### Decay

```bash
node scripts/decay.mjs              # Dry run
node scripts/decay.mjs --apply      # Apply decay
node scripts/decay.mjs --apply --days 14  # Custom interval
```

### Rehydrate

```bash
node scripts/rehydrate.mjs --sid <session_id> --topic "topic"
```

## Configuration

| Env Variable | Default | Description |
|---|---|---|
| `DECAY_RATIO` | 0.7 | Keep 70% of content each decay |
| `MIN_CHARS` | 80 | Minimum characters per entry |
| `DECAY_DAYS` | 14 | Days without recall before decay |
| `OLLAMA_URL` | localhost:11434 | Ollama API endpoint |
| `EMBED_MODEL` | bge-m3 | Embedding model name |
| `MEMORY_EVOLUTION_DB` | ~/.openclaw/memory-evolution/lancedb | LanceDB path |
| `WORKSPACE` | ~/.openclaw/workspace | OpenClaw workspace path |

## Architecture

| Layer | Component | Role |
|---|---|---|
| Raw | Session JSONL files | Full conversation history |
| Vector | LanceDB + BGE-M3 | Semantic index with metadata filter |
| Active | MEMORY.md | Condensed entries with metadata |
| Search | OpenClaw memory_search | Daily semantic recall |

## License

MIT

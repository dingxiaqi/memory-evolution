#!/usr/bin/env node
/**
 * memory-evolution: rehydrate.mjs
 * Rehydrate a decayed memory entry by searching session transcripts.
 * 
 * Usage:
 *   node rehydrate.mjs --sid <session_id> --topic "topic"
 *   node rehydrate.mjs --sid <session_id> --topic "topic" --apply
 */

import * as lancedb from "@lancedb/lancedb";
import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, join } from "path";

const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const EMBED_MODEL = process.env.EMBED_MODEL || "bge-m3";
const DB_PATH = process.env.MEMORY_EVOLUTION_DB || resolve(
  process.env.HOME || process.env.USERPROFILE,
  ".openclaw/memory-evolution/lancedb"
);
const WORKSPACE = process.env.WORKSPACE || resolve(
  process.env.HOME || process.env.USERPROFILE,
  ".openclaw/workspace"
);
const MEMORY_FILE = join(WORKSPACE, "MEMORY.md");

async function embed(text) {
  const resp = await fetch(`${OLLAMA_URL}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: [text] }),
  });
  if (!resp.ok) throw new Error(`Ollama embed failed: ${resp.status}`);
  const data = await resp.json();
  return data.embeddings[0];
}

function parseArgs() {
  const args = process.argv.slice(2);
  const result = { sid: null, topic: "", apply: false, limit: 5 };
  
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--sid" && args[i + 1]) { result.sid = args[++i]; }
    else if (args[i] === "--topic" && args[i + 1]) { result.topic = args[++i]; }
    else if (args[i] === "--apply") { result.apply = true; }
    else if (args[i] === "--limit" && args[i + 1]) { result.limit = parseInt(args[++i]); }
  }
  
  return result;
}

async function main() {
  const { sid, topic, apply, limit } = parseArgs();

  if (!sid || !topic) {
    console.error("Usage: node rehydrate.mjs --sid <session_id> --topic \"topic\" [--apply] [--limit N]");
    process.exit(1);
  }

  const db = await lancedb.connect(DB_PATH);
  const tableNames = await db.tableNames();
  
  if (!tableNames.includes("memories")) {
    console.log("[rehydrate] No memories indexed. Run index.mjs first.");
    return;
  }

  const table = await db.openTable("memories");
  const queryVector = await embed(topic);

  // Search within the specific session
  const results = await table
    .search(queryVector)
    .where(`session_id = '${sid}'`)
    .limit(limit)
    .toArray();

  if (results.length === 0) {
    console.log(`[rehydrate] No results found for session ${sid.slice(0, 8)}... with topic "${topic}"`);
    console.log("[rehydrate] Try running index.mjs to ensure sessions are indexed.");
    return;
  }

  // Collect relevant context
  const context = results
    .map((r) => r.text)
    .join("\n\n---\n\n");

  console.log(`[rehydrate] Found ${results.length} relevant chunks from session ${sid.slice(0, 8)}...`);
  console.log(`\n=== Context for rehydration ===\n`);
  console.log(context.slice(0, 2000));
  if (context.length > 2000) {
    console.log(`\n... (${context.length - 2000} more chars)`);
  }

  // Output as JSON for the agent to use in rehydration
  console.log(`\n=== JSON Output ===\n`);
  console.log(JSON.stringify({
    session_id: sid,
    topic,
    chunks_found: results.length,
    context,
    sources: results.map((r) => ({
      file: r.file,
      chunk_index: r.chunk_index,
      score: r._distance,
    })),
  }, null, 2));
}

main().catch((err) => {
  console.error("[rehydrate] Error:", err.message);
  process.exit(1);
});

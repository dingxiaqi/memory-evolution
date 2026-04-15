#!/usr/bin/env node
/**
 * memory-evolution: search.mjs
 * Search memories with optional session_id filter.
 * 
 * Usage:
 *   node search.mjs "query"                     # Search all memories
 *   node search.mjs "query" --sid 9c919439      # Search within a session
 *   node search.mjs "query" --source memory      # Search only MEMORY.md entries
 *   node search.mjs "query" --limit 10           # Limit results
 *   node search.mjs "query" --json               # Output as JSON
 */

import * as lancedb from "@lancedb/lancedb";
import { resolve } from "path";

const OLLAMA_URL = process.env.OLLAMA_URL || "http://localhost:11434";
const EMBED_MODEL = process.env.EMBED_MODEL || "bge-m3";
const DB_PATH = process.env.MEMORY_EVOLUTION_DB || resolve(
  process.env.HOME || process.env.USERPROFILE,
  ".openclaw/memory-evolution/lancedb"
);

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
  const result = { query: "", sid: null, source: null, limit: 5, json: false };
  
  let i = 0;
  while (i < args.length) {
    if (args[i] === "--sid" && args[i + 1]) {
      result.sid = args[i + 1];
      i += 2;
    } else if (args[i] === "--source" && args[i + 1]) {
      result.source = args[i + 1];
      i += 2;
    } else if (args[i] === "--limit" && args[i + 1]) {
      result.limit = parseInt(args[i + 1]);
      i += 2;
    } else if (args[i] === "--json") {
      result.json = true;
      i += 1;
    } else if (!result.query) {
      result.query = args[i];
      i += 1;
    } else {
      result.query += " " + args[i];
      i += 1;
    }
  }
  
  return result;
}

async function main() {
  const { query, sid, source, limit, json } = parseArgs();
  
  if (!query) {
    console.error("Usage: node search.mjs \"query\" [--sid session_id] [--source memory|session] [--limit N] [--json]");
    process.exit(1);
  }

  const db = await lancedb.connect(DB_PATH);
  const tableNames = await db.tableNames();
  
  if (!tableNames.includes("memories")) {
    console.log(json ? "[]" : "No memories indexed yet. Run index.mjs first.");
    return;
  }

  const table = await db.openTable("memories");
  const queryVector = await embed(query);

  // Build query
  let q = table.search(queryVector).limit(limit);

  // Apply filters
  const conditions = [];
  if (sid) conditions.push(`session_id = '${sid}'`);
  if (source) conditions.push(`source = '${source}'`);
  
  if (conditions.length > 0) {
    q = q.where(conditions.join(" AND "));
  }

  const results = await q.toArray();

  if (json) {
    // Output clean JSON for programmatic use
    const output = results.map((r) => ({
      text: r.text,
      session_id: r.session_id,
      source: r.source,
      decay_level: r.decay_level,
      recall_count: r.recall_count,
      file: r.file,
      score: r._distance,
    }));
    console.log(JSON.stringify(output, null, 2));
  } else {
    // Human-readable output
    if (results.length === 0) {
      console.log("No results found.");
      return;
    }

    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      const preview = r.text.length > 200 ? r.text.slice(0, 200) + "..." : r.text;
      console.log(`\n--- Result ${i + 1} ---`);
      console.log(`Source: ${r.source} | Session: ${r.session_id.slice(0, 8)}... | Decay: ${r.decay_level} | Recalls: ${r.recall_count}`);
      console.log(`File: ${r.file}`);
      console.log(preview);
    }
  }
}

main().catch((err) => {
  console.error("[memory-evolution] Search error:", err.message);
  process.exit(1);
});

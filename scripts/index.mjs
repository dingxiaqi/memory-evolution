#!/usr/bin/env node
/**
 * memory-evolution: index.mjs
 * Index MEMORY.md entries and session transcripts into LanceDB.
 * 
 * Usage:
 *   node index.mjs memory    # Index MEMORY.md entries only
 *   node index.mjs sessions  # Index session transcripts only
 *   node index.mjs all       # Index everything
 */

import * as lancedb from "@lancedb/lancedb";
import { readFileSync, readdirSync, existsSync } from "fs";
import { resolve, join, basename } from "path";

// === Config ===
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
const SESSIONS_DIR = resolve(
  process.env.HOME || process.env.USERPROFILE,
  ".openclaw/agents/main/sessions"
);
const MEMORY_FILE = join(WORKSPACE, "MEMORY.md");

// === Ollama Embedding ===
async function embed(texts) {
  const resp = await fetch(`${OLLAMA_URL}/api/embed`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: EMBED_MODEL, input: texts }),
  });
  if (!resp.ok) throw new Error(`Ollama embed failed: ${resp.status} ${await resp.text()}`);
  const data = await resp.json();
  return data.embeddings;
}

// === Parse MEMORY.md into entries ===
function parseMemoryFile(filePath) {
  if (!existsSync(filePath)) return [];
  const content = readFileSync(filePath, "utf-8");
  const entries = [];

  // Match entries with metadata: <!-- m|sid:xxx|d:N|r:N -->
  const metaRegex = /<!--\s*m\|sid:([a-f0-9-]+)\|d:(\d+)\|r:(\d+)\s*-->/g;
  let match;
  const matches = [];

  while ((match = metaRegex.exec(content)) !== null) {
    matches.push({
      sid: match[1],
      decayLevel: parseInt(match[2]),
      recallCount: parseInt(match[3]),
      index: match.index,
    });
  }

  for (let i = 0; i < matches.length; i++) {
    const m = matches[i];
    const nextIndex = i + 1 < matches.length ? matches[i + 1].index : content.length;
    const block = content.substring(m.index, nextIndex).trim();

    // Extract text after the meta comment
    const textStart = content.indexOf("\n", m.index) + 1;
    const text = content.substring(textStart, nextIndex).trim();

    if (text.length > 0) {
      entries.push({
        text,
        session_id: m.sid,
        source: "memory",
        decay_level: m.decayLevel,
        recall_count: m.recallCount,
        file: "MEMORY.md",
      });
    }
  }

  return entries;
}

// === Parse session JSONL into chunks ===
function parseSessionFile(filePath) {
  const content = readFileSync(filePath, "utf-8");
  const sessionId = basename(filePath, ".jsonl");
  const lines = content.split("\n").filter(Boolean);
  const chunks = [];
  let currentMessages = [];
  let chunkIndex = 0;

  for (const line of lines) {
    try {
      const entry = JSON.parse(line);
      if (entry.type === "message" && entry.message) {
        const role = entry.message.role;
        const parts = entry.message.content || [];
        const text = parts
          .filter((p) => p.type === "text")
          .map((p) => p.text)
          .join("\n");

        if (text.length > 20) {
          currentMessages.push({ role, text });
        }
      }
    } catch {
      // Skip malformed lines
    }

    // Chunk every 10 messages to keep embeddings meaningful
    if (currentMessages.length >= 10) {
      const chunkText = currentMessages
        .map((m) => `[${m.role}] ${m.text}`)
        .join("\n\n");

      chunks.push({
        text: chunkText,
        session_id: sessionId,
        source: "session",
        decay_level: 0,
        recall_count: 0,
        file: basename(filePath),
        chunk_index: chunkIndex++,
      });
      currentMessages = [];
    }
  }

  // Remaining messages
  if (currentMessages.length > 0) {
    const chunkText = currentMessages
      .map((m) => `[${m.role}] ${m.text}`)
      .join("\n\n");

    chunks.push({
      text: chunkText,
      session_id: sessionId,
      source: "session",
      decay_level: 0,
      recall_count: 0,
      file: basename(filePath),
      chunk_index: chunkIndex++,
    });
  }

  return chunks;
}

// === Main ===
async function main() {
  const mode = process.argv[2] || "all";
  console.log(`[memory-evolution] Indexing mode: ${mode}`);
  console.log(`[memory-evolution] DB path: ${DB_PATH}`);

  const db = await lancedb.connect(DB_PATH);

  // Check if table exists
  const tableNames = await db.tableNames();
  let table;

  if (tableNames.includes("memories")) {
    table = await db.openTable("memories");
  } else {
    // Create table with a dummy record to define schema
    console.log("[memory-evolution] Creating new table...");
    const dummyEmbedding = await embed(["initialization"]);
    table = await db.createTable("memories", [
      {
        vector: dummyEmbedding[0],
        text: "__init__",
        session_id: "init",
        source: "init",
        decay_level: 0,
        recall_count: 0,
        file: "init",
        chunk_index: 0,
      },
    ]);
    // Delete the dummy record
    await table.delete("text = '__init__'");
  }

  let totalIndexed = 0;

  // Index MEMORY.md
  if (mode === "memory" || mode === "all") {
    if (existsSync(MEMORY_FILE)) {
      console.log("[memory-evolution] Indexing MEMORY.md...");
      const entries = parseMemoryFile(MEMORY_FILE);
      console.log(`[memory-evolution] Found ${entries.length} memory entries`);

      if (entries.length > 0) {
        const texts = entries.map((e) => e.text);
        const embeddings = await embed(texts);

        const records = entries.map((e, i) => ({
          vector: embeddings[i],
          ...e,
          chunk_index: 0,
        }));

        await table.add(records);
        totalIndexed += records.length;
        console.log(`[memory-evolution] Indexed ${records.length} memory entries`);
      }
    } else {
      console.log("[memory-evolution] MEMORY.md not found, skipping");
    }
  }

  // Index sessions
  if (mode === "sessions" || mode === "all") {
    if (existsSync(SESSIONS_DIR)) {
      const sessionFiles = readdirSync(SESSIONS_DIR)
        .filter((f) => f.endsWith(".jsonl"))
        .map((f) => join(SESSIONS_DIR, f));

      console.log(`[memory-evolution] Found ${sessionFiles.length} session files`);

      for (const sf of sessionFiles) {
        const sessionId = basename(sf, ".jsonl");
        // Check if already indexed (simple check: any records with this session_id from source=session)
        const existing = await table
          .query()
          .where(`session_id = '${sessionId}' AND source = 'session'`)
          .limit(1)
          .toArray();

        if (existing.length > 0) {
          console.log(`[memory-evolution] Session ${sessionId.slice(0, 8)}... already indexed, skipping`);
          continue;
        }

        console.log(`[memory-evolution] Indexing session ${sessionId.slice(0, 8)}...`);
        const chunks = parseSessionFile(sf);
        console.log(`[memory-evolution]   ${chunks.length} chunks`);

        if (chunks.length > 0) {
          // Batch embed to avoid overwhelming ollama
          const batchSize = 20;
          for (let b = 0; b < chunks.length; b += batchSize) {
            const batch = chunks.slice(b, b + batchSize);
            const texts = batch.map((c) => c.text);
            const embeddings = await embed(texts);

            const records = batch.map((c, i) => ({
              vector: embeddings[i],
              ...c,
            }));

            await table.add(records);
            totalIndexed += records.length;
          }
        }
      }
    } else {
      console.log("[memory-evolution] Sessions directory not found, skipping");
    }
  }

  console.log(`[memory-evolution] Done. Total indexed: ${totalIndexed}`);
}

main().catch((err) => {
  console.error("[memory-evolution] Error:", err.message);
  process.exit(1);
});

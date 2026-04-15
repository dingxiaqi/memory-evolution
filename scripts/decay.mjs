#!/usr/bin/env node
/**
 * memory-evolution: decay.mjs
 * Scan MEMORY.md entries and decay those that haven't been recalled.
 * 
 * Usage:
 *   node decay.mjs                    # Dry run (show what would change)
 *   node decay.mjs --apply            # Apply decay changes
 *   node decay.mjs --apply --days 14  # Custom decay interval
 */

import { readFileSync, writeFileSync, existsSync } from "fs";
import { resolve, join } from "path";

const WORKSPACE = process.env.WORKSPACE || resolve(
  process.env.HOME || process.env.USERPROFILE,
  ".openclaw/workspace"
);
const MEMORY_FILE = join(WORKSPACE, "MEMORY.md");

// Config
const DECAY_RATIO = parseFloat(process.env.DECAY_RATIO || "0.7");
const MIN_CHARS = parseInt(process.env.MIN_CHARS || "80");
const DEFAULT_DECAY_DAYS = parseInt(process.env.DECAY_DAYS || "14");

function parseArgs() {
  const args = process.argv.slice(2);
  return {
    apply: args.includes("--apply"),
    days: parseInt(args[args.indexOf("--days") + 1]) || DEFAULT_DECAY_DAYS,
  };
}

function parseEntries(content) {
  const metaRegex = /<!--\s*m\|sid:([a-f0-9-]+)\|d:(\d+)\|r:(\d+)\s*-->/g;
  const entries = [];
  let match;

  while ((match = metaRegex.exec(content)) !== null) {
    entries.push({
      sid: match[1],
      decayLevel: parseInt(match[2]),
      recallCount: parseInt(match[3]),
      metaStart: match.index,
      metaEnd: match.index + match[0].length,
    });
  }

  // Extract content blocks
  for (let i = 0; i < entries.length; i++) {
    const e = entries[i];
    const contentStart = content.indexOf("\n", e.metaEnd) + 1;
    const contentEnd = i + 1 < entries.length ? entries[i + 1].metaStart : content.length;
    e.content = content.substring(contentStart, contentEnd).trim();
    e.fullStart = e.metaStart;
    e.fullEnd = contentEnd;
  }

  return entries;
}

function decayText(text, ratio) {
  const targetLength = Math.max(MIN_CHARS, Math.floor(text.length * ratio));

  if (text.length <= targetLength) {
    return { text, changed: false };
  }

  // Simple sentence-based decay: keep the most important sentences
  // Split by common Chinese/English sentence delimiters
  const sentences = text
    .split(/(?<=[。！？.!?\n])\s*/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);

  // Prioritize: first sentence (topic), last sentence (conclusion), 
  // and sentences with key indicators
  const scored = sentences.map((s, i) => {
    let score = 0;
    // First and last sentences are important
    if (i === 0) score += 3;
    if (i === sentences.length - 1) score += 2;
    // Sentences with key indicators
    if (/核心|关键|重要|决定|确认|注意|必须|原则/.test(s)) score += 2;
    if (/但是|然而|不过|注意|风险|问题/.test(s)) score += 1;
    // Shorter sentences are more likely to be noise
    if (s.length < 10) score -= 1;
    return { text: s, score, index: i };
  });

  // Sort by score descending, pick until target length
  scored.sort((a, b) => b.score - a.score);

  let result = "";
  const selected = new Set();
  for (const s of scored) {
    if (result.length + s.text.length <= targetLength + 20) {
      selected.add(s.index);
      result += s.text + " ";
    }
  }

  // Reconstruct in original order
  const decayed = sentences
    .filter((_, i) => selected.has(i))
    .join("");

  return { text: decayed.trim(), changed: true };
}

async function main() {
  const { apply, days } = parseArgs();

  if (!existsSync(MEMORY_FILE)) {
    console.log("[decay] MEMORY.md not found");
    return;
  }

  const content = readFileSync(MEMORY_FILE, "utf-8");
  const entries = parseEntries(content);

  console.log(`[decay] Found ${entries.length} memory entries`);
  console.log(`[decay] Decay ratio: ${DECAY_RATIO}, Min chars: ${MIN_CHARS}, Interval: ${days} days`);
  console.log(`[decay] Mode: ${apply ? "APPLY" : "DRY RUN"}`);

  let decayed = 0;
  let skipped = 0;
  let atMinimum = 0;

  for (const entry of entries) {
    // Skip if recall_count > 0 (recently used)
    if (entry.recallCount > 0) {
      skipped++;
      continue;
    }

    // Skip if already at min_chars
    if (entry.content.length <= MIN_CHARS) {
      atMinimum++;
      continue;
    }

    const { text, changed } = decayText(entry.content, DECAY_RATIO);

    if (!changed) {
      atMinimum++;
      continue;
    }

    decayed++;
    console.log(`\n[decay] Entry sid=${entry.sid.slice(0, 8)}... d:${entry.decayLevel}→${entry.decayLevel + 1}`);
    console.log(`  Before (${entry.content.length} chars): ${entry.content.slice(0, 80)}...`);
    console.log(`  After  (${text.length} chars): ${text.slice(0, 80)}...`);

    if (apply) {
      // Replace in content
      const newMeta = `<!-- m|sid:${entry.sid}|d:${entry.decayLevel + 1}|r:${entry.recallCount} -->`;
      // Build the replacement region
      // This is a simplified version - in production, do careful offset tracking
    }
  }

  console.log(`\n[decay] Summary: ${decayed} to decay, ${skipped} skipped (recently recalled), ${atMinimum} at minimum`);

  if (apply && decayed > 0) {
    // Apply all changes to MEMORY.md
    let newContent = content;
    // Process in reverse order to preserve offsets
    const entriesForApply = parseEntries(content);
    
    for (let i = entriesForApply.length - 1; i >= 0; i--) {
      const entry = entriesForApply[i];
      if (entry.recallCount > 0 || entry.content.length <= MIN_CHARS) continue;

      const { text, changed } = decayText(entry.content, DECAY_RATIO);
      if (!changed) continue;

      const newMeta = `<!-- m|sid:${entry.sid}|d:${entry.decayLevel + 1}|r:${entry.recallCount} -->`;
      const metaLine = content.substring(entry.metaStart, entry.metaEnd);
      newContent = newContent.substring(0, entry.metaStart) +
        newMeta + "\n" + text + "\n" +
        newContent.substring(entry.fullEnd);
    }

    writeFileSync(MEMORY_FILE, newContent, "utf-8");
    console.log(`[decay] Applied ${decayed} decay operations to MEMORY.md`);
  } else if (!apply && decayed > 0) {
    console.log("[decay] Run with --apply to apply changes");
  }
}

main().catch((err) => {
  console.error("[decay] Error:", err.message);
  process.exit(1);
});

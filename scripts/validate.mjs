#!/usr/bin/env node
/**
 * Fail-closed validator for hasaneyldrm/exercises-dataset.
 *
 * Verifies:
 *  - Zero legacy third-party media files, URLs, or attributions anywhere (including legacy/)
 *  - Zero em/en dashes across every text file in the repository (including legacy/)
 *  - Exact 1:1 parity across data/exercises.json, data/exercises.csv, videos/*.mp4, images/*.webp
 *  - MoveKit HTTPS origin on every exercise URL + required © MoveKit (https://movekit.com) attribution
 *  - 100% 13-language coverage (EN + 12 locales) with RTL flag on ar
 *  - All 1,324 text-only legacy/ records clean + verified bidirectional crosswalk consistency
 *  - Optional full ffprobe media audit (--probe-media): 640x360 20fps H.264 MP4s + 480x270 WebP posters + README previews
 *  - Zero files > 100 MB (GitHub hard limit)
 */

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROBE_MEDIA = process.argv.includes("--probe-media");
const ATTRIBUTION = "© MoveKit (https://movekit.com)";
const EXPECTED_LOCALES = ["pt-BR", "es", "de", "fr", "it", "tr", "pl", "ko", "ja", "hi", "ar", "zh-CN"];
const REQUIRED_FIELDS = [
  "id", "slug", "name", "aliases", "primaryMuscles", "secondaryMuscles",
  "equipment", "implementsNeeded", "movementPattern", "difficulty",
  "durationSeconds", "met", "mechanic", "forceType", "isUnilateral",
  "description", "instructions", "video", "image", "legacyIds", "url", "attribution",
];
const EXPECTED_CSV_HEADERS = [
  "id", "slug", "name", "aliases", "primaryMuscles", "secondaryMuscles",
  "equipment", "implementsNeeded", "movementPattern", "difficulty",
  "durationSeconds", "met", "mechanic", "forceType", "isUnilateral",
  "description", "video", "image", "legacyIds", "url", "attribution",
];
const VALID_MECHANICS = new Set(["compound", "isolation", null]);
const VALID_IMPLEMENTS = new Set([1, 2, null]);
const VALID_FORCE_TYPES = new Set(["push", "pull", "static", "hinge", "other"]);
const VALID_DIFFICULTIES = new Set(["beginner", "intermediate", "advanced"]);
const VALID_CONFIDENCE = new Set(["exact", "alias", "close"]);
const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const LEGACY_ID_RE = /^[0-9]{4}$/;
const CSV_FORMULA_PREFIX_RE = /^\s*[=+\-@\t\r]/;
const FORBIDDEN_LEGACY_VENDOR = new RegExp("gym" + "visual", "i");

const problems = [];
const fail = (msg) => problems.push(msg);

function resolveInsideRoot(relPath, label, requiredPrefix = "") {
  if (typeof relPath !== "string" || relPath.length === 0 || relPath.includes("\0") || relPath.includes("\\")) {
    fail(`${label}: invalid relative path "${relPath}"`);
    return null;
  }
  if (path.isAbsolute(relPath) || relPath.split("/").includes("..")) {
    fail(`${label}: path traversal not allowed ("${relPath}")`);
    return null;
  }
  const base = requiredPrefix ? path.resolve(ROOT, requiredPrefix) : ROOT;
  const resolved = path.resolve(ROOT, relPath);
  if (!resolved.startsWith(base + path.sep)) {
    fail(`${label}: path escapes allowed directory ("${relPath}")`);
    return null;
  }
  return resolved;
}

function inspectAnimatedWebp(buf, rel) {
  if (buf.length < 30 || buf.subarray(0, 4).toString("ascii") !== "RIFF" || buf.subarray(8, 12).toString("ascii") !== "WEBP") {
    fail(`${rel}: invalid WebP header`);
    return;
  }
  if (buf.subarray(12, 16).toString("ascii") !== "VP8X") {
    fail(`${rel}: expected extended VP8X animated WebP container`);
    return;
  }
  const flags = buf[20];
  if ((flags & 0x02) === 0) fail(`${rel}: missing VP8X animation flag`);
  const width = 1 + (buf[24] | (buf[25] << 8) | (buf[26] << 16));
  const height = 1 + (buf[27] | (buf[28] << 8) | (buf[29] << 16));
  if (width !== 480 || height !== 270) {
    fail(`${rel}: ${width}x${height} !== 480x270`);
  }
  let offset = 12;
  let hasAnim = false;
  let frameCount = 0;
  while (offset + 8 <= buf.length) {
    const fourcc = buf.subarray(offset, offset + 4).toString("ascii");
    const chunkSize = buf.readUInt32LE(offset + 4);
    if (fourcc === "ANIM") hasAnim = true;
    if (fourcc === "ANMF") frameCount += 1;
    offset += 8 + chunkSize + (chunkSize & 1);
  }
  if (!hasAnim || frameCount < 2) {
    fail(`${rel}: expected animated WebP with ANIM and >= 2 ANMF frames (hasAnim=${hasAnim}, frames=${frameCount})`);
  }
}

let totalBytes = 0;
let largestFile = { rel: "", bytes: 0 };

function parseCsv(text) {
  const rows = [];
  let row = [];
  let cell = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(cell);
      cell = "";
    } else if (ch === "\n") {
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else if (ch === "\r") {
      // Ignore CR in CRLF
    } else {
      cell += ch;
    }
  }
  if (inQuotes) fail("CSV ended inside an unclosed quoted field");
  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

function walk(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === ".git" || entry.name === "node_modules") continue;
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full);
    if (entry.isSymbolicLink()) {
      fail(`Symlink not permitted in repository: ${rel}`);
      continue;
    }
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    const size = statSync(full).size;
    totalBytes += size;
    if (size > largestFile.bytes) largestFile = { rel, bytes: size };
    if (size > 100 * 1024 * 1024) {
      fail(`File exceeds GitHub 100 MB hard cap: ${rel} (${(size / 1024 / 1024).toFixed(1)} MB)`);
    }
    if (/\.(?:gif|jpe?g)$/i.test(entry.name)) {
      fail(`Forbidden legacy media file remains: ${rel}`);
    }
    const isText = /\.(?:md|mjs|js|json|csv|html|css|txt|yml|yaml)$/i.test(entry.name) || entry.name === "LICENSE";
    if (isText) {
      const text = readFileSync(full, "utf8");
      if (FORBIDDEN_LEGACY_VENDOR.test(text)) {
        fail(`Legacy third-party media vendor reference found in ${rel}`);
      }
      if (/[\u2013\u2014]/.test(text)) {
        fail(`Em or en dash found in ${rel}`);
      }
    }
  }
}
walk(ROOT);

// 1. Required files
const requiredFiles = [
  "README.md",
  "LICENSE",
  "NOTICE.md",
  "index.html",
  "setup.html",
  "data/exercises.json",
  "data/exercises.csv",
  "data/exercises.schema.json",
  "data/taxonomies.json",
  "data/i18n/index.json",
  "legacy/exercises.json",
  "legacy/crosswalk.json",
  "legacy/README.md",
  "scripts/validate.mjs",
];
for (const rel of requiredFiles) {
  if (!existsSync(path.join(ROOT, rel))) fail(`Missing required file: ${rel}`);
}

// 2. Attribution & license presence in key docs
for (const rel of ["README.md", "LICENSE", "NOTICE.md", "index.html", "setup.html"]) {
  const full = path.join(ROOT, rel);
  if (!existsSync(full)) continue;
  const text = readFileSync(full, "utf8");
  if (!text.includes(ATTRIBUTION)) fail(`${rel} missing exact attribution string "${ATTRIBUTION}"`);
  if (!text.includes("https://movekit.com")) fail(`${rel} missing https://movekit.com link`);
}
if (existsSync(path.join(ROOT, "LICENSE"))) {
  const lic = readFileSync(path.join(ROOT, "LICENSE"), "utf8");
  for (const required of [
    "this file controls.",
    "MoveKit Media Evaluation License",
    "MoveKit Media Exception",
    "MIT LICENSE (APPLIES SOLELY TO ITEM 1 PATHS ABOVE)",
    "associated documentation and data files",
    "Article 4(3)",
    "https://movekit.com/license",
  ]) {
    if (!lic.includes(required)) fail(`LICENSE missing required clause text: "${required}"`);
  }
}

// 3. index.html and setup.html guardrails (including inline JS syntax & undeclared REPO_URL check)
for (const htmlRel of ["index.html", "setup.html"]) {
  const htmlPath = path.join(ROOT, htmlRel);
  if (!existsSync(htmlPath)) continue;
  const html = readFileSync(htmlPath, "utf8");
  const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/gi)];
  if (scripts.length === 0) fail(`${htmlRel} contains no inline <script> block`);
  for (let i = 0; i < scripts.length; i += 1) {
    const body = scripts[i][1];
    try {
      // Syntax-check inline JS without executing it
      new Function(body);
    } catch (err) {
      fail(`${htmlRel} inline <script> #${i + 1} syntax error: ${err.message}`);
    }
    if (/\bREPO_URL\b/.test(body) && !/\b(?:const|let|var)\s+REPO_URL\b/.test(body)) {
      fail(`${htmlRel} inline <script> #${i + 1} references undeclared REPO_URL`);
    }
  }
  if (htmlRel === "index.html") {
    if (!html.includes("IntersectionObserver")) fail("index.html missing IntersectionObserver video guardrail");
    if (!html.includes('loading="lazy"') && !html.includes('img.loading = "lazy"')) {
      fail("index.html missing lazy loading on poster images");
    }
    if (html.includes("previews.movekit.com")) {
      fail("index.html must use local relative ./videos and ./images paths, not previews.movekit.com");
    }
  }
}

// 4. README CommonMark HTML comment block guard
if (existsSync(path.join(ROOT, "README.md"))) {
  const lines = readFileSync(path.join(ROOT, "README.md"), "utf8").split("\n");
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (/^(?:```|~~~)/.test(trimmed)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    if (trimmed.startsWith("<!--")) {
      const outside = trimmed.replace(/<!--[\s\S]*?-->/g, "").trim();
      if (outside.length > 0) {
        fail(`README.md:${i + 1} starts a block with <!-- followed by inline Markdown`);
      }
      const nextTrimmed = (lines[i + 1] ?? "").trim();
      if (/^<!-- movekit:[a-z0-9-]+:start -->$/.test(trimmed) && nextTrimmed.length > 0) {
        fail(`README.md:${i + 1} block start marker must be followed by a blank line`);
      }
      if (/^<!-- movekit:[a-z0-9-]+:end -->$/.test(trimmed) && i > 0 && lines[i - 1].trim().length > 0) {
        fail(`README.md:${i + 1} block end marker must be preceded by a blank line`);
      }
    }
  }
}

// 5. Validate data/exercises.schema.json, data/exercises.json & exact 1:1 media parity
const schema = JSON.parse(readFileSync(path.join(ROOT, "data/exercises.schema.json"), "utf8"));
const schemaExercise = schema?.$defs?.exercise;
if (schema?.type !== "array" || !schemaExercise || schemaExercise.type !== "object" || schemaExercise.additionalProperties !== false) {
  fail("data/exercises.schema.json missing expected root array or strict $defs.exercise definition");
}
const allowedSchemaProps = new Set(Object.keys(schemaExercise?.properties ?? {}));
for (const field of REQUIRED_FIELDS) {
  if (!(schemaExercise?.required ?? []).includes(field) || !allowedSchemaProps.has(field)) {
    fail(`data/exercises.schema.json missing required field definition "${field}"`);
  }
}

const exercises = JSON.parse(readFileSync(path.join(ROOT, "data/exercises.json"), "utf8"));
if (!Array.isArray(exercises) || exercises.length < 800) {
  fail(`Expected JSON array of >= 800 exercises, got ${Array.isArray(exercises) ? exercises.length : typeof exercises}`);
}

const isNonEmptyStringArray = (arr, minItems = 0) =>
  Array.isArray(arr) && arr.length >= minItems && arr.every((s) => typeof s === "string" && s.trim().length > 0);

const exBySlug = new Map();
const seenIds = new Set();
for (const ex of exercises) {
  if (!ex || typeof ex !== "object" || Array.isArray(ex)) {
    fail("Exercise record is not an object");
    continue;
  }
  for (const field of REQUIRED_FIELDS) {
    if (!(field in ex)) fail(`Exercise ${ex.slug ?? ex.id} missing required field "${field}"`);
  }
  for (const key of Object.keys(ex)) {
    if (!allowedSchemaProps.has(key)) fail(`${ex.slug ?? ex.id}: unexpected property "${key}" not in exercises.schema.json`);
  }
  if (typeof ex.id !== "string" || ex.id.trim().length === 0) fail(`${ex.slug ?? "?"}: invalid id`);
  if (typeof ex.slug !== "string" || !SLUG_RE.test(ex.slug)) {
    fail(`Invalid exercise slug "${ex.slug}" (must match ${SLUG_RE})`);
    continue;
  }
  if (typeof ex.name !== "string" || ex.name.trim().length === 0) fail(`${ex.slug}: invalid name`);
  if (typeof ex.description !== "string" || ex.description.trim().length === 0) fail(`${ex.slug}: invalid description`);
  if (!isNonEmptyStringArray(ex.aliases, 0)) fail(`${ex.slug}: invalid aliases`);
  if (!isNonEmptyStringArray(ex.primaryMuscles, 1)) fail(`${ex.slug}: invalid primaryMuscles`);
  if (!isNonEmptyStringArray(ex.secondaryMuscles, 0)) fail(`${ex.slug}: invalid secondaryMuscles`);
  if (!isNonEmptyStringArray(ex.equipment, 1)) fail(`${ex.slug}: invalid equipment`);
  if (!isNonEmptyStringArray(ex.movementPattern, 0)) fail(`${ex.slug}: invalid movementPattern`);
  if (!Array.isArray(ex.legacyIds) || !ex.legacyIds.every((id) => typeof id === "string" && LEGACY_ID_RE.test(id))) {
    fail(`${ex.slug}: invalid legacyIds`);
  }
  if (exBySlug.has(ex.slug)) fail(`Duplicate slug: ${ex.slug}`);
  if (seenIds.has(ex.id)) fail(`Duplicate id: ${ex.id}`);
  exBySlug.set(ex.slug, ex);
  seenIds.add(ex.id);

  if (ex.attribution !== ATTRIBUTION) fail(`${ex.slug}: wrong attribution "${ex.attribution}"`);
  if (ex.url !== `https://movekit.com/exercises/${ex.slug}`) fail(`${ex.slug}: unexpected url "${ex.url}"`);
  if (ex.video !== `videos/${ex.slug}.mp4`) fail(`${ex.slug}: unexpected video path "${ex.video}"`);
  if (ex.image !== `images/${ex.slug}.webp`) fail(`${ex.slug}: unexpected image path "${ex.image}"`);
  const vp = resolveInsideRoot(ex.video, `${ex.slug}.video`, "videos");
  const ip = resolveInsideRoot(ex.image, `${ex.slug}.image`, "images");
  if (vp && !existsSync(vp)) fail(`${ex.slug}: missing video file ${ex.video}`);
  if (ip && !existsSync(ip)) fail(`${ex.slug}: missing poster file ${ex.image}`);
  if (!VALID_DIFFICULTIES.has(ex.difficulty)) fail(`${ex.slug}: invalid difficulty ${ex.difficulty}`);
  if (!VALID_IMPLEMENTS.has(ex.implementsNeeded)) fail(`${ex.slug}: invalid implementsNeeded ${ex.implementsNeeded}`);
  if (!VALID_MECHANICS.has(ex.mechanic)) fail(`${ex.slug}: invalid mechanic ${ex.mechanic}`);
  if (!VALID_FORCE_TYPES.has(ex.forceType)) fail(`${ex.slug}: invalid forceType ${ex.forceType}`);
  if (typeof ex.isUnilateral !== "boolean") fail(`${ex.slug}: invalid isUnilateral`);
  if (typeof ex.met !== "number" || !Number.isFinite(ex.met) || ex.met < 1 || ex.met > 15) fail(`${ex.slug}: invalid met ${ex.met}`);
  if (typeof ex.durationSeconds !== "number" || !Number.isFinite(ex.durationSeconds) || ex.durationSeconds < 0.5) {
    fail(`${ex.slug}: invalid durationSeconds`);
  }
  if (!isNonEmptyStringArray(ex.instructions, 1)) {
    fail(`${ex.slug}: empty or invalid instructions`);
  }
}

// Check for orphaned files in videos/ and images/
const videoFiles = readdirSync(path.join(ROOT, "videos")).filter((f) => !f.startsWith("."));
const imageFiles = readdirSync(path.join(ROOT, "images")).filter((f) => !f.startsWith("."));
if (videoFiles.length !== exercises.length) {
  fail(`videos/ count (${videoFiles.length}) !== exercises count (${exercises.length})`);
}
if (imageFiles.length !== exercises.length) {
  fail(`images/ count (${imageFiles.length}) !== exercises count (${exercises.length})`);
}
for (const f of videoFiles) {
  if (!f.endsWith(".mp4") || !exBySlug.has(f.slice(0, -4))) fail(`Orphaned or invalid file in videos/: ${f}`);
}
for (const f of imageFiles) {
  if (!f.endsWith(".webp") || !exBySlug.has(f.slice(0, -5))) fail(`Orphaned or invalid file in images/: ${f}`);
}

// Check previews/ <= 6 animated previews and verify every README preview ref exists
const previewsDir = path.join(ROOT, "previews");
let heroFiles = [];
if (!existsSync(previewsDir)) {
  fail("Missing previews/ directory for README hero previews");
} else {
  heroFiles = readdirSync(previewsDir).filter((f) => !f.startsWith("."));
  if (heroFiles.length === 0 || heroFiles.length > 6) {
    fail(`previews/ must contain 1 to 6 hero preview files, found ${heroFiles.length}`);
  }
  const readmeRaw = readFileSync(path.join(ROOT, "README.md"), "utf8");
  const previewRefs = [...readmeRaw.matchAll(/(?<![A-Za-z0-9_./-])previews\/([a-z0-9-]+\.webp)/gi)].map((m) => m[1]);
  const previewRefSet = new Set(previewRefs);
  if (previewRefs.length === 0) fail("README.md references zero previews/*.webp hero previews");
  for (const ref of previewRefs) {
    if (!existsSync(path.join(previewsDir, ref))) fail(`README.md references missing preview: previews/${ref}`);
  }
  for (const hf of heroFiles) {
    if (!previewRefSet.has(hf)) fail(`Orphaned preview in previews/ not referenced by README.md: ${hf}`);
  }
}

// 6. Validate RFC 4180 CSV header, row count, column count, OWASP formula prefixes, and full field parity
const csvSafe = (v) => {
  const s = v === null || v === undefined ? "" : String(v);
  return /^[=+\-@\t\r]/.test(s) ? "'" + s : s;
};
const csvRaw = readFileSync(path.join(ROOT, "data/exercises.csv"), "utf8");
if (csvRaw.startsWith("\uFEFF")) fail("data/exercises.csv must not have a UTF-8 BOM");
const csvRows = parseCsv(csvRaw);
if (csvRows.length !== exercises.length + 1) {
  fail(`CSV row mismatch: expected ${exercises.length + 1} rows, got ${csvRows.length}`);
} else {
  const header = csvRows[0];
  if (header.join(",") !== EXPECTED_CSV_HEADERS.join(",")) {
    fail(`CSV header mismatch: got ${header.join(",")}`);
  }
  for (let i = 0; i < exercises.length; i += 1) {
    const row = csvRows[i + 1];
    const ex = exercises[i];
    if (row.length !== EXPECTED_CSV_HEADERS.length) {
      fail(`CSV row ${i + 2} (${ex.slug}) has ${row.length} columns, expected ${EXPECTED_CSV_HEADERS.length}`);
      break;
    }
    const expectedRow = [
      csvSafe(ex.id),
      csvSafe(ex.slug),
      csvSafe(ex.name),
      csvSafe((ex.aliases ?? []).join("; ")),
      csvSafe((ex.primaryMuscles ?? []).join("; ")),
      csvSafe((ex.secondaryMuscles ?? []).join("; ")),
      csvSafe((ex.equipment ?? []).join("; ")),
      csvSafe(ex.implementsNeeded === null ? "" : ex.implementsNeeded),
      csvSafe((ex.movementPattern ?? []).join("; ")),
      csvSafe(ex.difficulty),
      csvSafe(ex.durationSeconds),
      csvSafe(ex.met),
      csvSafe(ex.mechanic === null ? "" : ex.mechanic),
      csvSafe(ex.forceType),
      csvSafe(ex.isUnilateral ? "true" : "false"),
      csvSafe(ex.description),
      csvSafe(ex.video),
      csvSafe(ex.image),
      csvSafe((ex.legacyIds ?? []).join("; ")),
      csvSafe(ex.url),
      csvSafe(ex.attribution),
    ];
    for (let c = 0; c < expectedRow.length; c += 1) {
      const colName = EXPECTED_CSV_HEADERS[c];
      if (CSV_FORMULA_PREFIX_RE.test(row[c])) {
        fail(`CSV row ${i + 2} (${ex.slug}) column "${colName}" has unescaped spreadsheet formula prefix: "${row[c]}"`);
        break;
      }
      if (colName === "durationSeconds" || colName === "met") {
        const parsed = Number(row[c]);
        if (!Number.isFinite(parsed) || Math.abs(parsed - Number(ex[colName])) > 1e-6) {
          fail(`CSV row ${i + 2} (${ex.slug}) column "${colName}" mismatch: got "${row[c]}", expected ${ex[colName]}`);
          break;
        }
      } else if (row[c] !== expectedRow[c]) {
        fail(`CSV row ${i + 2} (${ex.slug}) column "${colName}" mismatch: got "${row[c]}", expected "${expectedRow[c]}"`);
        break;
      }
    }
  }
}

// 7. Validate taxonomies and slices (root containment, exact bidirectional member parity, zero orphan slices, difficulties & patterns)
const tax = JSON.parse(readFileSync(path.join(ROOT, "data/taxonomies.json"), "utf8"));
if (tax.count !== exercises.length) fail("data/taxonomies.json count mismatch");
if (tax.attribution !== ATTRIBUTION) fail("data/taxonomies.json missing MoveKit attribution");
for (const [kind, field, dirRel, group] of [
  ["muscle", "primaryMuscles", "data/muscles", tax.muscles],
  ["equipment", "equipment", "data/equipment", tax.equipment],
]) {
  const expectedSliceFiles = new Set();
  const seenNames = new Set();
  for (const entry of group ?? []) {
    if (seenNames.has(entry.name)) fail(`Duplicate ${kind} taxonomy entry: ${entry.name}`);
    seenNames.add(entry.name);
    const p = resolveInsideRoot(entry.path, `taxonomies.${kind}[${entry.name}]`, dirRel);
    if (!p) continue;
    expectedSliceFiles.add(path.basename(p));
    if (!existsSync(p)) {
      fail(`Missing slice file: ${entry.path}`);
      continue;
    }
    const doc = JSON.parse(readFileSync(p, "utf8"));
    const wantSlugs = new Set(exercises.filter((e) => (e[field] ?? []).includes(entry.name)).map((e) => e.slug));
    const docSlugs = new Set();
    for (const member of doc.exercises ?? []) {
      if (docSlugs.has(member.slug)) fail(`Slice ${entry.path} contains duplicate slug ${member.slug}`);
      docSlugs.add(member.slug);
      if (!wantSlugs.has(member.slug)) {
        fail(`Slice ${entry.path} (${kind}="${entry.name}") contains unexpected member ${member.slug}`);
        break;
      }
    }
    for (const slug of wantSlugs) {
      if (!docSlugs.has(slug)) {
        fail(`Slice ${entry.path} (${kind}="${entry.name}") missing expected member ${slug}`);
        break;
      }
    }
    if (doc.count !== entry.count || (doc.exercises ?? []).length !== entry.count || docSlugs.size !== wantSlugs.size) {
      fail(`Slice count mismatch in ${entry.path} (${(doc.exercises ?? []).length} vs expected ${wantSlugs.size})`);
    }
    if (doc.attribution !== ATTRIBUTION) fail(`Missing attribution in ${entry.path}`);
  }
  const actualSliceFiles = readdirSync(path.join(ROOT, dirRel)).filter((f) => !f.startsWith("."));
  for (const f of actualSliceFiles) {
    if (!expectedSliceFiles.has(f)) fail(`Orphaned slice file in ${dirRel}/ not listed in data/taxonomies.json: ${f}`);
  }
  const actualFieldValues = new Set(exercises.flatMap((e) => e[field] ?? []));
  for (const val of actualFieldValues) {
    if (!seenNames.has(val)) fail(`data/taxonomies.json missing ${kind} entry for "${val}"`);
  }
}

// Validate difficulties and patterns counts bidirectionally
for (const [label, list, countMap] of [
  [
    "difficulties",
    tax.difficulties,
    exercises.reduce((m, e) => m.set(e.difficulty, (m.get(e.difficulty) ?? 0) + 1), new Map()),
  ],
  [
    "patterns",
    tax.patterns,
    exercises.reduce((m, e) => {
      for (const p of e.movementPattern ?? []) m.set(p, (m.get(p) ?? 0) + 1);
      return m;
    }, new Map()),
  ],
]) {
  if (!Array.isArray(list) || list.length !== countMap.size) {
    fail(`data/taxonomies.json ${label} count mismatch (${list?.length} vs expected ${countMap.size})`);
  } else {
    const seen = new Set();
    for (const item of list) {
      seen.add(item.name);
      if (countMap.get(item.name) !== item.count) {
        fail(`data/taxonomies.json ${label}["${item.name}"] count ${item.count} !== expected ${countMap.get(item.name)}`);
      }
    }
    for (const name of countMap.keys()) {
      if (!seen.has(name)) fail(`data/taxonomies.json ${label} missing "${name}"`);
    }
  }
}

// 8. Validate 12-locale i18n manifest and packs (13 languages total; check names, aliases, descriptions, and instructions)
const manifest = JSON.parse(readFileSync(path.join(ROOT, "data/i18n/index.json"), "utf8"));
if (manifest.totalLanguages !== 13 || manifest.totalExercises !== exercises.length) {
  fail(`i18n manifest mismatch: totalLanguages=${manifest.totalLanguages}, totalExercises=${manifest.totalExercises}`);
}
if (!Array.isArray(manifest.locales) || manifest.locales.length !== EXPECTED_LOCALES.length) {
  fail(`data/i18n/index.json locales array must list all ${EXPECTED_LOCALES.length} locales, found ${manifest.locales?.length}`);
} else {
  const manifestByLocale = new Map();
  for (const entry of manifest.locales) {
    if (manifestByLocale.has(entry.locale)) fail(`Duplicate locale in data/i18n/index.json: ${entry.locale}`);
    manifestByLocale.set(entry.locale, entry);
    const resolved = resolveInsideRoot(entry.path, `i18n.index[${entry.locale}]`, "data/i18n");
    if (resolved && entry.path !== `data/i18n/${entry.locale}.json`) {
      fail(`data/i18n/index.json unexpected path for ${entry.locale}: ${entry.path}`);
    }
    if (entry.rtl !== (entry.locale === "ar")) fail(`data/i18n/index.json wrong rtl flag for ${entry.locale}`);
    if (
      entry.coverage?.translatedExercises !== exercises.length
      || entry.coverage?.totalExercises !== exercises.length
      || entry.coverage?.untranslatedCount !== 0
    ) {
      fail(`data/i18n/index.json coverage mismatch for ${entry.locale}`);
    }
  }
  for (const locale of EXPECTED_LOCALES) {
    if (!manifestByLocale.has(locale)) fail(`data/i18n/index.json missing locale "${locale}"`);
  }
}
for (const locale of EXPECTED_LOCALES) {
  const locPath = path.join(ROOT, "data/i18n", `${locale}.json`);
  if (!existsSync(locPath)) {
    fail(`Missing locale file: data/i18n/${locale}.json`);
    continue;
  }
  const loc = JSON.parse(readFileSync(locPath, "utf8"));
  if (loc.locale !== locale) fail(`Locale mismatch in ${locale}.json`);
  if (locale === "ar" && loc.rtl !== true) fail("data/i18n/ar.json must set rtl: true");
  if (locale !== "ar" && loc.rtl !== false) fail(`data/i18n/${locale}.json must set rtl: false`);
  if (loc.attribution !== ATTRIBUTION) fail(`data/i18n/${locale}.json missing MoveKit attribution`);
  const keys = Object.keys(loc.exercises ?? {});
  if (keys.length !== exercises.length) {
    fail(`data/i18n/${locale}.json has ${keys.length} exercises, expected ${exercises.length}`);
  }
  for (const slug of exBySlug.keys()) {
    const item = loc.exercises?.[slug];
    const validAliases = Array.isArray(item?.aliases)
      && item.aliases.every((a) => typeof a === "string" && a.trim().length > 0);
    const validSteps = isNonEmptyStringArray(item?.instructions, 1);
    if (!item?.name?.trim() || !item?.description?.trim() || !validAliases || !validSteps) {
      fail(`data/i18n/${locale}.json incomplete or blank entry for ${slug}`);
    }
  }
}

// 9. Validate legacy/ archive (no duplicate IDs) and bidirectional crosswalk consistency
const legacy = JSON.parse(readFileSync(path.join(ROOT, "legacy/exercises.json"), "utf8"));
if (!Array.isArray(legacy) || legacy.length !== 1324) {
  fail(`legacy/exercises.json must preserve all 1,324 prior text-only records, found ${legacy?.length}`);
}
const legacyIds = new Set();
for (const rec of legacy) {
  const lid = String(rec.id);
  if (legacyIds.has(lid)) fail(`Duplicate legacy ID in legacy/exercises.json: ${lid}`);
  legacyIds.add(lid);
  for (const bad of ["image", "gif_url", "media_id", "attribution"]) {
    if (bad in rec) fail(`legacy/exercises.json record ${rec.id} still carries stripped field "${bad}"`);
  }
}
const legacyText = readFileSync(path.join(ROOT, "legacy/exercises.json"), "utf8");
if (/https?:\/\//i.test(legacyText)) fail("legacy/exercises.json contains an HTTP(S) URL");

const cw = JSON.parse(readFileSync(path.join(ROOT, "legacy/crosswalk.json"), "utf8"));
if (cw.attribution !== ATTRIBUTION) fail("legacy/crosswalk.json missing MoveKit attribution");
const cwEntries = Object.entries(cw.byLegacyId ?? {});
if (cw.matchedLegacyIds !== cwEntries.length || cwEntries.length < 150) {
  fail(`legacy/crosswalk.json invalid matched count: ${cw.matchedLegacyIds} / ${cwEntries.length}`);
}
const expectedConfCounts = { exact: 0, alias: 0, close: 0 };
const reverseCheck = new Map();
for (const [lid, rec] of cwEntries) {
  if (!legacyIds.has(lid)) fail(`legacy/crosswalk.json unknown legacyId ${lid}`);
  const targetEx = exBySlug.get(rec.movekitSlug);
  if (!targetEx) {
    fail(`legacy/crosswalk.json unknown movekitSlug ${rec.movekitSlug}`);
  } else if (String(rec.movekitId) !== String(targetEx.id)) {
    fail(`legacy/crosswalk.json id mismatch for ${lid}: ${rec.movekitId} !== ${targetEx.id} (${rec.movekitSlug})`);
  }
  if (!VALID_CONFIDENCE.has(rec.confidence)) {
    fail(`legacy/crosswalk.json invalid confidence ${rec.confidence}`);
  } else {
    expectedConfCounts[rec.confidence] += 1;
  }
  if (!reverseCheck.has(rec.movekitSlug)) reverseCheck.set(rec.movekitSlug, new Set());
  reverseCheck.get(rec.movekitSlug).add(lid);
}
for (const key of ["exact", "alias", "close"]) {
  if (cw.confidenceCounts?.[key] !== expectedConfCounts[key]) {
    fail(`legacy/crosswalk.json confidenceCounts.${key} mismatch: ${cw.confidenceCounts?.[key]} !== ${expectedConfCounts[key]}`);
  }
}
const bySlugEntries = Object.entries(cw.byMovekitSlug ?? {});
if (bySlugEntries.length !== reverseCheck.size || cw.uniqueMovekitMatched !== reverseCheck.size) {
  fail(`legacy/crosswalk.json byMovekitSlug size mismatch: ${bySlugEntries.length} vs ${reverseCheck.size}`);
}
for (const [slug, items] of bySlugEntries) {
  const actualSet = new Set(items.map((x) => x.legacyId));
  const wantSet = reverseCheck.get(slug) ?? new Set();
  if (actualSet.size !== wantSet.size || [...actualSet].some((id) => !wantSet.has(id))) {
    fail(`legacy/crosswalk.json reverse mapping mismatch for ${slug}`);
  }
  const ex = exBySlug.get(slug);
  if (ex) {
    const exLegacySet = new Set(ex.legacyIds ?? []);
    if (exLegacySet.size !== wantSet.size || [...exLegacySet].some((id) => !wantSet.has(id))) {
      fail(`data/exercises.json legacyIds mismatch for ${slug}`);
    }
  }
}

// 10. Optional full ffprobe media audit (--probe-media): MP4s, WebP posters, and README previews
if (PROBE_MEDIA) {
  let probedVideos = 0;
  let probedPosters = 0;
  let maxVideoBytes = 0;
  for (const ex of exercises) {
    if (typeof ex.slug !== "string" || !SLUG_RE.test(ex.slug)) continue;
    const vp = resolveInsideRoot(ex.video, `${ex.slug}.video`, "videos");
    if (vp && existsSync(vp)) {
      const sz = statSync(vp).size;
      if (sz > maxVideoBytes) maxVideoBytes = sz;
      const raw = execFileSync("ffprobe", [
        "-v", "error",
        "-show_entries", "stream=codec_type,codec_name,width,height,avg_frame_rate,pix_fmt",
        "-of", "json",
        vp,
      ], { encoding: "utf8" });
      const streams = JSON.parse(raw).streams ?? [];
      const v = streams.find((s) => s.codec_type === "video");
      const a = streams.find((s) => s.codec_type === "audio");
      if (!v) fail(`${ex.video}: no video stream`);
      else {
        if (v.codec_name !== "h264") fail(`${ex.video}: codec ${v.codec_name} !== h264`);
        if (v.width !== 640 || v.height !== 360) fail(`${ex.video}: ${v.width}x${v.height} !== 640x360`);
        if (v.pix_fmt !== "yuv420p") fail(`${ex.video}: pix_fmt ${v.pix_fmt} !== yuv420p`);
        const [num, den] = String(v.avg_frame_rate || "0/1").split("/").map(Number);
        const fps = den > 0 ? num / den : 0;
        if (Math.abs(fps - 20) > 0.5) fail(`${ex.video}: fps ${fps.toFixed(2)} !== 20`);
      }
      if (a) fail(`${ex.video}: unexpected audio stream`);
      probedVideos += 1;
    }

    const ip = resolveInsideRoot(ex.image, `${ex.slug}.image`, "images");
    if (ip && existsSync(ip)) {
      const iraw = execFileSync("ffprobe", [
        "-v", "error",
        "-show_entries", "stream=codec_name,width,height",
        "-of", "json",
        ip,
      ], { encoding: "utf8" });
      const iv = (JSON.parse(iraw).streams ?? [])[0];
      if (!iv) fail(`${ex.image}: no image stream`);
      else {
        if (iv.codec_name !== "webp") fail(`${ex.image}: codec ${iv.codec_name} !== webp`);
        if (iv.width !== 480 || iv.height !== 270) fail(`${ex.image}: ${iv.width}x${iv.height} !== 480x270`);
      }
      probedPosters += 1;
    }
  }
  for (const hf of heroFiles) {
    const hp = resolveInsideRoot(`previews/${hf}`, `previews/${hf}`, "previews");
    if (hp && existsSync(hp)) {
      inspectAnimatedWebp(readFileSync(hp), `previews/${hf}`);
    }
  }
  console.log(`Media probe passed: ${probedVideos} MP4s (640x360, 20fps, h264, yuv420p, silent, max ${(maxVideoBytes / 1024).toFixed(1)} KB), ${probedPosters} WebP posters (480x270), and ${heroFiles.length} animated WebP README previews (480x270).`);
}

if (problems.length > 0) {
  console.error(`Validation FAILED (${problems.length} issue(s)):\n` + problems.slice(0, 40).join("\n"));
  process.exit(1);
}

console.log(
  `Validated exercises-dataset: ${exercises.length} exercises, 13 languages (100% coverage), ` +
  `${tax.muscles.length} muscles, ${tax.equipment.length} equipment slices, 1,324 legacy text records, ` +
  `${cw.matchedLegacyIds} crosswalk mappings (${cw.coveragePercent}%), 0 third-party media vendor references, 0 em/en dashes, ` +
  `total tree ${(totalBytes / 1024 / 1024).toFixed(1)} MB (largest: ${largestFile.rel} ${(largestFile.bytes / 1024 / 1024).toFixed(2)} MB).`
);

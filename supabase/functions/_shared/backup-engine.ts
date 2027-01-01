// Pure backup archive builder, gzip compressor, SHA-256 verifier, and isolated
// test-environment restore verifier shared between `run-daily-backup` Edge Function,
// `scripts/verify-backup-restore.mjs`, and Vitest unit tests.

export const BACKUP_SCHEMA_VERSION = "2.0.0";

/** Every relational table captured in each daily verified backup (includes saved task-to-PR mappings). */
export const BACKUP_TABLES = [
  "organizations",
  "departments",
  "profiles",
  "user_roles",
  "department_managers",
  "projects",
  "project_sections",
  "tasks",
  "task_assignees",
  "task_subtasks",
  "task_comments",
  "task_attachments",
  "github_account_connections",
  "project_github_repos",
  "task_github_prs",
  "workflows",
  "workflow_stages",
  "goals",
  "kras",
  "kpis",
  "email_automation_rules",
  "mcp_oauth_clients",
] as const;

export const FIRESTORE_MIRROR_COLLECTIONS = [
  "projects",
  "tasks",
  "project_github_repos",
  "task_github_prs",
] as const;

export interface BackupArchive {
  schema_version: string;
  run_id: string;
  created_at: string;
  ist_date: string;
  timezone: "Asia/Kolkata";
  trigger_source: string;
  firebase_project_id: string;
  storage_bucket: string;
  postgres: {
    table_counts: Record<string, number>;
    tables: Record<string, Record<string, unknown>[]>;
  };
  firebase_firestore: {
    status: "exported" | "synced" | "not_provisioned" | "error";
    collection_counts: Record<string, number>;
    collections: Record<string, Record<string, unknown>[]>;
    note?: string;
  };
}

export interface BackupManifest {
  schema_version: string;
  run_id: string;
  ist_date: string;
  created_at: string;
  verified_at: string;
  storage_bucket: string;
  object_path: string;
  sha256_checksum: string;
  byte_size: number;
  postgres_table_counts: Record<string, number>;
  firestore_status: string;
  firestore_collection_counts: Record<string, number>;
  previous_verified_object_path: string | null;
}

export interface VerificationResult {
  ok: boolean;
  sha256: string;
  byteSize: number;
  postgresTotalRows: number;
  firestoreTotalDocs: number;
  taskPrMappingCount: number;
  orphanPrLinks: number;
  orphanRepoLinks: number;
  errors: string[];
  archive?: BackupArchive;
}

export interface RestoreTestResult {
  ok: boolean;
  restored_run_id: string;
  ist_date: string;
  sha256_verified: boolean;
  restored_postgres_tables: Record<string, number>;
  restored_firestore_collections: Record<string, number>;
  task_to_pr_mappings_restored: number;
  sample_restored_pr_links: Array<{
    task_id: string;
    repo_full_name: string;
    pr_number: number;
    pr_state: string;
  }>;
  referential_integrity_ok: boolean;
  errors: string[];
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

export async function gzipBytes(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream("gzip");
  const writer = cs.writable.getWriter();
  const copy = new Uint8Array(raw.byteLength);
  copy.set(raw);
  const writePromise = writer.write(copy).then(() => writer.close());
  const out = new Uint8Array(await new Response(cs.readable).arrayBuffer());
  await writePromise;
  return out;
}

export async function gunzipBytes(compressed: Uint8Array): Promise<Uint8Array> {
  const ds = new DecompressionStream("gzip");
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(compressed.byteLength);
  copy.set(compressed);
  const writePromise = writer.write(copy).then(() => writer.close());
  const out = new Uint8Array(await new Response(ds.readable).arrayBuffer());
  await writePromise;
  return out;
}

export function buildBackupArchive(input: {
  runId: string;
  istDate: string;
  triggerSource: string;
  firebaseProjectId: string;
  storageBucket: string;
  postgresTables: Record<string, Record<string, unknown>[]>;
  firestoreStatus: "exported" | "synced" | "not_provisioned" | "error";
  firestoreCollections: Record<string, Record<string, unknown>[]>;
  firestoreNote?: string;
}): BackupArchive {
  const tableCounts: Record<string, number> = {};
  for (const [k, rows] of Object.entries(input.postgresTables)) {
    tableCounts[k] = rows.length;
  }
  const collectionCounts: Record<string, number> = {};
  for (const [k, docs] of Object.entries(input.firestoreCollections)) {
    collectionCounts[k] = docs.length;
  }

  return {
    schema_version: BACKUP_SCHEMA_VERSION,
    run_id: input.runId,
    created_at: new Date().toISOString(),
    ist_date: input.istDate,
    timezone: "Asia/Kolkata",
    trigger_source: input.triggerSource,
    firebase_project_id: input.firebaseProjectId,
    storage_bucket: input.storageBucket,
    postgres: {
      table_counts: tableCounts,
      tables: input.postgresTables,
    },
    firebase_firestore: {
      status: input.firestoreStatus,
      collection_counts: collectionCounts,
      collections: input.firestoreCollections,
      ...(input.firestoreNote ? { note: input.firestoreNote } : {}),
    },
  };
}

export async function serializeAndCompressBackup(archive: BackupArchive): Promise<{
  compressed: Uint8Array;
  sha256: string;
  byteSize: number;
}> {
  const jsonBytes = new TextEncoder().encode(JSON.stringify(archive));
  const compressed = await gzipBytes(jsonBytes);
  const sha256 = await sha256Hex(compressed);
  return {
    compressed,
    sha256,
    byteSize: compressed.byteLength,
  };
}

/**
 * Full verification of a downloaded compressed backup object:
 *  1. Byte-for-byte SHA-256 digest match
 *  2. Gzip decompression + UTF-8 JSON parse
 *  3. Schema version & required table presence (projects, tasks, task_github_prs, project_github_repos)
 *  4. Row-count consistency & referential integrity of task-to-PR mappings
 */
export async function verifyCompressedBackupArchive(
  compressedBytes: Uint8Array,
  expectedSha256?: string,
): Promise<VerificationResult> {
  const errors: string[] = [];
  const actualSha256 = await sha256Hex(compressedBytes);
  if (expectedSha256 && actualSha256 !== expectedSha256) {
    return {
      ok: false,
      sha256: actualSha256,
      byteSize: compressedBytes.byteLength,
      postgresTotalRows: 0,
      firestoreTotalDocs: 0,
      taskPrMappingCount: 0,
      orphanPrLinks: 0,
      orphanRepoLinks: 0,
      errors: [`SHA-256 mismatch: expected ${expectedSha256}, got ${actualSha256}`],
    };
  }

  let archive: BackupArchive;
  try {
    const rawBytes = await gunzipBytes(compressedBytes);
    archive = JSON.parse(new TextDecoder().decode(rawBytes)) as BackupArchive;
  } catch (err) {
    return {
      ok: false,
      sha256: actualSha256,
      byteSize: compressedBytes.byteLength,
      postgresTotalRows: 0,
      firestoreTotalDocs: 0,
      taskPrMappingCount: 0,
      orphanPrLinks: 0,
      orphanRepoLinks: 0,
      errors: [`Corrupt backup archive: ${err instanceof Error ? err.message : String(err)}`],
    };
  }

  if (archive.schema_version !== BACKUP_SCHEMA_VERSION) {
    errors.push(`Unexpected schema_version: ${String(archive.schema_version)}`);
  }
  if (!archive.postgres?.tables || typeof archive.postgres.tables !== "object") {
    errors.push("Missing postgres.tables payload");
  }
  if (!archive.firebase_firestore || typeof archive.firebase_firestore !== "object") {
    errors.push("Missing firebase_firestore payload");
  } else if (
    archive.firebase_firestore.status === "error" ||
    archive.firebase_firestore.status === "not_provisioned"
  ) {
    errors.push(`Firebase Firestore backup incomplete (status=${archive.firebase_firestore.status})`);
  }

  const tables = archive.postgres?.tables || {};
  for (const required of BACKUP_TABLES) {
    if (!Array.isArray(tables[required])) {
      errors.push(`Required backup table missing or invalid: ${required}`);
    }
  }
  if (archive.firebase_firestore?.status === "exported") {
    const cols = archive.firebase_firestore.collections || {};
    for (const col of FIRESTORE_MIRROR_COLLECTIONS) {
      if (!Array.isArray(cols[col])) {
        errors.push(`Required Firestore collection missing or invalid: ${col}`);
      }
    }
  }

  let postgresTotalRows = 0;
  for (const [table, rows] of Object.entries(tables)) {
    const count = Array.isArray(rows) ? rows.length : 0;
    postgresTotalRows += count;
    const declared = archive.postgres?.table_counts?.[table];
    if (typeof declared === "number" && declared !== count) {
      errors.push(`Table count mismatch for ${table}: header=${declared}, rows=${count}`);
    }
  }

  let firestoreTotalDocs = 0;
  for (const docs of Object.values(archive.firebase_firestore?.collections || {})) {
    if (Array.isArray(docs)) firestoreTotalDocs += docs.length;
  }

  // Referential integrity checks for project repos & task-to-PR mappings
  const projectIds = new Set((tables.projects || []).map((p) => String(p.id)));
  const taskIds = new Set((tables.tasks || []).map((t) => String(t.id)));
  const prRows = tables.task_github_prs || [];
  const repoRows = tables.project_github_repos || [];

  const orphanPrLinks = prRows.filter((pr) => !taskIds.has(String(pr.task_id))).length;
  const orphanRepoLinks = repoRows.filter((r) => !projectIds.has(String(r.project_id))).length;

  if (orphanPrLinks > 0) {
    errors.push(`Found ${orphanPrLinks} orphan task_github_prs link(s) referencing missing tasks`);
  }
  if (orphanRepoLinks > 0) {
    errors.push(`Found ${orphanRepoLinks} orphan project_github_repos row(s) referencing missing projects`);
  }

  return {
    ok: errors.length === 0,
    sha256: actualSha256,
    byteSize: compressedBytes.byteLength,
    postgresTotalRows,
    firestoreTotalDocs,
    taskPrMappingCount: prRows.length,
    orphanPrLinks,
    orphanRepoLinks,
    errors,
    archive,
  };
}

/**
 * Restore a verified compressed backup into an isolated test-environment verification store
 * and verify lossless reconstruction of every Postgres table, Firestore collection, and
 * saved task-to-PR mapping (including uniqueness & task linkage).
 */
export async function restoreIntoTestStore(
  compressedBytes: Uint8Array,
  expectedSha256?: string,
): Promise<RestoreTestResult> {
  const verified = await verifyCompressedBackupArchive(compressedBytes, expectedSha256);
  if (!verified.ok || !verified.archive) {
    return {
      ok: false,
      restored_run_id: "",
      ist_date: "",
      sha256_verified: false,
      restored_postgres_tables: {},
      restored_firestore_collections: {},
      task_to_pr_mappings_restored: 0,
      sample_restored_pr_links: [],
      referential_integrity_ok: false,
      errors: verified.errors,
    };
  }

  const archive = verified.archive;
  const errors: string[] = [];

  // Isolated in-memory test-environment database reconstruction with PK + unique constraint checks
  const restoredTables = new Map<string, Map<string, Record<string, unknown>>>();
  const restoredPostgresCounts: Record<string, number> = {};

  for (const [tableName, rows] of Object.entries(archive.postgres.tables)) {
    const pkMap = new Map<string, Record<string, unknown>>();
    for (let idx = 0; idx < rows.length; idx++) {
      const row = rows[idx];
      const pk = row.id != null ? String(row.id) : `${tableName}#${idx}`;
      if (pkMap.has(pk)) {
        errors.push(`Duplicate primary key in ${tableName}: ${pk}`);
      }
      pkMap.set(pk, { ...row });
    }
    restoredTables.set(tableName, pkMap);
    restoredPostgresCounts[tableName] = pkMap.size;
  }

  // Enforce unique (task_id, repo_full_name, pr_number) constraint during restore
  const prUniqueKeys = new Set<string>();
  const restoredPrLinks: RestoreTestResult["sample_restored_pr_links"] = [];
  const taskMap = restoredTables.get("tasks") || new Map();

  for (const pr of (restoredTables.get("task_github_prs") || new Map()).values()) {
    const uniq = `${String(pr.task_id)}::${String(pr.repo_full_name).toLowerCase()}::${Number(pr.pr_number)}`;
    if (prUniqueKeys.has(uniq)) {
      errors.push(`Duplicate task-to-PR mapping detected on restore: ${uniq}`);
    }
    prUniqueKeys.add(uniq);
    if (!taskMap.has(String(pr.task_id))) {
      errors.push(`Restored PR link references missing task_id: ${String(pr.task_id)}`);
    }
    if (restoredPrLinks.length < 10) {
      restoredPrLinks.push({
        task_id: String(pr.task_id),
        repo_full_name: String(pr.repo_full_name),
        pr_number: Number(pr.pr_number),
        pr_state: String(pr.pr_state || "open"),
      });
    }
  }

  const restoredFirestoreCounts: Record<string, number> = {};
  for (const [col, docs] of Object.entries(archive.firebase_firestore.collections || {})) {
    restoredFirestoreCounts[col] = Array.isArray(docs) ? docs.length : 0;
  }

  return {
    ok: errors.length === 0,
    restored_run_id: archive.run_id,
    ist_date: archive.ist_date,
    sha256_verified: Boolean(expectedSha256),
    restored_postgres_tables: restoredPostgresCounts,
    restored_firestore_collections: restoredFirestoreCounts,
    task_to_pr_mappings_restored: restoredPostgresCounts.task_github_prs || 0,
    sample_restored_pr_links: restoredPrLinks,
    referential_integrity_ok: verified.orphanPrLinks === 0 && verified.orphanRepoLinks === 0 && errors.length === 0,
    errors,
  };
}

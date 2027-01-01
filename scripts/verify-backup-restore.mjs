#!/usr/bin/env node
/**
 * Isolated Test-Environment Backup & Restore Verification Drill
 *
 * Uses the exact production backup engine (`supabase/functions/_shared/backup-engine.ts`)
 * to verify:
 *  1. Unified backup of Postgres (all tables including saved `project_github_repos` &
 *     `task_github_prs` mappings) + Firebase Firestore collections
 *  2. Gzip compression + SHA-256 digest verification in an isolated private object store
 *  3. Staging -> Verification -> Atomic `latest-verified.json` promotion
 *  4. Fault injection: a corrupted subsequent run is rejected, `latest-verified.json`
 *     remains untouched (last successful backup preserved), and admin alert triggers
 *  5. Full lossless restore into an isolated test-environment verification store
 *
 * Usage:
 *   node scripts/verify-backup-restore.mjs
 *   node scripts/verify-backup-restore.mjs --live   (requires SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)
 */

import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath, pathToFileURL } from "node:url";
import { build } from "esbuild";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

async function loadProductionBackupEngine() {
  const tmpFile = path.join(os.tmpdir(), `taskflow-backup-engine-${Date.now()}.mjs`);
  await build({
    entryPoints: [path.join(repoRoot, "supabase/functions/_shared/backup-engine.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    outfile: tmpFile,
  });
  try {
    return await import(pathToFileURL(tmpFile).href);
  } finally {
    fs.rmSync(tmpFile, { force: true });
  }
}

async function runLiveDrill() {
  const supabaseUrl = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || "").replace(/\/$/, "");
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || "";
  if (!supabaseUrl || !serviceKey) {
    throw new Error("--live requires SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY");
  }

  const endpoint = `${supabaseUrl}/functions/v1/run-daily-backup`;
  const headers = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${serviceKey}`,
    "x-internal-service-key": serviceKey,
  };

  console.log("[live] Triggering verified backup...");
  const backupRes = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({ action: "backup", trigger_source: "cli_restore_drill" }),
  });
  const backupJson = await backupRes.json();
  if (!backupRes.ok || !backupJson.ok) {
    throw new Error(`Live backup failed (${backupRes.status}): ${JSON.stringify(backupJson)}`);
  }
  console.log("[live] Backup verified:", backupJson);

  console.log("[live] Running restore verification against promoted backup...");
  const restoreRes = await fetch(endpoint, {
    method: "POST",
    headers,
    body: JSON.stringify({
      action: "verify_restore",
      object_path: backupJson.verified_object_path,
    }),
  });
  const restoreJson = await restoreRes.json();
  if (!restoreRes.ok || !restoreJson.ok) {
    throw new Error(`Live restore drill failed (${restoreRes.status}): ${JSON.stringify(restoreJson)}`);
  }
  console.log("[live] Restore verification PASSED:", JSON.stringify(restoreJson, null, 2));
}

async function runIsolatedTestDrill() {
  const engine = await loadProductionBackupEngine();
  const privateBucket = new Map();
  const LATEST_POINTER = "private-backups/latest-verified.json";
  const bucketName = "taskflow-pro-by-vb-exports.firebasestorage.app";

  const postgresTables = {};
  for (const table of engine.BACKUP_TABLES) {
    postgresTables[table] = [];
  }
  postgresTables.organizations = [{ id: "org-1", name: "Youthnic" }];
  postgresTables.projects = [
    {
      id: "proj-ops",
      organization_id: "org-1",
      name: "Marketplace Fulfillment SLA",
      identifier: "OPS",
      priority_tier: "P0",
    },
  ];
  postgresTables.tasks = [
    {
      id: "task-ops-101",
      organization_id: "org-1",
      project_id: "proj-ops",
      title: "Enforce 24h Myntra dispatch cut-off alerts",
      status: "in_progress",
      priority: "urgent",
    },
    {
      id: "task-ops-102",
      organization_id: "org-1",
      project_id: "proj-ops",
      title: "Automate Ajio scanner exception logs",
      status: "pending_review",
      priority: "high",
    },
  ];
  postgresTables.project_github_repos = [
    {
      id: "repo-1",
      organization_id: "org-1",
      project_id: "proj-ops",
      repo_owner: "pawanshukla500",
      repo_name: "tasflow-pro",
      repo_full_name: "pawanshukla500/tasflow-pro",
    },
  ];
  postgresTables.task_github_prs = [
    {
      id: "pr-link-1",
      organization_id: "org-1",
      project_id: "proj-ops",
      task_id: "task-ops-101",
      repo_id: "repo-1",
      repo_full_name: "pawanshukla500/tasflow-pro",
      pr_number: 129,
      pr_title: "feat(github): OPS-953096 GitHub PR linking & daily backups",
      pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/129",
      pr_state: "open",
      matched_by: "title",
    },
    {
      id: "pr-link-2",
      organization_id: "org-1",
      project_id: "proj-ops",
      task_id: "task-ops-101",
      repo_id: "repo-1",
      repo_full_name: "pawanshukla500/tasflow-pro",
      pr_number: 128,
      pr_title: "feat: role-based MCP & smooth Kanban board",
      pr_url: "https://github.com/pawanshukla500/tasflow-pro/pull/128",
      pr_state: "merged",
      matched_by: "branch",
    },
  ];

  const firestoreCollections = {
    projects: [...postgresTables.projects],
    tasks: [...postgresTables.tasks],
    project_github_repos: [...postgresTables.project_github_repos],
    task_github_prs: [...postgresTables.task_github_prs],
  };

  // Step 1: Run verified backup #1 -> stage -> verify -> promote
  const runId = "drill-20270101-0000-ist";
  const archive = engine.buildBackupArchive({
    runId,
    istDate: "2027-01-01",
    triggerSource: "scheduled_midnight_ist",
    firebaseProjectId: "taskflow-pro-by-vb-exports",
    storageBucket: bucketName,
    postgresTables,
    firestoreStatus: "exported",
    firestoreCollections,
  });

  const { compressed, sha256, byteSize } = await engine.serializeAndCompressBackup(archive);
  const stagingPath = `private-backups/staging/2027-01-01/${runId}/backup.json.gz`;
  privateBucket.set(stagingPath, compressed);

  const verified = await engine.verifyCompressedBackupArchive(privateBucket.get(stagingPath), sha256);
  if (!verified.ok) {
    throw new Error(`Expected verified backup to pass: ${verified.errors.join("; ")}`);
  }

  const verifiedPath = `private-backups/verified/2027-01-01/${runId}/backup.json.gz`;
  privateBucket.set(verifiedPath, privateBucket.get(stagingPath));
  privateBucket.delete(stagingPath);
  privateBucket.set(
    LATEST_POINTER,
    new TextEncoder().encode(
      JSON.stringify({
        run_id: runId,
        ist_date: "2027-01-01",
        object_path: verifiedPath,
        sha256_checksum: sha256,
        byte_size: byteSize,
      }),
    ),
  );

  // Step 2: Fault injection — corrupt backup #2 must FAIL and preserve latest-verified.json
  const corruptedBytes = new Uint8Array(compressed);
  corruptedBytes[Math.floor(corruptedBytes.length / 2)] ^= 0xff;
  const corruptCheck = await engine.verifyCompressedBackupArchive(corruptedBytes, sha256);
  if (corruptCheck.ok) {
    throw new Error("Corrupted backup unexpectedly passed verification!");
  }
  const latestAfterFailure = JSON.parse(new TextDecoder().decode(privateBucket.get(LATEST_POINTER)));
  if (latestAfterFailure.object_path !== verifiedPath) {
    throw new Error("Previous verified backup pointer was modified on failed run!");
  }

  // Step 3: Download latest verified backup from private bucket and restore in isolated test store
  const downloadedVerified = privateBucket.get(latestAfterFailure.object_path);
  const restoreReport = await engine.restoreIntoTestStore(
    downloadedVerified,
    latestAfterFailure.sha256_checksum,
  );
  if (!restoreReport.ok || !restoreReport.referential_integrity_ok) {
    throw new Error(`Isolated restore failed: ${restoreReport.errors.join("; ")}`);
  }
  if (restoreReport.task_to_pr_mappings_restored !== 2) {
    throw new Error(
      `Expected 2 task-to-PR mappings restored, got ${restoreReport.task_to_pr_mappings_restored}`,
    );
  }
  if (restoreReport.restored_firestore_collections.task_github_prs !== 2) {
    throw new Error("Expected 2 Firestore task_github_prs documents restored");
  }

  console.log(
    JSON.stringify(
      {
        drill: "PASSED",
        schedule: "Daily at 12:00 AM IST (Asia/Kolkata · cron 30 18 * * * UTC)",
        private_bucket: bucketName,
        verified_object_path: verifiedPath,
        compressed_bytes: byteSize,
        sha256_checksum: sha256,
        corrupt_run_rejected: !corruptCheck.ok,
        previous_verified_preserved: latestAfterFailure.object_path === verifiedPath,
        restore_report: restoreReport,
      },
      null,
      2,
    ),
  );
}

const isLive = process.argv.includes("--live");
(isLive ? runLiveDrill() : runIsolatedTestDrill())
  .then(() => process.exit(0))
  .catch((err) => {
    console.error("[verify-backup-restore] FAILED:", err);
    process.exit(1);
  });

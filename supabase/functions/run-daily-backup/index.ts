// Automated Daily Verified Backup Edge Function (scheduled 12:00 AM IST / 18:30 UTC).
//
// Guarantees:
//  1. Backs up BOTH Supabase Postgres (all tables including saved project_github_repos &
//     task_github_prs mappings) AND Firebase Firestore application data.
//  2. Stores encrypted/compressed gzip backups in the project's PRIVATE Firebase/GCS bucket
//     (`private-backups/...` — strictly NO public download tokens).
//  3. Stages each backup first, downloads & verifies SHA-256 checksum + gzip + JSON schema
//     + referential integrity BEFORE promoting to `verified/` and updating `latest-verified.json`.
//  4. Preserves the last successful backup untouched whenever a new run fails.
//  5. Alerts all System Admins & Managing Directors via in-app notification + Resend email on failure.
//  6. Supports `action: "verify_restore"` to download & restore-test the latest verified backup
//     in an isolated verification store.

import type { SupabaseClient } from "npm:@supabase/supabase-js@2";
import { adminClient, corsHeaders, json, requireUser } from "../_shared/google-oauth.ts";
import { isInternalServiceRequest } from "../_shared/internal-auth.ts";
import { istToday, formatIstDateTime } from "../_shared/ist.ts";
import { createInAppNotification } from "../_shared/in-app-notifications.ts";
import { sendTransactionalEmail } from "../_shared/send-email.ts";
import {
  BACKUP_TABLES,
  FIRESTORE_MIRROR_COLLECTIONS,
  buildBackupArchive,
  restoreIntoTestStore,
  serializeAndCompressBackup,
  verifyCompressedBackupArchive,
  type BackupManifest,
} from "../_shared/backup-engine.ts";
import {
  deletePrivateObject,
  downloadPrivateObject,
  exportFirestoreDatabase,
  loadFirebaseAdminContext,
  mirrorCollectionToFirestore,
  readPrivateJsonObject,
  uploadPrivateObject,
} from "../_shared/firebase-storage-firestore.ts";

const LATEST_POINTER_PATH = "private-backups/latest-verified.json";

const FIRESTORE_EXCLUDED_FIELDS = new Set([
  "webhook_secret",
  "access_token_encrypted",
  "refresh_token_encrypted",
]);

function sanitizeRowForFirestore(row: Record<string, unknown> & { id: string }): Record<string, unknown> & { id: string } {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(row)) {
    if (FIRESTORE_EXCLUDED_FIELDS.has(k)) continue;
    clean[k] = v;
  }
  return clean as Record<string, unknown> & { id: string };
}

async function exportAllRows(
  admin: SupabaseClient,
  table: string,
): Promise<Record<string, unknown>[]> {
  const PAGE = 1000;
  const rows: Record<string, unknown>[] = [];

  for (let offset = 0; ; offset += PAGE) {
    // Every table in BACKUP_TABLES has a unique `id` primary key, giving strictly deterministic page boundaries.
    const { data, error } = await admin
      .from(table)
      .select("*")
      .order("id", { ascending: true })
      .range(offset, offset + PAGE - 1);

    if (error) {
      // Fail-closed: never silently drop rows or promote an incomplete backup on any export error.
      throw new Error(`Export failed for table "${table}" at offset ${offset}: ${error.message}`);
    }
    const batch = (data || []) as Record<string, unknown>[];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

async function alertAdminsOnBackupFailure(
  admin: SupabaseClient,
  opts: { runId: string; istDate: string; errorMessage: string; previousVerifiedPath: string | null },
): Promise<boolean> {
  try {
    const { data: adminRoles } = await admin
      .from("user_roles")
      .select("user_id")
      .in("role", ["system_admin", "managing_director"]);

    const adminIds = [...new Set((adminRoles || []).map((r) => String(r.user_id)))];
    if (adminIds.length === 0) return false;

    const { data: profiles } = await admin
      .from("profiles")
      .select("id, name, email")
      .in("id", adminIds);

    const title = `Daily backup failed (${opts.istDate} IST)`;
    const body =
      `Backup run ${opts.runId.slice(0, 8)} failed: ${opts.errorMessage}. ` +
      (opts.previousVerifiedPath
        ? `Previous verified backup (${opts.previousVerifiedPath}) remains preserved and untouched.`
        : "No previous verified backup pointer found.");

    let inAppSent = 0;
    for (const uid of adminIds) {
      await createInAppNotification(admin, {
        userId: uid,
        type: "system",
        title,
        body,
        actionUrl: "/integrations?section=backups",
        metadata: { run_id: opts.runId, ist_date: opts.istDate, alert_kind: "backup_failure" },
      });
      inAppSent += 1;
    }

    let emailed = false;
    const safeBody = escapeHtml(body);
    const safeRunId = escapeHtml(opts.runId);
    const safeTime = escapeHtml(formatIstDateTime(new Date().toISOString()));
    for (const p of profiles || []) {
      if (!p.email) continue;
      try {
        await sendTransactionalEmail({
          to: p.email,
          subject: `[Action Required] TaskFlow Pro ${title}`,
          html:
            `<div style="font-family:system-ui,-apple-system,sans-serif;max-width:560px;margin:0 auto;padding:24px;border:1px solid #e5e7eb;border-radius:10px">` +
            `<h2 style="margin:0 0 8px;color:#b91c1c">TaskFlow Pro Daily Backup Failed</h2>` +
            `<p style="margin:0 0 12px;color:#374151;font-size:14px">${safeBody}</p>` +
            `<p style="margin:0;color:#6b7280;font-size:12px">Run ID: <code>${safeRunId}</code> · Time: ${safeTime}</p>` +
            `</div>`,
          idempotencyKey: `backup-failure-${opts.runId}-${p.id}`,
        });
        emailed = true;
      } catch (mailErr) {
        console.warn("Backup failure email alert warning:", mailErr);
      }
    }
    return inAppSent > 0 || emailed;
  } catch (alertErr) {
    console.error("Failed to dispatch backup failure alert:", alertErr);
    return false;
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: corsHeaders });
  if (req.method !== "POST") return json({ error: "Method not allowed" }, 405);

  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const isInternal = await isInternalServiceRequest(req, serviceRoleKey);
  const admin = adminClient();
  let triggeredBy: string | null = null;

  if (!isInternal) {
    try {
      const authed = await requireUser(req);
      triggeredBy = authed.user.id;
      const { data: roles } = await admin
        .from("user_roles")
        .select("role")
        .eq("user_id", authed.user.id);
      const isAdmin = (roles || []).some(
        (r) => r.role === "system_admin" || r.role === "managing_director",
      );
      if (!isAdmin) {
        return json({ error: "Admin or Managing Director role required for backup operations" }, 403);
      }
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : "Unauthorized" }, 401);
    }
  }

  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = String(body.action || "backup").trim();

  // ── Action: status (list recent runs + latest verified manifest) ───────────
  if (action === "status") {
    const { data: runs } = await admin
      .from("backup_runs")
      .select("*")
      .order("started_at", { ascending: false })
      .limit(15);

    let latestManifest: BackupManifest | null = null;
    try {
      const fb = await loadFirebaseAdminContext();
      latestManifest = await readPrivateJsonObject<BackupManifest>(
        fb.accessToken,
        fb.bucket,
        LATEST_POINTER_PATH,
      );
    } catch {
      latestManifest = null;
    }

    return json({
      ok: true,
      schedule_cron_utc: "30 18 * * *",
      schedule_ist: "Daily at 12:00 AM IST (Asia/Kolkata)",
      latest_verified: latestManifest,
      runs: runs || [],
    });
  }

  // ── Action: verify_restore (download latest verified backup & restore-test) ─
  if (action === "verify_restore") {
    try {
      const fb = await loadFirebaseAdminContext();
      const requestedPath = body.object_path ? String(body.object_path).trim() : null;
      if (
        requestedPath &&
        (!requestedPath.startsWith("private-backups/") ||
          requestedPath.includes("..") ||
          requestedPath.includes("\\"))
      ) {
        return json({ error: "Invalid backup object_path; must be under private-backups/" }, 400);
      }
      const manifest = await readPrivateJsonObject<BackupManifest>(
        fb.accessToken,
        fb.bucket,
        LATEST_POINTER_PATH,
      );
      const targetPath = requestedPath || manifest?.object_path;
      if (!targetPath) {
        return json({ error: "No verified backup exists in private storage yet" }, 404);
      }

      const bytes = await downloadPrivateObject(fb.accessToken, fb.bucket, targetPath);
      let expectedSha: string | undefined =
        !requestedPath || manifest?.object_path === requestedPath
          ? manifest?.sha256_checksum
          : undefined;

      // For historical/custom backup object paths, require a trusted SHA-256 from its sibling manifest or backup_runs.
      if (!expectedSha && requestedPath) {
        const siblingManifestPath = requestedPath.replace(/\/backup\.json\.gz$/, "/manifest.json");
        if (siblingManifestPath !== requestedPath) {
          const siblingManifest = await readPrivateJsonObject<BackupManifest>(
            fb.accessToken,
            fb.bucket,
            siblingManifestPath,
          );
          if (siblingManifest?.object_path === requestedPath && siblingManifest.sha256_checksum) {
            expectedSha = siblingManifest.sha256_checksum;
          }
        }
        if (!expectedSha) {
          const { data: runLookup } = await admin
            .from("backup_runs")
            .select("sha256_checksum")
            .eq("verified_object_path", requestedPath)
            .eq("status", "verified")
            .maybeSingle();
          if (runLookup?.sha256_checksum) {
            expectedSha = String(runLookup.sha256_checksum);
          }
        }
        if (!expectedSha) {
          return json(
            { error: "Cannot verify custom backup object_path without a trusted SHA-256 manifest" },
            400,
          );
        }
      }

      const restoreReport = await restoreIntoTestStore(bytes, expectedSha);

      if (restoreReport.ok && restoreReport.restored_run_id) {
        await admin
          .from("backup_runs")
          .update({
            restore_verified_at: new Date().toISOString(),
            restore_verification_summary: restoreReport,
          })
          .eq("id", restoreReport.restored_run_id);
      }

      return json({
        ok: restoreReport.ok,
        bucket: fb.bucket,
        object_path: targetPath,
        restore_report: restoreReport,
      });
    } catch (err) {
      return json({ error: err instanceof Error ? err.message : String(err) }, 500);
    }
  }

  // ── Action: backup (export Postgres + Firestore -> stage -> verify -> promote)
  const istDate = istToday();
  const triggerSource = String(
    body.trigger_source || (isInternal ? "scheduled_midnight_ist" : "manual_admin"),
  );

  // Expire any stale crashed backup run older than 20 minutes so the single-active guard never deadlocks.
  const staleCutoff = new Date(Date.now() - 20 * 60_000).toISOString();
  await admin
    .from("backup_runs")
    .update({
      status: "failed",
      finished_at: new Date().toISOString(),
      error_message: "Marked failed after exceeding 20-minute execution timeout",
    })
    .in("status", ["running", "verifying"])
    .lt("started_at", staleCutoff);

  // If a secondary scheduled trigger fires after today's midnight IST backup is already verified, skip cleanly.
  if (body.skip_if_verified_today === true) {
    const { data: verifiedToday } = await admin
      .from("backup_runs")
      .select("id, verified_object_path, sha256_checksum")
      .eq("ist_date", istDate)
      .eq("status", "verified")
      .order("finished_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (verifiedToday) {
      return json({
        ok: true,
        skipped: true,
        reason: "already_verified_today",
        ist_date: istDate,
        run_id: verifiedToday.id,
        verified_object_path: verifiedToday.verified_object_path,
      });
    }
  }

  const { data: runRow, error: insErr } = await admin
    .from("backup_runs")
    .insert({
      status: "running",
      trigger_source: triggerSource,
      ist_date: istDate,
      triggered_by: triggeredBy,
    })
    .select("id")
    .single();
  if (insErr || !runRow) {
    if (insErr && /23505|idx_backup_runs_single_active|duplicate key/i.test(insErr.message)) {
      return json({
        ok: true,
        skipped: true,
        reason: "backup_already_in_progress",
        ist_date: istDate,
      });
    }
    return json({ error: `Could not create backup_runs audit record: ${insErr?.message}` }, 500);
  }
  const runId = String(runRow.id);
  let previousVerifiedPath: string | null = null;
  let stagingPath: string | null = null;
  let fbCtx: Awaited<ReturnType<typeof loadFirebaseAdminContext>> | null = null;

  try {
    fbCtx = await loadFirebaseAdminContext();
    const { accessToken, bucket, projectId } = fbCtx;

    // Preserve pointer to last known-good verified backup BEFORE touching anything.
    const previousManifest = await readPrivateJsonObject<BackupManifest>(
      accessToken,
      bucket,
      LATEST_POINTER_PATH,
    );
    previousVerifiedPath = previousManifest?.object_path ?? null;

    // 1. Export all Supabase Postgres relational tables (including saved task-to-PR mappings).
    const postgresTables: Record<string, Record<string, unknown>[]> = {};
    for (const table of BACKUP_TABLES) {
      postgresTables[table] = await exportAllRows(admin, table);
    }

    // 2. Mirror core application data (projects, tasks, repo links, task-to-PR mappings) to
    //    Firebase Firestore (strictly stripping secrets like webhook_secret) and export Firestore.
    for (const col of FIRESTORE_MIRROR_COLLECTIONS) {
      const rows = (postgresTables[col] || [])
        .filter((r): r is Record<string, unknown> & { id: string } => typeof r.id === "string")
        .map(sanitizeRowForFirestore);
      const mirrorRes = await mirrorCollectionToFirestore(accessToken, projectId, col, rows, {
        pruneStale: true,
      });
      if (mirrorRes.status === "not_provisioned") {
        throw new Error(
          `Firebase Firestore database is not provisioned for project "${projectId}"; cannot mark Firebase backup verified.`,
        );
      }
      if (mirrorRes.status === "error") {
        throw new Error(`Firebase Firestore mirror failed for "${col}": ${mirrorRes.error || "commit error"}`);
      }
    }

    const fsExport = await exportFirestoreDatabase(accessToken, projectId, [
      ...FIRESTORE_MIRROR_COLLECTIONS,
    ]);
    if (fsExport.status === "not_provisioned") {
      throw new Error(
        `Firebase Firestore database is not provisioned for project "${projectId}"; cannot export Firebase database.`,
      );
    }
    if (fsExport.status === "error") {
      throw new Error(`Firebase Firestore export failed: ${fsExport.error || "export error"}`);
    }

    // 3. Build, serialize, gzip-compress, and SHA-256 hash the unified backup archive.
    const archive = buildBackupArchive({
      runId,
      istDate,
      triggerSource,
      firebaseProjectId: projectId,
      storageBucket: bucket,
      postgresTables,
      firestoreStatus: fsExport.status,
      firestoreCollections: fsExport.collections,
      firestoreNote: fsExport.error,
    });
    const { compressed, sha256, byteSize } = await serializeAndCompressBackup(archive);

    // 4. Upload to private bucket staging path (NO public download token; previous verified backup untouched).
    stagingPath = `private-backups/staging/${istDate}/${runId}/backup.json.gz`;
    await uploadPrivateObject(accessToken, bucket, stagingPath, compressed, "application/gzip", {
      run_id: runId,
      ist_date: istDate,
      sha256,
      stage: "staging",
    });

    await admin
      .from("backup_runs")
      .update({
        status: "verifying",
        storage_bucket: bucket,
        staging_object_path: stagingPath,
        previous_verified_object_path: previousVerifiedPath,
      })
      .eq("id", runId);

    // 5. Re-download staged object from private bucket and verify checksum + gzip + JSON + integrity.
    const downloaded = await downloadPrivateObject(accessToken, bucket, stagingPath);
    const verification = await verifyCompressedBackupArchive(downloaded, sha256);
    if (!verification.ok) {
      throw new Error(`Backup verification failed: ${verification.errors.join("; ")}`);
    }

    // 6. Promotion: write verified object + manifest, then atomically flip `latest-verified.json`.
    const verifiedPath = `private-backups/verified/${istDate}/${runId}/backup.json.gz`;
    const manifestPath = `private-backups/verified/${istDate}/${runId}/manifest.json`;
    const verifiedAt = new Date().toISOString();

    await uploadPrivateObject(accessToken, bucket, verifiedPath, downloaded, "application/gzip", {
      run_id: runId,
      ist_date: istDate,
      sha256: verification.sha256,
      verified_at: verifiedAt,
    });

    const manifest: BackupManifest = {
      schema_version: archive.schema_version,
      run_id: runId,
      ist_date: istDate,
      created_at: archive.created_at,
      verified_at: verifiedAt,
      storage_bucket: bucket,
      object_path: verifiedPath,
      sha256_checksum: verification.sha256,
      byte_size: byteSize,
      postgres_table_counts: archive.postgres.table_counts,
      firestore_status: archive.firebase_firestore.status,
      firestore_collection_counts: archive.firebase_firestore.collection_counts,
      previous_verified_object_path: previousVerifiedPath,
    };

    const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest, null, 2));
    await uploadPrivateObject(accessToken, bucket, manifestPath, manifestBytes, "application/json", {
      run_id: runId,
      ist_date: istDate,
    });

    // Record verified status in backup_runs BEFORE flipping `latest-verified.json` so a DB failure
    // never leaves `latest-verified.json` pointing at a run marked failed.
    const { error: auditErr } = await admin
      .from("backup_runs")
      .update({
        status: "verified",
        finished_at: verifiedAt,
        storage_bucket: bucket,
        verified_object_path: verifiedPath,
        previous_verified_object_path: previousVerifiedPath,
        sha256_checksum: verification.sha256,
        byte_size: byteSize,
        postgres_table_counts: archive.postgres.table_counts,
        firestore_collection_counts: archive.firebase_firestore.collection_counts,
        firestore_status: archive.firebase_firestore.status,
      })
      .eq("id", runId);
    if (auditErr) {
      throw new Error(`Could not record verified backup run: ${auditErr.message}`);
    }

    // Final atomic promotion step: flip `latest-verified.json` only after archive, manifest, and DB audit succeed.
    await uploadPrivateObject(
      accessToken,
      bucket,
      LATEST_POINTER_PATH,
      manifestBytes,
      "application/json",
      {
        run_id: runId,
        ist_date: istDate,
      },
    );

    // Best-effort cleanup of the temporary staging object (never fails an already-promoted backup).
    try {
      await deletePrivateObject(accessToken, bucket, stagingPath);
    } catch (cleanupErr) {
      console.warn("Non-fatal staging cleanup warning:", cleanupErr);
    }

    return json({
      ok: true,
      run_id: runId,
      status: "verified",
      ist_date: istDate,
      bucket,
      verified_object_path: verifiedPath,
      previous_verified_object_path: previousVerifiedPath,
      sha256_checksum: verification.sha256,
      byte_size: byteSize,
      postgres_total_rows: verification.postgresTotalRows,
      firestore_status: archive.firebase_firestore.status,
      firestore_total_docs: verification.firestoreTotalDocs,
      task_pr_mappings_backed_up: verification.taskPrMappingCount,
    });
  } catch (err) {
    const errorMessage = err instanceof Error ? err.message : String(err);
    // Clean up only the unverified staging object; NEVER touch `latest-verified.json` or previous verified backups!
    if (fbCtx && stagingPath) {
      await deletePrivateObject(fbCtx.accessToken, fbCtx.bucket, stagingPath);
    }

    const alertSent = await alertAdminsOnBackupFailure(admin, {
      runId,
      istDate,
      errorMessage,
      previousVerifiedPath,
    });

    await admin
      .from("backup_runs")
      .update({
        status: "failed",
        finished_at: new Date().toISOString(),
        previous_verified_object_path: previousVerifiedPath,
        alert_sent: alertSent,
        error_message: errorMessage.slice(0, 1000),
      })
      .eq("id", runId);

    return json(
      {
        ok: false,
        run_id: runId,
        status: "failed",
        error: errorMessage,
        previous_verified_preserved: previousVerifiedPath,
        alert_sent: alertSent,
      },
      500,
    );
  }
});

import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { deriveProjectIdentifier, formatIssueKey } from "@/lib/hulyTracker";
import {
  deriveProjectKey,
  extractTaskFlowReferences,
  formatTaskIssueKey,
  matchPrToTasks,
  normalizeGitHubPrState,
  parseGitHubPrUrl,
  parseGitHubRepoInput,
  verifyGitHubWebhookSignature,
} from "../../supabase/functions/_shared/github-pr-matcher";
import {
  BACKUP_TABLES,
  buildBackupArchive,
  restoreIntoTestStore,
  serializeAndCompressBackup,
  verifyCompressedBackupArchive,
} from "../../supabase/functions/_shared/backup-engine";

const ROOT = path.resolve(__dirname, "../..");

describe("GitHub PR TaskFlow ID matching & webhook verification", () => {
  it("computes the exact same TaskFlow issue key as the frontend hulyTracker helper", () => {
    const projectName = "Marketplace Fulfillment SLA";
    const taskId = "9f1e2d3c-4b5a-6789-abcd-ef0123456789";

    const uiProjectKey = deriveProjectIdentifier(projectName, null);
    const backendProjectKey = deriveProjectKey(projectName, null);
    expect(backendProjectKey).toBe(uiProjectKey);

    const uiIssueKey = formatIssueKey(uiProjectKey, taskId);
    const backendIssueKey = formatTaskIssueKey(backendProjectKey, taskId);
    expect(backendIssueKey).toBe(uiIssueKey);
  });

  it("matches TaskFlow IDs across PR title, branch name, and description without duplicates", () => {
    const taskA = {
      id: "11111111-2222-3333-4444-555555555555",
      project_id: "proj-ops",
      issue_number: 42,
    };
    const taskB = {
      id: "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee",
      project_id: "proj-tfp",
      issue_number: null,
    };
    const projectKeyById = new Map<string, string>([
      ["proj-ops", "OPS"],
      ["proj-tfp", "TFP"],
    ]);
    const taskBKey = formatTaskIssueKey("TFP", taskB.id);

    // 1. PR Title match (also mentioned in description — must deduplicate to 1 match per task!)
    const titleMatches = matchPrToTasks(
      {
        title: "feat(ops): resolve OPS-42 SLA alerting",
        headBranch: "feat/ops-42-alerts",
        body: "Closes OPS-42 and links to task",
      },
      [taskA, taskB],
      projectKeyById,
    );
    expect(titleMatches).toHaveLength(1);
    expect(titleMatches[0]).toMatchObject({
      taskId: taskA.id,
      matchedBy: "title",
      matchedToken: "OPS-42",
    });

    // 2. Branch name match using hash-derived issue key
    const branchMatches = matchPrToTasks(
      {
        title: "Ship Huly workbench polish",
        headBranch: `feat/${taskBKey.toLowerCase()}-github-badges`,
        body: "",
      },
      [taskA, taskB],
      projectKeyById,
    );
    expect(branchMatches).toHaveLength(1);
    expect(branchMatches[0]).toMatchObject({
      taskId: taskB.id,
      matchedBy: "branch",
      matchedToken: taskBKey,
    });

    // 3. Description match with UUID & multiple tasks in a single PR
    const descMatches = matchPrToTasks(
      {
        title: "Cross-project release prep",
        headBranch: "release/v2",
        body: `Implements ${taskA.id} and closes ${taskBKey}.`,
      },
      [taskA, taskB],
      projectKeyById,
    );
    expect(descMatches).toHaveLength(2);
    expect(descMatches.map((m) => m.taskId).sort()).toEqual([taskA.id, taskB.id].sort());
    expect(descMatches.every((m) => m.matchedBy === "description")).toBe(true);

    // 4. First-task (preferred project) wins on any key collision
    const collidingLaterTask = {
      id: "99999999-2222-3333-4444-555555555555",
      project_id: "proj-ops",
      issue_number: 42,
    };
    const collisionMatches = matchPrToTasks(
      { title: "Fix OPS-42 regression" },
      [taskA, collidingLaterTask],
      projectKeyById,
    );
    expect(collisionMatches).toHaveLength(1);
    expect(collisionMatches[0].taskId).toBe(taskA.id);
  });

  it("extracts references in strict title -> branch -> description priority", () => {
    const refs = extractTaskFlowReferences({
      title: "Fix OPS-120",
      headBranch: "fix/tfp-99-retry",
      body: "Related to TSK-404040",
    });
    expect(refs.map((r) => `${r.source}:${r.token}`)).toEqual([
      "title:OPS-120",
      "branch:TFP-99",
      "description:TSK-404040",
    ]);
  });

  it("normalizes GitHub PR states accurately (open, draft, merged, closed)", () => {
    expect(normalizeGitHubPrState({ number: 1, state: "open", draft: false })).toBe("open");
    expect(normalizeGitHubPrState({ number: 2, state: "open", draft: true })).toBe("draft");
    expect(
      normalizeGitHubPrState({
        number: 3,
        state: "closed",
        merged: true,
        merged_at: "2027-01-01T10:00:00Z",
      }),
    ).toBe("merged");
    expect(
      normalizeGitHubPrState({ number: 4, state: "closed", merged: false, merged_at: null }),
    ).toBe("closed");
  });

  it("parses repo specs and GitHub PR URLs cleanly", () => {
    expect(parseGitHubRepoInput("pawanshukla500/tasflow-pro")).toEqual({
      owner: "pawanshukla500",
      repo: "tasflow-pro",
      fullName: "pawanshukla500/tasflow-pro",
    });
    expect(parseGitHubRepoInput("https://github.com/pawanshukla500/tasflow-pro.git")).toEqual({
      owner: "pawanshukla500",
      repo: "tasflow-pro",
      fullName: "pawanshukla500/tasflow-pro",
    });
    expect(parseGitHubPrUrl("https://github.com/pawanshukla500/tasflow-pro/pull/128/files")).toEqual({
      owner: "pawanshukla500",
      repo: "tasflow-pro",
      fullName: "pawanshukla500/tasflow-pro",
      prNumber: 128,
    });
    expect(() => parseGitHubPrUrl("https://example.com/not-a-pr")).toThrow();
  });

  it("verifies HMAC-SHA256 GitHub webhook signatures in constant time", async () => {
    const secret = "test-webhook-secret-999";
    const bodyBytes = new TextEncoder().encode(JSON.stringify({ action: "opened", number: 129 }));
    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"],
    );
    const sigBuf = await crypto.subtle.sign("HMAC", key, bodyBytes);
    const sigHex = [...new Uint8Array(sigBuf)].map((b) => b.toString(16).padStart(2, "0")).join("");

    expect(await verifyGitHubWebhookSignature(secret, bodyBytes, `sha256=${sigHex}`)).toBe(true);
    expect(await verifyGitHubWebhookSignature(secret, bodyBytes, `sha256=${"0".repeat(64)}`)).toBe(false);
    expect(await verifyGitHubWebhookSignature(secret, bodyBytes, null)).toBe(false);
  });
});

describe("Daily Verified Backups (12:00 AM IST) & Test-Environment Restore", () => {
  it("backs up Postgres + Firebase Firestore + task-to-PR mappings, verifies SHA-256, rejects corrupt archives, and restores cleanly", async () => {
    const postgresTables: Record<string, Record<string, unknown>[]> = {};
    for (const table of BACKUP_TABLES) postgresTables[table] = [];
    postgresTables.projects = [{ id: "p-1", name: "TaskFlow Pro", identifier: "TFP" }];
    postgresTables.tasks = [{ id: "t-1", project_id: "p-1", title: "Ship GitHub PRs", status: "in_progress" }];
    postgresTables.project_github_repos = [
      { id: "r-1", project_id: "p-1", repo_owner: "pawanshukla500", repo_name: "tasflow-pro", repo_full_name: "pawanshukla500/tasflow-pro" },
    ];
    postgresTables.task_github_prs = [
      { id: "l-1", project_id: "p-1", task_id: "t-1", repo_full_name: "pawanshukla500/tasflow-pro", pr_number: 128, pr_state: "merged" },
      { id: "l-2", project_id: "p-1", task_id: "t-1", repo_full_name: "pawanshukla500/tasflow-pro", pr_number: 129, pr_state: "open" },
    ];

    const archive = buildBackupArchive({
      runId: "run-test-001",
      istDate: "2027-01-01",
      triggerSource: "scheduled_midnight_ist",
      firebaseProjectId: "taskflow-pro-by-vb-exports",
      storageBucket: "taskflow-pro-by-vb-exports.firebasestorage.app",
      postgresTables,
      firestoreStatus: "exported",
      firestoreCollections: {
        projects: postgresTables.projects,
        tasks: postgresTables.tasks,
        project_github_repos: postgresTables.project_github_repos,
        task_github_prs: postgresTables.task_github_prs,
      },
    });

    const { compressed, sha256, byteSize } = await serializeAndCompressBackup(archive);
    expect(byteSize).toBeGreaterThan(20);
    expect(sha256).toMatch(/^[a-f0-9]{64}$/);

    const verified = await verifyCompressedBackupArchive(compressed, sha256);
    expect(verified.ok).toBe(true);
    expect(verified.taskPrMappingCount).toBe(2);
    expect(verified.orphanPrLinks).toBe(0);

    // Corrupted archive MUST be rejected so last successful backup remains preserved
    const tampered = new Uint8Array(compressed);
    tampered[tampered.length - 1] ^= 0xff;
    const tamperedCheck = await verifyCompressedBackupArchive(tampered, sha256);
    expect(tamperedCheck.ok).toBe(false);
    expect(tamperedCheck.errors[0]).toMatch(/SHA-256 mismatch/);

    // Full restore into isolated test-environment verification store
    const restored = await restoreIntoTestStore(compressed, sha256);
    expect(restored.ok).toBe(true);
    expect(restored.sha256_verified).toBe(true);
    expect(restored.referential_integrity_ok).toBe(true);
    expect(restored.task_to_pr_mappings_restored).toBe(2);
    expect(restored.restored_postgres_tables.projects).toBe(1);
    expect(restored.restored_postgres_tables.tasks).toBe(1);
    expect(restored.restored_firestore_collections.task_github_prs).toBe(2);

    // Without expected SHA-256, restore must NOT falsely claim sha256_verified: true
    const restoredNoSha = await restoreIntoTestStore(compressed);
    expect(restoredNoSha.sha256_verified).toBe(false);

    // Archive containing orphan PR links MUST fail verification (never promoted)
    const orphanArchive = buildBackupArchive({
      runId: "run-orphan",
      istDate: "2027-01-01",
      triggerSource: "test",
      firebaseProjectId: "taskflow-pro-by-vb-exports",
      storageBucket: "taskflow-pro-by-vb-exports.firebasestorage.app",
      postgresTables: {
        ...postgresTables,
        task_github_prs: [
          {
            id: "l-orphan",
            project_id: "p-1",
            task_id: "missing-task-id",
            repo_full_name: "pawanshukla500/tasflow-pro",
            pr_number: 999,
            pr_state: "open",
          },
        ],
      },
      firestoreStatus: "exported",
      firestoreCollections: {},
    });
    const orphanPack = await serializeAndCompressBackup(orphanArchive);
    const orphanVerify = await verifyCompressedBackupArchive(orphanPack.compressed, orphanPack.sha256);
    expect(orphanVerify.ok).toBe(false);
    expect(orphanVerify.orphanPrLinks).toBe(1);
    expect(orphanVerify.errors.some((e) => /orphan task_github_prs/i.test(e))).toBe(true);
  });

  it("wires 12:00 AM IST cron, private bucket security, webhook proxy, and deploy scripts", () => {
    const migration = fs.readFileSync(
      path.join(ROOT, "supabase/migrations/20270101180000_github_pr_links_and_daily_backups.sql"),
      "utf8",
    );
    expect(migration).toContain("UNIQUE (task_id, repo_full_name, pr_number)");
    expect(migration).toContain("'30 18 * * *'");
    expect(migration).toContain("daily-verified-backup-midnight-ist");
    expect(migration).toContain("REVOKE ALL ON public.github_account_connections FROM anon, authenticated");
    expect(migration).not.toMatch(/GRANT SELECT \([^)]*webhook_secret[^)]*\) ON public\.project_github_repos/s);

    const workflow = fs.readFileSync(
      path.join(ROOT, ".github/workflows/daily-backup.yml"),
      "utf8",
    );
    expect(workflow).toContain("30 18 * * *");
    expect(workflow).toContain("verify_restore");

    const nginx = fs.readFileSync(path.join(ROOT, "nginx.conf"), "utf8");
    expect(nginx).toContain("location = /api/github/webhook");
    expect(nginx).toContain("functions/v1/github-webhook");

    const deploy = fs.readFileSync(path.join(ROOT, "scripts/deploy-supabase.sh"), "utf8");
    expect(deploy).toContain("github-connect");
    expect(deploy).toContain("github-sync");
    expect(deploy).toContain("github-webhook");
    expect(deploy).toContain("run-daily-backup");
  });
});

import { useCallback, useEffect, useState } from "react";
import {
  AlertTriangle,
  BellRing,
  CheckCircle2,
  Clock,
  Database,
  HardDrive,
  Loader2,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  getBackupStatus,
  runBackupRestoreVerification,
  triggerVerifiedBackup,
  type BackupStatusResponse,
  type RestoreVerificationReport,
} from "@/lib/githubApi";
import { useAuth } from "@/contexts/AuthContext";
import { cn } from "@/lib/utils";
import { toast } from "sonner";

function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatIst(iso: string | null | undefined): string {
  if (!iso) return "—";
  try {
    return `${new Date(iso).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      dateStyle: "medium",
      timeStyle: "short",
    })} IST`;
  } catch {
    return iso;
  }
}

interface BackupStatusPanelProps {
  /** Optional preview data for localhost unauthenticated preview */
  previewData?: BackupStatusResponse;
}

/**
 * Daily Verified Backup & Disaster-Recovery Status Panel.
 * Displays the 12:00 AM IST (Asia/Kolkata) automated backup schedule, private Firebase/GCS
 * object storage path, SHA-256 verification status, preserved last-good pointer, failure alerts,
 * and Admin/MD controls to trigger a verified backup or execute a test-environment restore drill.
 */
export function BackupStatusPanel({ previewData }: BackupStatusPanelProps) {
  const { isAdminOrMD } = useAuth();
  const [status, setStatus] = useState<BackupStatusResponse | null>(previewData ?? null);
  const [loading, setLoading] = useState(!previewData);
  const [runningBackup, setRunningBackup] = useState(false);
  const [verifyingRestore, setVerifyingRestore] = useState(false);
  const [lastRestoreReport, setLastRestoreReport] = useState<RestoreVerificationReport | null>(
    null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);

  const canManage = isAdminOrMD && !previewData;

  const refreshStatus = useCallback(async () => {
    if (previewData) return;
    setLoading(true);
    setLoadError(null);
    try {
      const data = await getBackupStatus();
      setStatus(data);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : "Could not load backup status");
    } finally {
      setLoading(false);
    }
  }, [previewData]);

  useEffect(() => {
    if (!previewData) {
      void refreshStatus();
    }
  }, [previewData, refreshStatus]);

  const handleTriggerBackup = async () => {
    if (!canManage) return;
    setRunningBackup(true);
    try {
      const res = await triggerVerifiedBackup();
      toast.success(
        `Verified backup saved (${formatBytes(res.byte_size)}, ${res.postgres_total_rows} Postgres rows, ${res.task_pr_mappings_backed_up} PR links)`,
      );
      await refreshStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Backup failed — previous verified backup preserved");
      await refreshStatus();
    } finally {
      setRunningBackup(false);
    }
  };

  const handleVerifyRestore = async () => {
    if (!canManage) return;
    setVerifyingRestore(true);
    try {
      const res = await runBackupRestoreVerification();
      setLastRestoreReport(res.restore_report);
      if (res.ok) {
        toast.success(
          `Restore drill passed · ${res.restore_report.task_to_pr_mappings_restored} task-to-PR mappings restored cleanly`,
        );
      } else {
        toast.error(`Restore verification failed: ${res.restore_report.errors.join("; ")}`);
      }
      await refreshStatus();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Restore verification failed");
    } finally {
      setVerifyingRestore(false);
    }
  };

  const latest = status?.latest_verified;
  const totalPgRows = latest
    ? Object.values(latest.postgres_table_counts || {}).reduce((s, n) => s + Number(n || 0), 0)
    : 0;
  const totalFsDocs = latest
    ? Object.values(latest.firestore_collection_counts || {}).reduce((s, n) => s + Number(n || 0), 0)
    : 0;
  const prLinkCount = latest?.postgres_table_counts?.task_github_prs ?? 0;

  return (
    <div className="space-y-5" data-testid="backup-status-panel">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-primary" />
            <h2 className="text-[15px] font-semibold text-foreground tracking-tight">
              Firebase & Daily Verified Backups
            </h2>
          </div>
          <p className="text-xs text-muted-foreground max-w-2xl leading-relaxed">
            Automated background backup runs every day at{" "}
            <strong className="text-foreground">12:00 AM IST (Asia/Kolkata)</strong> (
            <code className="font-mono">30 18 * * *</code> UTC), capturing Firebase Firestore
            application data and all relational tables (including saved GitHub repo and task-to-PR
            mappings) into the private object storage bucket.
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {!previewData && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 px-2.5 text-xs cursor-pointer"
              disabled={loading}
              onClick={() => void refreshStatus()}
            >
              <RefreshCw className={cn("h-3.5 w-3.5 mr-1", loading && "animate-spin")} />
              Refresh
            </Button>
          )}
          {canManage && (
            <>
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 px-3 text-xs cursor-pointer"
                disabled={verifyingRestore || runningBackup}
                onClick={() => void handleVerifyRestore()}
              >
                {verifyingRestore ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <RotateCcw className="h-3.5 w-3.5 mr-1.5" />
                )}
                Verify Restore Drill
              </Button>
              <Button
                type="button"
                size="sm"
                className="h-8 px-3 text-xs cursor-pointer"
                disabled={runningBackup || verifyingRestore}
                onClick={() => void handleTriggerBackup()}
              >
                {runningBackup ? (
                  <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
                ) : (
                  <Play className="h-3.5 w-3.5 mr-1.5" />
                )}
                Run Verified Backup Now
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Policy / Guarantees Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="rounded-lg border border-border/75 bg-card/70 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <Clock className="h-3.5 w-3.5 text-primary" />
            <span>Schedule</span>
          </div>
          <p className="text-sm font-semibold text-foreground">12:00 AM IST Daily</p>
          <p className="text-[11px] text-muted-foreground">
            Background job (Asia/Kolkata · <code className="font-mono">30 18 * * *</code> UTC)
          </p>
        </div>

        <div className="rounded-lg border border-border/75 bg-card/70 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <HardDrive className="h-3.5 w-3.5 text-primary" />
            <span>Private Storage Bucket</span>
          </div>
          <p className="text-xs font-mono font-semibold text-foreground truncate">
            {latest?.storage_bucket || "taskflow-pro-by-vb-exports.firebasestorage.app"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Prefix <code className="font-mono">private-backups/</code> · no public tokens
          </p>
        </div>

        <div className="rounded-lg border border-border/75 bg-card/70 p-3.5 space-y-1">
          <div className="flex items-center gap-1.5 text-xs font-medium text-foreground">
            <BellRing className="h-3.5 w-3.5 text-primary" />
            <span>Verification & Failure Alerts</span>
          </div>
          <p className="text-sm font-semibold text-foreground">Stage → Verify → Promote</p>
          <p className="text-[11px] text-muted-foreground">
            Preserves last good backup on error + alerts Admins via email & inbox
          </p>
        </div>
      </div>

      {loadError && !previewData && (
        <div className="rounded-lg border border-warning/40 bg-warning/10 px-3.5 py-2.5 text-xs text-foreground flex items-center gap-2">
          <AlertTriangle className="h-4 w-4 text-warning shrink-0" />
          <span>{loadError}</span>
        </div>
      )}

      {/* Latest Verified Backup Summary */}
      {latest && (
        <div className="rounded-lg border border-success/35 bg-success/[0.06] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="h-4 w-4 text-success" />
              <span className="text-xs font-semibold text-foreground">
                Latest Verified Backup ({latest.ist_date} IST)
              </span>
            </div>
            <span className="text-[11px] font-mono-num text-muted-foreground">
              Verified {formatIst(latest.verified_at)}
            </span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div>
              <p className="text-[10.5px] text-muted-foreground">Archive Size</p>
              <p className="font-mono-num font-semibold text-foreground">
                {formatBytes(latest.byte_size)}
              </p>
            </div>
            <div>
              <p className="text-[10.5px] text-muted-foreground">Postgres Records</p>
              <p className="font-mono-num font-semibold text-foreground">{totalPgRows}</p>
            </div>
            <div>
              <p className="text-[10.5px] text-muted-foreground">Firebase Firestore</p>
              <p className="font-mono-num font-semibold text-foreground">
                {totalFsDocs} docs ({latest.firestore_status})
              </p>
            </div>
            <div>
              <p className="text-[10.5px] text-muted-foreground">Saved Task–PR Links</p>
              <p className="font-mono-num font-semibold text-foreground">{prLinkCount}</p>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-2 text-[11px] text-muted-foreground border-t border-success/20 pt-2.5">
            <div className="truncate">
              Object: <code className="font-mono text-foreground">{latest.object_path}</code>
            </div>
            <div className="truncate">
              SHA-256:{" "}
              <code className="font-mono text-foreground">
                {latest.sha256_checksum.slice(0, 24)}…
              </code>
            </div>
          </div>
        </div>
      )}

      {/* Restore Drill Verification Output */}
      {lastRestoreReport && (
        <div
          className={cn(
            "rounded-lg border p-4 space-y-2",
            lastRestoreReport.ok
              ? "border-primary/40 bg-primary/5"
              : "border-destructive/40 bg-destructive/5",
          )}
        >
          <p className="text-xs font-semibold text-foreground flex items-center gap-1.5">
            <Database className="h-3.5 w-3.5 text-primary" />
            Test-Environment Restore Drill: {lastRestoreReport.ok ? "PASSED" : "FAILED"}
          </p>
          <p className="text-[11px] text-muted-foreground">
            Run <code className="font-mono">{lastRestoreReport.restored_run_id || "unknown"}</code> ·
            SHA-256 {lastRestoreReport.sha256_verified ? "verified" : "mismatch"} · Referential
            integrity {lastRestoreReport.referential_integrity_ok ? "OK" : "errors"} ·{" "}
            <strong className="text-foreground">
              {lastRestoreReport.task_to_pr_mappings_restored} task-to-PR mappings restored
            </strong>
          </p>
          {lastRestoreReport.errors.length > 0 && (
            <ul className="list-disc pl-4 text-[11px] text-destructive space-y-0.5">
              {lastRestoreReport.errors.map((errText, idx) => (
                <li key={idx}>{errText}</li>
              ))}
            </ul>
          )}
        </div>
      )}

      {/* Recent Backup Runs Table */}
      <div className="space-y-2">
        <p className="section-label m-0">Recent Backup Runs</p>
        {loading ? (
          <p className="text-xs text-muted-foreground">Loading backup run history…</p>
        ) : !status?.runs?.length ? (
          <p className="rounded-lg border border-dashed border-border/75 bg-muted/20 px-3 py-4 text-xs text-muted-foreground">
            No backup runs recorded yet. The first automatic run executes at 12:00 AM IST, or an
            Admin can trigger one above.
          </p>
        ) : (
          <div className="rounded-lg border border-border/75 overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-muted/40 border-b border-border/70 text-[11px] text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">IST Date</th>
                  <th className="px-3 py-2 font-medium">Status</th>
                  <th className="px-3 py-2 font-medium">Trigger</th>
                  <th className="px-3 py-2 font-medium">Size</th>
                  <th className="px-3 py-2 font-medium">PR Links</th>
                  <th className="px-3 py-2 font-medium">Restore Check</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/55">
                {status.runs.map((run) => (
                  <tr key={run.id} className="hover:bg-muted/25">
                    <td className="px-3 py-2 font-mono-num whitespace-nowrap">
                      {run.ist_date}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold",
                          run.status === "verified"
                            ? "border-success/35 bg-success/12 text-success"
                            : run.status === "failed"
                              ? "border-destructive/35 bg-destructive/10 text-destructive"
                              : "border-border bg-muted text-muted-foreground",
                        )}
                      >
                        {run.status === "verified"
                          ? "Verified"
                          : run.status === "failed"
                            ? run.alert_sent
                              ? "Failed · Alert Sent"
                              : "Failed"
                            : run.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-muted-foreground whitespace-nowrap">
                      {run.trigger_source.replace(/_/g, " ")}
                    </td>
                    <td className="px-3 py-2 font-mono-num whitespace-nowrap">
                      {formatBytes(run.byte_size)}
                    </td>
                    <td className="px-3 py-2 font-mono-num whitespace-nowrap">
                      {run.postgres_table_counts?.task_github_prs ?? 0}
                    </td>
                    <td className="px-3 py-2 text-[11px] text-muted-foreground whitespace-nowrap">
                      {run.restore_verified_at ? (
                        <span className="text-success font-medium">
                          Restored OK ({formatIst(run.restore_verified_at)})
                        </span>
                      ) : run.error_message ? (
                        <span className="text-destructive truncate max-w-[200px] inline-block align-bottom">
                          {run.error_message}
                        </span>
                      ) : (
                        "—"
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

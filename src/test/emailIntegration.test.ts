import { beforeEach, describe, expect, it } from "vitest";
import {
  createLocalPreviewGmailAccount,
  disconnectEmailAccount,
  EMAIL_PROVIDER_PRESETS,
  isMissingEmailSchemaError,
  markAllInboxEmailsRead,
  sendEmailReply,
  toggleEmailAccountSync,
  updateInboxEmailFlags,
} from "@/lib/emailIntegration";

describe("emailIntegration", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("exposes Gmail OAuth and IMAP provider presets with TLS ports", () => {
    const gmailOAuth = EMAIL_PROVIDER_PRESETS.find((p) => p.id === "gmail_oauth");
    const gmailImap = EMAIL_PROVIDER_PRESETS.find((p) => p.id === "gmail_imap");
    const outlook = EMAIL_PROVIDER_PRESETS.find((p) => p.id === "outlook_imap");
    expect(gmailOAuth?.provider).toBe("gmail_oauth");
    expect(gmailImap?.imapHost).toBe("imap.gmail.com");
    expect(gmailImap?.imapPort).toBe(993);
    expect(outlook?.imapHost).toBe("outlook.office365.com");
  });

  it("detects unmigrated remote Supabase schema errors cleanly", () => {
    expect(isMissingEmailSchemaError({ code: "42P01", message: "relation does not exist" })).toBe(true);
    expect(isMissingEmailSchemaError({ code: "PGRST205", message: "Could not find the table in schema cache" })).toBe(true);
    expect(isMissingEmailSchemaError({ code: "42501", message: "permission denied" })).toBe(false);
  });

  it("connects, syncs, triages, replies, and disconnects in local preview mode", async () => {
    const { account, synced } = createLocalPreviewGmailAccount("ops@youthnic.shop", "user-1", "Ops Desk");
    expect(account.email_address).toBe("ops@youthnic.shop");
    expect(synced).toBeGreaterThanOrEqual(4);

    const storedEmails = JSON.parse(localStorage.getItem("taskflow.preview.inboxEmails.v1") || "[]");
    expect(storedEmails.length).toBeGreaterThanOrEqual(4);

    const first = storedEmails[0];
    await updateInboxEmailFlags(first.id, { is_read: true, is_starred: true }, "local_preview");
    const afterUpdate = JSON.parse(localStorage.getItem("taskflow.preview.inboxEmails.v1") || "[]");
    expect(afterUpdate[0].is_read).toBe(true);
    expect(afterUpdate[0].is_starred).toBe(true);

    const sent = await sendEmailReply(first, "Received — creating tasks now.", "local_preview");
    expect(sent?.folder).toBe("sent");
    expect(sent?.subject).toMatch(/^Re:/i);

    await markAllInboxEmailsRead(afterUpdate.map((e: { id: string }) => e.id), "local_preview");
    const afterReadAll = JSON.parse(localStorage.getItem("taskflow.preview.inboxEmails.v1") || "[]");
    expect(afterReadAll.every((e: { is_read: boolean }) => e.is_read)).toBe(true);

    await toggleEmailAccountSync(account.id, false, "local_preview");
    const afterToggle = JSON.parse(localStorage.getItem("taskflow.preview.emailAccounts.v1") || "[]");
    expect(afterToggle[0].sync_enabled).toBe(false);

    await disconnectEmailAccount(account.id, "local_preview");
    expect(JSON.parse(localStorage.getItem("taskflow.preview.emailAccounts.v1") || "[]")).toHaveLength(0);
    expect(JSON.parse(localStorage.getItem("taskflow.preview.inboxEmails.v1") || "[]")).toHaveLength(0);
  });
});

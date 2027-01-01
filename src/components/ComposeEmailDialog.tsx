import { useEffect, useRef, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Loader2, Mail, Send } from "lucide-react";
import type { ComposeEmailInput, EmailAccount } from "@/lib/emailIntegration";
import { toast } from "sonner";

interface ComposeEmailDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  accounts: EmailAccount[];
  defaultAccountId?: string | null;
  defaultTo?: string;
  defaultSubject?: string;
  linkedTaskId?: string | null;
  onSend: (input: ComposeEmailInput) => Promise<unknown>;
}

/**
 * Send a new email directly from any connected Gmail, Outlook / Microsoft 365,
 * or SMTP account inside TaskFlow Pro (Asana / Monday.com Email integration parity).
 */
export function ComposeEmailDialog({
  open,
  onOpenChange,
  accounts,
  defaultAccountId,
  defaultTo = "",
  defaultSubject = "",
  linkedTaskId = null,
  onSend,
}: ComposeEmailDialogProps) {
  const [accountId, setAccountId] = useState<string>("");
  const [to, setTo] = useState(defaultTo);
  const [cc, setCc] = useState("");
  const [subject, setSubject] = useState(defaultSubject);
  const [body, setBody] = useState("");
  const [sending, setSending] = useState(false);
  const wasOpenRef = useRef(false);

  // Reset form cleanly ONLY on closed -> open transition so background account refreshes
  // never discard the user's in-progress recipient, CC, subject, or message draft.
  useEffect(() => {
    const justOpened = open && !wasOpenRef.current;
    wasOpenRef.current = open;
    if (!justOpened) return;
    const initial =
      (defaultAccountId && accounts.some((a) => a.id === defaultAccountId)
        ? defaultAccountId
        : accounts[0]?.id) || "";
    setAccountId(initial);
    setTo(defaultTo);
    setCc("");
    setSubject(defaultSubject);
    setBody("");
  }, [open, defaultAccountId, defaultTo, defaultSubject, accounts]);

  // If accounts finished loading after the dialog opened without a selected sender, pick the first.
  useEffect(() => {
    if (!open || accountId || accounts.length === 0) return;
    setAccountId(
      defaultAccountId && accounts.some((a) => a.id === defaultAccountId)
        ? defaultAccountId
        : accounts[0].id,
    );
  }, [open, accountId, accounts, defaultAccountId]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!accountId) {
      toast.error("Connect an email account first.");
      return;
    }
    if (!to.trim() || !subject.trim() || !body.trim()) {
      toast.error("Recipient, subject, and message are required.");
      return;
    }
    setSending(true);
    try {
      await onSend({
        accountId,
        to: to.trim(),
        cc: cc.trim(),
        subject: subject.trim(),
        body: body.trim(),
        linkedTaskId,
      });
      toast.success("Email sent");
      setTo("");
      setCc("");
      setSubject("");
      setBody("");
      onOpenChange(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send email");
    } finally {
      setSending(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="max-w-lg max-h-[90dvh] flex flex-col p-0 overflow-hidden gap-0"
        data-testid="compose-email-dialog"
      >
        <DialogHeader className="px-5 py-3.5 border-b bg-card shrink-0">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-primary" />
            <DialogTitle className="text-[15px] font-semibold">Compose email</DialogTitle>
          </div>
          <DialogDescription className="text-xs">
            Send directly from your connected Gmail, Outlook, or SMTP mailbox.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="p-5 space-y-3 bg-background overflow-y-auto flex-1 min-h-0">
          <div className="space-y-1">
            <Label htmlFor="compose-from" className="text-xs">
              From
            </Label>
            <Select value={accountId} onValueChange={setAccountId}>
              <SelectTrigger id="compose-from" className="h-9 text-xs">
                <SelectValue placeholder="Choose connected mailbox" />
              </SelectTrigger>
              <SelectContent>
                {accounts.map((acc) => (
                  <SelectItem key={acc.id} value={acc.id}>
                    {acc.email_address} (
                    {acc.provider === "gmail_oauth"
                      ? "Gmail"
                      : acc.provider === "outlook_oauth"
                        ? "Outlook"
                        : "SMTP"}
                    )
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="space-y-1">
              <Label htmlFor="compose-to" className="text-xs">
                To
              </Label>
              <Input
                id="compose-to"
                required
                value={to}
                onChange={(e) => setTo(e.target.value)}
                placeholder="client@company.com"
                className="h-9 text-xs"
              />
            </div>
            <div className="space-y-1">
              <Label htmlFor="compose-cc" className="text-xs">
                CC (optional)
              </Label>
              <Input
                id="compose-cc"
                value={cc}
                onChange={(e) => setCc(e.target.value)}
                placeholder="team@company.com"
                className="h-9 text-xs"
              />
            </div>
          </div>

          <div className="space-y-1">
            <Label htmlFor="compose-subject" className="text-xs">
              Subject
            </Label>
            <Input
              id="compose-subject"
              required
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Project update or follow-up"
              className="h-9 text-xs"
            />
          </div>

          <div className="space-y-1">
            <Label htmlFor="compose-body" className="text-xs">
              Message
            </Label>
            <Textarea
              id="compose-body"
              required
              rows={6}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Write your message…"
              className="text-xs resize-y"
            />
          </div>

          <DialogFooter className="pt-2 border-t gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 text-xs cursor-pointer"
              onClick={() => onOpenChange(false)}
            >
              Cancel
            </Button>
            <Button
              type="submit"
              size="sm"
              className="h-8 text-xs cursor-pointer"
              disabled={sending || accounts.length === 0}
            >
              {sending ? (
                <Loader2 className="h-3.5 w-3.5 mr-1.5 animate-spin" />
              ) : (
                <Send className="h-3.5 w-3.5 mr-1.5" />
              )}
              Send email
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

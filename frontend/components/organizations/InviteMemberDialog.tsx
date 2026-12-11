"use client";

// Inviting a wallet, in a modal: it is one decision, taken rarely, and it does not belong
// beside the team it is about — the members page is for reading who is here, this is for
// adding someone.
//
// The form asks for nothing the API will refuse, and that is deliberate: every rule below is
// one the backend enforces (`backend/src/auth/address.ts`,
// `backend/src/routes/organizations.ts`), restated here as a disabled control or a sentence
// rather than discovered as a 400.
//
//   · Bitcoin is shown and disabled: a Bitcoin key is already a valid signer on chain, but
//     accepting means signing in, and Bitcoin sign-in is P1.
//   · An Ethereum invitation can only be a signer: payroll pays on Cardano
//     (`EMPLOYEE_NEEDS_CARDANO`).
//   · A salary belongs to an employee, is required for one and refused for anyone else
//     (`SALARY_REQUIRED`, `SALARY_NOT_EMPLOYEE`, `SALARY_ZERO`).
//
// The address itself is **not** validated here beyond being non-empty. Network, script
// addresses and the payment key hash are the API's rules, and its own sentence is what the
// field shows: duplicating them in the browser is how the two drift apart.
//
// On success the dialog does not close: the link is the point of the whole exercise, and
// Khoom sends nothing — the admin has to copy it.

import type { CreateInvitation } from "@khoom/model";
import { Check, Coins, Copy, Send, ShieldCheck, UserPlus, Wallet } from "lucide-react";
import { type ReactNode, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useInvite } from "@/hooks/api/use-organizations-api";
import { errorMessage } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { SIGN_IN_CHAINS } from "@/lib/wallets";
import { CHAIN_NAME, toApiChain, toWalletChain } from "@/network/api/chains";

/**
 * The asset a salary is paid in. ADA for now: which stablecoin test token the demo uses is
 * PRD Q5, and when it is settled it joins this list — the API already takes any `AssetUnit`.
 */
const SALARY_ASSET = { unit: "lovelace", label: "ADA", decimals: 6 } as const;

const CHAINS = (["cardano", "ethereum"] as const).map((chain) => ({
  chain,
  label: CHAIN_NAME[chain],
  available: SIGN_IN_CHAINS.includes(toWalletChain(chain)),
}));

/** A decimal a person types → the smallest unit the API stores. No floating point. */
function toQuantity(value: string, decimals: number): string | null {
  if (!/^\d+(\.\d+)?$/.test(value.trim())) return null;
  const [whole, fraction = ""] = value.trim().split(".");
  if (fraction.length > decimals) return null;
  const digits = `${whole}${fraction.padEnd(decimals, "0")}`.replace(/^0+(?=\d)/, "");
  return BigInt(digits) > 0n ? digits : null;
}

/**
 * A choice that is a surface, not a checkbox in a list. Inviting someone is three decisions —
 * which chain, what they are here, how much — and each is better answered by picking a thing
 * than by reading a label next to a box. The state is on the card: a ring when it is chosen,
 * a tick in the corner, the reason underneath when it cannot be.
 */
function Choice({
  selected,
  disabled,
  onSelect,
  icon,
  title,
  description,
  className,
}: {
  selected: boolean;
  disabled?: boolean;
  onSelect: () => void;
  icon: ReactNode;
  title: string;
  description: string;
  className?: string;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        "relative flex w-full items-start gap-3 rounded-2xl border p-3 text-left transition-all",
        "outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
        selected
          ? "border-primary bg-primary/5 ring-1 ring-primary"
          : "border-border bg-card hover:border-border hover:bg-muted/40",
        disabled && "cursor-not-allowed opacity-55 hover:bg-card",
        className,
      )}
    >
      <span
        className={cn(
          "grid size-8 shrink-0 place-items-center rounded-xl transition-colors",
          selected ? "bg-primary text-primary-foreground" : "bg-muted text-muted-foreground",
        )}
      >
        {icon}
      </span>

      <span className="min-w-0 flex-1 space-y-0.5 pr-5">
        <span className="block text-sm font-medium">{title}</span>
        <span className="block text-xs text-pretty text-muted-foreground">{description}</span>
      </span>

      <span
        aria-hidden="true"
        className={cn(
          "absolute top-3 right-3 grid size-4 place-items-center rounded-full border transition-all",
          selected ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card",
        )}
      >
        {selected ? <Check className="size-2.5" strokeWidth={3.5} /> : null}
      </span>
    </button>
  );
}

/** A labelled block of the form, so the three decisions read as three and not as six fields. */
function Step({ index, title, children }: { index: number; title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h3 className="flex items-center gap-2 text-xs font-semibold">
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-muted text-[0.625rem] font-semibold text-muted-foreground">
          {index}
        </span>
        {title}
      </h3>
      <div className="space-y-2.5 pl-7">{children}</div>
    </section>
  );
}

export function InviteMemberDialog({
  organizationId,
  open,
  onOpenChange,
}: {
  organizationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const invite = useInvite(organizationId);
  const { reset } = invite;
  const addressId = useId();
  const nameId = useId();
  const salaryId = useId();

  const [chain, setChain] = useState<"cardano" | "ethereum">("cardano");
  const [address, setAddress] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [isSigner, setIsSigner] = useState(true);
  const [isEmployee, setIsEmployee] = useState(false);
  const [salary, setSalary] = useState("");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Payroll pays on Cardano, so an Ethereum invitation cannot carry the employee role.
  const employeePossible = chain === "cardano";
  const employee = isEmployee && employeePossible;
  const quantity = employee ? toQuantity(salary, SALARY_ASSET.decimals) : null;
  const ready =
    address.trim().length > 0 &&
    displayName.trim().length > 0 &&
    (isSigner || employee) &&
    (!employee || quantity !== null);

  /** A dialog that closes and reopens starts clean, the link included. */
  function change(next: boolean) {
    if (!next) {
      setAddress("");
      setDisplayName("");
      setSalary("");
      setLink(null);
      setCopied(false);
      reset();
    }
    onOpenChange(next);
  }

  function submit() {
    const body: CreateInvitation = {
      chain: toApiChain(toWalletChain(chain)),
      address: address.trim(),
      roles: { isSigner, isEmployee: employee },
      displayName: displayName.trim(),
      ...(employee && quantity ? { salary: { unit: SALARY_ASSET.unit, quantity } } : {}),
    };
    invite.mutate(body, {
      onSuccess: (invitation) => {
        setLink(`${window.location.origin}/invite/${invitation.id}`);
        setAddress("");
        setSalary("");
      },
    });
  }

  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogContent className="max-h-[calc(100svh-4rem)] overflow-y-auto scroll-slim sm:max-w-lg">
        {link ? (
          <Done
            link={link}
            copied={copied}
            displayName={displayName}
            onCopy={() => {
              void navigator.clipboard.writeText(link).then(() => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1400);
              });
            }}
            onAnother={() => {
              setLink(null);
              setDisplayName("");
              reset();
            }}
            onClose={() => change(false)}
          />
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && !invite.isPending) submit();
            }}
            className="space-y-5"
          >
            <DialogHeader>
              <DialogTitle>Invite someone</DialogTitle>
              <DialogDescription>
                An invitation belongs to a wallet, not to a person: whoever accepts it has to hold
                that wallet. Khoom sends nothing — you get a link to pass on.
              </DialogDescription>
            </DialogHeader>

            <Step index={1} title="Which wallet">
              <div className="grid gap-2 sm:grid-cols-2">
                {CHAINS.map((option) => (
                  <Choice
                    key={option.chain}
                    selected={chain === option.chain}
                    disabled={!option.available}
                    onSelect={() => {
                      setChain(option.chain);
                      if (option.chain === "ethereum") setIsEmployee(false);
                    }}
                    icon={<ChainGlyph chain={toWalletChain(option.chain)} className="size-4" />}
                    title={option.label}
                    description={
                      option.chain === "cardano"
                        ? "Can be a signer, an employee, or both."
                        : "Approves with MetaMask — no Cardano wallet needed."
                    }
                  />
                ))}
              </div>
              <p className="flex items-center gap-2 text-xs text-pretty text-muted-foreground">
                <ChainGlyph chain="btc" className="size-3.5 shrink-0 opacity-50" />A Bitcoin key can
                already approve a spend on chain, but accepting an invitation means signing in, and
                Bitcoin sign-in is not open yet.
              </p>

              <div className="space-y-1.5 pt-1">
                <Label htmlFor={addressId}>
                  {chain === "cardano" ? "Cardano address" : "Ethereum address"}
                </Label>
                <Input
                  id={addressId}
                  value={address}
                  onChange={(event) => setAddress(event.target.value)}
                  placeholder={chain === "cardano" ? "addr_test1…" : "0x…"}
                  spellCheck={false}
                  autoComplete="off"
                  className="font-mono text-xs"
                  aria-invalid={invite.isError || undefined}
                  required
                />
                <p className="text-xs text-pretty text-muted-foreground">
                  {chain === "cardano"
                    ? "Any address of the same payment key matches, so they can accept from another account of the same wallet."
                    : "The address MetaMask signs with. Its public key is recovered when they accept."}
                </p>
              </div>
            </Step>

            <Step index={2} title="What they are here">
              <div className="grid gap-2">
                <Choice
                  selected={isSigner}
                  onSelect={() => setIsSigner(!isSigner)}
                  icon={<ShieldCheck className="size-4" />}
                  title="Signer"
                  description="One of the treasury's M-of-N. They accept by signing the invitation with this wallet, which proves the key before it can lock anything."
                />
                <Choice
                  selected={employee}
                  disabled={!employeePossible}
                  onSelect={() => setIsEmployee(!isEmployee)}
                  icon={<Wallet className="size-4" />}
                  title="Employee"
                  description={
                    employeePossible
                      ? "On payroll, paid at this address. They claim their own salary from their own wallet."
                      : "Payroll pays on Cardano, so invite an employee by a Cardano address."
                  }
                />
              </div>
              {!isSigner && !employee ? (
                <p className="text-xs text-muted-foreground">Pick at least one.</p>
              ) : null}

              <div className="space-y-1.5 pt-1">
                <Label htmlFor={nameId}>Display name</Label>
                <Input
                  id={nameId}
                  value={displayName}
                  onChange={(event) => setDisplayName(event.target.value)}
                  placeholder="Raul"
                  maxLength={80}
                  autoComplete="off"
                  required
                />
                <p className="text-xs text-muted-foreground">
                  How the team sees them. Khoom asks for no email.
                </p>
              </div>
            </Step>

            {employee ? (
              <Step index={3} title="What they are paid">
                <div className="space-y-1.5">
                  <Label htmlFor={salaryId}>Salary per month</Label>
                  {/* One control: the amount and its asset are one value, so they share a
                      border instead of sitting as a field next to a chip. */}
                  <div
                    className={cn(
                      "flex items-stretch overflow-hidden rounded-3xl border border-border bg-input",
                      "focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30",
                      salary.length > 0 && quantity === null && "border-destructive",
                    )}
                  >
                    <span className="grid place-items-center border-r border-border px-3 text-muted-foreground">
                      <Coins aria-hidden="true" className="size-4" />
                    </span>
                    <Input
                      id={salaryId}
                      value={salary}
                      onChange={(event) => setSalary(event.target.value)}
                      placeholder="2500"
                      inputMode="decimal"
                      className="h-10 flex-1 rounded-none border-0 bg-transparent tabular-nums focus-visible:border-0 focus-visible:ring-0"
                      required
                    />
                    <span className="grid shrink-0 place-items-center border-l border-border px-3.5 text-xs font-medium">
                      {SALARY_ASSET.label}
                    </span>
                  </div>
                  <p className="text-xs text-pretty text-muted-foreground">
                    {salary.length > 0 && quantity === null
                      ? "A salary is a positive amount, with at most six decimals."
                      : "Stored to the last decimal, never as a floating-point number. Each month is funded with every other salary, in one transaction."}
                  </p>
                </div>
              </Step>
            ) : null}

            {invite.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(invite.error)}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => change(false)}
                disabled={invite.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!ready || invite.isPending}
                aria-busy={invite.isPending}
              >
                <Send data-icon="inline-start" aria-hidden="true" />
                {invite.isPending ? "Creating…" : "Create invitation"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** The link, which is the whole point: Khoom delivers nothing, the admin passes it on. */
function Done({
  link,
  copied,
  displayName,
  onCopy,
  onAnother,
  onClose,
}: {
  link: string;
  copied: boolean;
  displayName: string;
  onCopy: () => void;
  onAnother: () => void;
  onClose: () => void;
}) {
  return (
    <div className="space-y-5">
      <DialogHeader>
        <DialogTitle>Send {displayName || "them"} this link</DialogTitle>
        <DialogDescription>
          Anyone may open it; only the invited wallet can take it. It stays on the members list
          until it is accepted, so you can copy it again later.
        </DialogDescription>
      </DialogHeader>

      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-2xl border border-border bg-input px-3 py-2 font-mono text-xs">
          {link}
        </code>
        <Button
          variant="outline"
          size="icon"
          aria-label="Copy the invitation link"
          onClick={onCopy}
        >
          {copied ? (
            <Check aria-hidden="true" className="text-primary" />
          ) : (
            <Copy aria-hidden="true" />
          )}
        </Button>
      </div>

      <DialogFooter>
        <Button type="button" variant="ghost" onClick={onAnother}>
          <UserPlus data-icon="inline-start" aria-hidden="true" />
          Invite another
        </Button>
        <Button type="button" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </div>
  );
}

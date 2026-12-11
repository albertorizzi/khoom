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
import { Check, Copy, Send, UserPlus } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  const signerId = useId();
  const employeeId = useId();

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

            <fieldset className="space-y-2">
              <legend className="pb-1 text-xs font-medium text-muted-foreground">Chain</legend>
              <div className="flex flex-wrap gap-2">
                {CHAINS.map((option) => (
                  <button
                    key={option.chain}
                    type="button"
                    disabled={!option.available}
                    onClick={() => {
                      setChain(option.chain);
                      if (option.chain === "ethereum") setIsEmployee(false);
                    }}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                      chain === option.chain
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card hover:bg-muted/50",
                      !option.available && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <ChainGlyph chain={toWalletChain(option.chain)} className="size-3.5" />
                    {option.label}
                  </button>
                ))}
                <span className="inline-flex items-center gap-2 rounded-full border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground">
                  <ChainGlyph chain="btc" className="size-3.5" />
                  Bitcoin — not yet
                </span>
              </div>
              <p className="text-xs text-pretty text-muted-foreground">
                A Bitcoin key can already approve a spend on chain, but accepting an invitation
                means signing in, and Bitcoin sign-in is not open yet.
              </p>
            </fieldset>

            <div className="space-y-2">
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

            <div className="space-y-2">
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
            </div>

            <fieldset className="space-y-2">
              <legend className="pb-1 text-xs font-medium text-muted-foreground">
                What they are here (at least one)
              </legend>

              <label
                htmlFor={signerId}
                className="flex cursor-pointer items-start gap-2.5 rounded-2xl border border-border bg-card px-3 py-2.5 transition-colors hover:bg-muted/40"
              >
                <Checkbox
                  id={signerId}
                  checked={isSigner}
                  onCheckedChange={(value) => setIsSigner(value === true)}
                  className="mt-0.5"
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-medium">Signer</span>
                  <span className="block text-xs text-pretty text-muted-foreground">
                    One of the treasury&apos;s M-of-N. They accept by signing the invitation with
                    this wallet, which proves the key before it can lock anything.
                  </span>
                </span>
              </label>

              <label
                htmlFor={employeeId}
                className={cn(
                  "flex items-start gap-2.5 rounded-2xl border border-border bg-card px-3 py-2.5 transition-colors",
                  employeePossible ? "cursor-pointer hover:bg-muted/40" : "opacity-55",
                )}
              >
                <Checkbox
                  id={employeeId}
                  checked={employee}
                  disabled={!employeePossible}
                  onCheckedChange={(value) => setIsEmployee(value === true)}
                  className="mt-0.5"
                />
                <span className="min-w-0 space-y-0.5">
                  <span className="block text-sm font-medium">Employee</span>
                  <span className="block text-xs text-pretty text-muted-foreground">
                    {employeePossible
                      ? "On payroll, paid at this address. They claim their own salary from their own wallet."
                      : "Payroll pays on Cardano, so invite an employee by a Cardano address."}
                  </span>
                </span>
              </label>
            </fieldset>

            {employee ? (
              <div className="space-y-2">
                <Label htmlFor={salaryId}>Salary per month</Label>
                <div className="flex items-center gap-2">
                  <Input
                    id={salaryId}
                    value={salary}
                    onChange={(event) => setSalary(event.target.value)}
                    placeholder="2500"
                    inputMode="decimal"
                    className="flex-1"
                    aria-invalid={salary.length > 0 && quantity === null ? true : undefined}
                    required
                  />
                  <span className="shrink-0 rounded-full border border-border bg-card px-3 py-1.5 text-xs font-medium">
                    {SALARY_ASSET.label}
                  </span>
                </div>
                <p className="text-xs text-pretty text-muted-foreground">
                  {salary.length > 0 && quantity === null
                    ? "A salary is a positive amount, with at most six decimals."
                    : "Stored to the last decimal, never as a floating-point number."}
                </p>
              </div>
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

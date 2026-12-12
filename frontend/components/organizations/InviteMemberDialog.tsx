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
//   · An admin is always a signer, so Signer is on and fixed while Admin is on
//     (`ADMIN_MUST_SIGN`).
//   · Ethereum and Bitcoin invitations can be admins or signers: payroll pays on Cardano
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

import type { Chain, CreateInvitation, Invitation } from "@khoom/model";
import { Check, Copy, Send, UserPlus } from "lucide-react";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import {
  useInvite,
  useReplaceInvitation,
} from "@/hooks/api/use-organizations-api";
import { salaryOptions } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";
import { assetLabel } from "@/lib/treasury";
import { cn } from "@/lib/utils";
import { SIGN_IN_CHAINS } from "@/lib/wallets";
import { CHAIN_NAME, toApiChain, toWalletChain } from "@/network/api/chains";

/** What a salary can be paid in: ADA, and tUSDM on preprod (`lib/assets.ts`). */
const SALARY_UNITS = salaryOptions();

const CHAINS = (["cardano", "ethereum", "bitcoin"] as const).map((chain) => ({
  chain,
  label: CHAIN_NAME[chain],
  available: SIGN_IN_CHAINS.includes(toWalletChain(chain)),
}));

export function InviteMemberDialog({
  organizationId,
  open,
  onOpenChange,
  initialValues,
  replacing,
}: {
  organizationId: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Existing members can accept another invitation to verify an additional role's wallet. */
  initialValues?: Partial<CreateInvitation>;
  replacing?: Invitation;
}) {
  const invite = useInvite(organizationId);
  const replace = useReplaceInvitation(organizationId);
  const mutation = replacing ? replace : invite;
  const initialSalary = initialValues?.salary;
  // An existing salary keeps its asset, even one this network no longer offers for new salaries.
  const salaryUnits =
    initialSalary && !SALARY_UNITS.includes(initialSalary.unit)
      ? [...SALARY_UNITS, initialSalary.unit]
      : SALARY_UNITS;
  const addressId = useId();
  const nameId = useId();
  const salaryId = useId();
  const signerId = useId();
  const adminId = useId();
  const employeeId = useId();

  const [chain, setChain] = useState<Chain>(initialValues?.chain ?? "cardano");
  const [address, setAddress] = useState(initialValues?.address ?? "");
  const [displayName, setDisplayName] = useState(
    initialValues?.displayName ?? "",
  );
  const [isSigner, setIsSigner] = useState(
    initialValues?.roles?.isSigner ?? true,
  );
  const [isAdmin, setIsAdmin] = useState(
    initialValues?.roles?.isAdmin ?? false,
  );
  const [isEmployee, setIsEmployee] = useState(
    initialValues?.roles?.isEmployee ?? false,
  );
  // null until the amount is edited: an existing salary is shown once its decimals are known.
  const [typedSalary, setSalary] = useState<string | null>(
    initialSalary ? null : "",
  );
  const [salaryUnit, setSalaryUnit] = useState(
    initialSalary?.unit ?? "lovelace",
  );
  // A token's decimals come from the API (its CIP-68 datum): 50 tUSDM is typed as 50.
  const format = useAssetFormat(salaryUnits);
  const salary =
    typedSalary ??
    (initialSalary && format.decimals(initialSalary.unit) !== undefined
      ? format.toInput(initialSalary.unit, initialSalary.quantity)
      : "");
  const [link, setLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  // Payroll pays on Cardano, so external signers cannot carry the employee role here.
  const employeePossible = chain === "cardano";
  const employee = isEmployee && employeePossible;
  const quantity = employee ? format.parse(salaryUnit, salary) : null;
  // An admin is always a signer: Signer is fixed on while Admin is on.
  const signer = isAdmin || isSigner;
  const ready =
    address.trim().length > 0 &&
    displayName.trim().length > 0 &&
    (signer || employee) &&
    (!employee || quantity !== null);

  /** A dialog that closes and reopens starts clean, the link included. */
  function change(next: boolean) {
    if (mutation.isPending) return;
    if (!next) {
      setAddress("");
      setDisplayName("");
      setSalary("");
      setSalaryUnit("lovelace");
      setLink(null);
      setCopied(false);
      setIsAdmin(false);
      setIsSigner(true);
      setIsEmployee(false);
      invite.reset();
      replace.reset();
    }
    onOpenChange(next);
  }

  function submit() {
    const body: CreateInvitation = {
      chain: toApiChain(toWalletChain(chain)),
      address: address.trim(),
      roles: { isAdmin, isSigner: signer, isEmployee: employee },
      displayName: displayName.trim(),
      ...(employee && quantity
        ? { salary: { unit: salaryUnit, quantity } }
        : {}),
      ...(initialValues?.twitter ? { twitter: initialValues.twitter } : {}),
      ...(initialValues?.discord ? { discord: initialValues.discord } : {}),
    };
    const options = {
      onSuccess: (invitation: Invitation) => {
        setLink(`${window.location.origin}/invite/${invitation.id}`);
        setAddress("");
        setSalary("");
      },
    };
    if (replacing)
      replace.mutate({ invitationId: replacing.id, body }, options);
    else invite.mutate(body, options);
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
            onAnother={
              replacing || initialValues
                ? undefined
                : () => {
                    setLink(null);
                    setDisplayName("");
                    setIsAdmin(false);
                    setIsSigner(true);
                    setIsEmployee(false);
                    invite.reset();
                    replace.reset();
                  }
            }
            onClose={() => change(false)}
          />
        ) : (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && !mutation.isPending) submit();
            }}
            className="flex min-w-0 flex-col gap-5"
          >
            <DialogHeader>
              <DialogTitle>
                {replacing
                  ? `Edit invitation for ${replacing.displayName}`
                  : "Invite someone"}
              </DialogTitle>
              <DialogDescription>
                {replacing
                  ? "Saving revokes the old link and creates a new invitation. Share the new link so they can accept the updated roles."
                  : initialValues
                    ? "Ask this member to accept while signed in to the same account. If using another wallet, they must link it to their account first."
                    : "An invitation belongs to a wallet: whoever accepts it has to hold that wallet. You get a link to pass on."}
              </DialogDescription>
            </DialogHeader>

            <fieldset className="space-y-2">
              <legend className="pb-1 text-xs font-medium text-muted-foreground">
                Chain
              </legend>
              <div className="flex flex-wrap gap-2">
                {CHAINS.map((option) => (
                  <button
                    key={option.chain}
                    type="button"
                    disabled={!option.available}
                    onClick={() => {
                      setChain(option.chain);
                      if (option.chain !== "cardano") setIsEmployee(false);
                    }}
                    className={cn(
                      "inline-flex items-center gap-2 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors",
                      chain === option.chain
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border bg-card hover:bg-muted/50",
                      !option.available && "cursor-not-allowed opacity-50",
                    )}
                  >
                    <ChainGlyph
                      chain={toWalletChain(option.chain)}
                      className="size-3.5"
                    />
                    {option.label}
                  </button>
                ))}
              </div>
              {chain === "bitcoin" ? (
                <p className="text-xs text-pretty text-muted-foreground">
                  Use their Legacy or SegWit payment address, not their Taproot
                  / Ordinals address.
                </p>
              ) : null}
            </fieldset>

            <div className="space-y-2">
              <Label htmlFor={addressId}>{CHAIN_NAME[chain]} address</Label>
              <Input
                id={addressId}
                value={address}
                onChange={(event) => setAddress(event.target.value)}
                placeholder={
                  chain === "cardano"
                    ? "addr_test1…"
                    : chain === "ethereum"
                      ? "0x…"
                      : "bc1q… / 3…"
                }
                spellCheck={false}
                autoComplete="off"
                className="font-mono text-xs"
                aria-invalid={mutation.isError || undefined}
                required
              />
              <p className="text-xs text-pretty text-muted-foreground">
                {chain === "cardano"
                  ? "Any address of the same payment key matches, so they can accept from another account of the same wallet."
                  : chain === "ethereum"
                    ? "The address MetaMask signs with. Its public key is recovered when they accept."
                    : "The payment address they connect with in Unisat or Xverse."}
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

            <FieldSet className="gap-3">
              <FieldLegend variant="label">
                Roles · choose at least one
              </FieldLegend>
              <FieldGroup className="gap-0 divide-y divide-border">
                <Field orientation="horizontal" className="py-3">
                  <FieldContent>
                    <FieldLabel htmlFor={adminId}>Admin</FieldLabel>
                    <FieldDescription>
                      Manages the team and prepares payments.
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id={adminId}
                    checked={isAdmin}
                    onCheckedChange={setIsAdmin}
                  />
                </Field>
                <Field
                  orientation="horizontal"
                  className="py-3"
                  data-disabled={isAdmin}
                >
                  <FieldContent>
                    <FieldLabel htmlFor={signerId}>Signer</FieldLabel>
                    <FieldDescription>
                      {isAdmin
                        ? "Admins always sign: every admin holds a key in the treasury's M-of-N."
                        : "Approves treasury operations with this wallet."}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id={signerId}
                    checked={signer}
                    disabled={isAdmin}
                    onCheckedChange={setIsSigner}
                  />
                </Field>
                <Field
                  orientation="horizontal"
                  className="py-3"
                  data-disabled={!employeePossible}
                >
                  <FieldContent>
                    <FieldLabel htmlFor={employeeId}>Employee</FieldLabel>
                    <FieldDescription>
                      {employeePossible
                        ? "Receives and claims a salary."
                        : "Requires a Cardano wallet for payroll."}
                    </FieldDescription>
                  </FieldContent>
                  <Switch
                    id={employeeId}
                    checked={employee}
                    disabled={!employeePossible}
                    onCheckedChange={setIsEmployee}
                  />
                </Field>
              </FieldGroup>
            </FieldSet>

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
                    aria-invalid={
                      salary.length > 0 && quantity === null ? true : undefined
                    }
                    required
                  />
                  <Select
                    value={salaryUnit}
                    onValueChange={(next) => {
                      setSalaryUnit(next);
                      setSalary("");
                    }}
                  >
                    <SelectTrigger
                      aria-label="Salary asset"
                      className="w-28 shrink-0"
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {salaryUnits.map((unit) => (
                        <SelectItem key={unit} value={unit}>
                          {assetLabel(unit)}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <p className="text-xs text-pretty text-muted-foreground">
                  {salary.length > 0 && quantity === null
                    ? format.inputRule(salaryUnit)
                    : "Stored to the last decimal, never as a floating-point number."}
                </p>
              </div>
            ) : null}

            {mutation.isError ? (
              <p role="alert" className="text-sm text-destructive">
                {errorMessage(mutation.error)}
              </p>
            ) : null}

            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => change(false)}
                disabled={mutation.isPending}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={!ready || mutation.isPending}
                aria-busy={mutation.isPending}
              >
                <Send data-icon="inline-start" aria-hidden="true" />
                {mutation.isPending
                  ? "Saving…"
                  : replacing
                    ? "Save invitation"
                    : "Create invitation"}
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
  onAnother?: () => void;
  onClose: () => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <DialogHeader>
        <DialogTitle className="pr-8 wrap-anywhere">
          Send {displayName || "them"} this link
        </DialogTitle>
        <DialogDescription>
          Anyone may open it; only the invited wallet can take it. It stays on
          the members list until it is accepted, so you can copy it again later.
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
        {onAnother ? (
          <Button type="button" variant="ghost" onClick={onAnother}>
            <UserPlus data-icon="inline-start" aria-hidden="true" />
            Invite another
          </Button>
        ) : null}
        <Button type="button" onClick={onClose}>
          Done
        </Button>
      </DialogFooter>
    </div>
  );
}

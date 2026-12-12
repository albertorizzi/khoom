"use client";

// New payment: two steps, Payment and Review. One recipient, one
// asset bundle, an optional purpose. No UTxO picker, datum, fee or CBOR: the backend chooses the
// treasury's inputs and fixes the outputs at the preview.
//
// Before "Create proposal" everything is local to the page: closing it forgets the form.
// After, the proposal lives on the server and its page takes over. Nothing here asks a wallet
// to sign: approvals and signatures happen on the proposal's page, once its exact fee is known.

import {
  type ApprovalMode,
  type AssetAmount,
  type SpendSummary,
  spendAssets,
  type TreasuryAccount,
} from "@khoom/model";
import { Loader2, Send } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { AppLoading } from "@/components/loading/AppLoading";
import { ApproverChoice } from "@/components/transactions/ApproverChoice";
import {
  type PaymentAssetRow,
  PaymentAssets,
  paymentAmountError,
} from "@/components/transactions/PaymentAssets";
import { ProposalFrame } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
  Fact,
  PublishBar,
  WhoPaysSection,
} from "@/components/transactions/ProposalParts";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Section, SectionHeader, SectionPanel } from "@/components/ui/section";
import { ConnectCardanoWallet } from "@/components/wallets/ConnectSigningWallet";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useMembers } from "@/hooks/api/use-organizations-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import type { AssetFormat } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";
import { addressesFor } from "@/lib/transactions";
import { fundAssets, treasuryHref } from "@/lib/treasury";

const STEPS = ["Payment", "Review"] as const;

/** A Cardano address as the model knows it. The backend checks network and key part. */
const ADDRESS = /^addr(_test)?1[02-9ac-hj-np-z]+$/;

export type PaymentPrefill = {
  recipient?: string | null;
  unit?: string | null;
  quantity?: string | null;
  purpose?: string | null;
  assets?: AssetAmount[];
};

const prefillAssets = (prefill: PaymentPrefill) =>
  prefill.assets ?? [{ unit: prefill.unit ?? "lovelace", quantity: prefill.quantity ?? "" }];

/**
 * The form starts from a prefill in base units, typed back in each asset's own unit: it waits,
 * a moment, for the decimals of the prefilled tokens.
 */
export function PaymentFlow({
  account,
  prefill,
}: {
  account: TreasuryAccount;
  prefill: PaymentPrefill;
}) {
  const format = useAssetFormat(prefillAssets(prefill).map((one) => one.unit));
  const members = useMembers(account.organizationId);
  const { data: session } = useSession();
  const me = members.data?.find((member) => member.userId === session?.userId);
  const proposer = account.settings.signers.find(
    (signer) => signer.memberId === me?.id && signer.chain === "cardano",
  );
  const ready = prefillAssets(prefill).every((one) => format.decimals(one.unit) !== undefined);
  if (!ready || members.isPending) return <AppLoading label="Opening payment…" />;
  if (members.isError || !proposer)
    return (
      <Section>
        <SectionHeader title="Could not load approvers" />
        <SectionPanel className="flex flex-col items-start gap-3 p-4">
          <p role="alert" className="text-sm text-muted-foreground">
            {members.isError
              ? errorMessage(members.error)
              : "Your Cardano signer could not be found in this treasury."}
          </p>
          <Button variant="outline" onClick={() => void members.refetch()}>
            Try again
          </Button>
        </SectionPanel>
      </Section>
    );
  return (
    <PaymentForm
      account={account}
      prefill={prefill}
      prefillFormat={format}
      proposerMemberId={proposer.memberId}
    />
  );
}

function PaymentForm({
  account,
  prefill,
  prefillFormat,
  proposerMemberId,
}: {
  account: TreasuryAccount;
  prefill: PaymentPrefill;
  prefillFormat: AssetFormat;
  proposerMemberId: string;
}) {
  const path = { organizationId: account.organizationId, accountId: account.id };
  const flow = useProposalFlow(path);
  const balance = useAccountBalance(account.id);

  const [recipient, setRecipient] = useState(prefill.recipient ?? "");
  const [rows, setRows] = useState<PaymentAssetRow[]>(() =>
    prefillAssets(prefill).map((one, id) => ({
      id,
      unit: one.unit,
      amount:
        one.quantity && /^\d+$/.test(one.quantity)
          ? prefillFormat.toInput(one.unit, one.quantity)
          : "",
    })),
  );
  const [approvalMode, setApprovalMode] = useState<ApprovalMode>("open");
  const [approverMemberIds, setApproverMemberIds] = useState([proposerMemberId]);
  const [purpose, setPurpose] = useState(prefill.purpose ?? "");
  const [touched, setTouched] = useState(false);

  const assets = useMemo(
    () => (balance.data ? fundAssets(balance.data.availableAssets, account.scriptHash) : []),
    [balance.data, account.scriptHash],
  );
  const format = useAssetFormat([...rows.map((row) => row.unit), ...assets.map((one) => one.unit)]);
  const assetAmount = format.amount;
  const recipientError =
    recipient.trim() === ""
      ? "Paste the recipient's Cardano address."
      : ADDRESS.test(recipient.trim())
        ? null
        : "That is not a Cardano address. It starts with addr1, or addr_test1 on a testnet.";
  const valid =
    !recipientError &&
    !!balance.data &&
    !balance.isError &&
    rows.every((row) => !paymentAmountError(row, assets, format)) &&
    purpose.trim().length <= 120 &&
    (approvalMode === "open" || approverMemberIds.length === account.settings.threshold);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid) return;
    flow.review({
      kind: "spend",
      approvalMode,
      approverMemberIds: approvalMode === "selected" ? approverMemberIds : undefined,
      request: {
        recipient: recipient.trim(),
        assets: rows.map((row) => ({
          unit: row.unit,
          quantity: format.parse(row.unit, row.amount)!,
        })),
        purpose: purpose.trim() || undefined,
      },
    });
  };

  const reviewed = flow.reviewed;

  return (
    <ProposalFrame
      eyebrow={account.name}
      title="New payment"
      description="Pay one recipient from this treasury. Your team approves it before anything is sent."
      closeHref={treasuryHref(path, "transactions")}
      closeLabel={`Close and go back to ${account.name}`}
      steps={STEPS}
      step={reviewed ? 1 : 0}
    >
      {reviewed && reviewed.preview.summary.kind === "spend" ? (
        <>
          <PaymentSummary account={account} summary={reviewed.preview.summary} />
          <WhoPaysSection
            treasuryName={account.name}
            preview={reviewed.preview}
            treasuryDebit={
              <span className="flex flex-col">
                {reviewed.preview.summary.treasuryDebit.map((one) => (
                  <span key={one.unit} className="font-medium tabular-nums">
                    {assetAmount(one)}
                  </span>
                ))}
                <span className="text-xs text-muted-foreground">to the recipient</span>
              </span>
            }
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} readOnly />
          <PublishBar flow={flow} what="this payment" />
        </>
      ) : (
        <form onSubmit={submit} noValidate className="flex flex-col gap-5">
          <Section>
            <SectionHeader
              icon={Send}
              title="Payment"
              description={`From ${account.name}. The treasury pays the amount and the ADA every output must carry.`}
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-5">
                <Field data-invalid={touched && recipientError ? true : undefined}>
                  <FieldLabel htmlFor="payment-recipient">Recipient</FieldLabel>
                  <Input
                    id="payment-recipient"
                    value={recipient}
                    autoFocus
                    autoComplete="off"
                    spellCheck={false}
                    placeholder="addr_test1…"
                    className="font-mono text-xs"
                    aria-invalid={touched && recipientError ? true : undefined}
                    onChange={(event) => setRecipient(event.target.value)}
                  />
                  <FieldDescription>
                    The full address, pasted. This form pays wallets, not contracts.
                  </FieldDescription>
                  {touched && recipientError ? <FieldError>{recipientError}</FieldError> : null}
                </Field>

                <PaymentAssets
                  rows={rows}
                  assets={assets}
                  onChange={setRows}
                  format={format}
                  touched={touched}
                  disabled={balance.isPending || flow.previewing}
                />
                {balance.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    Could not read available funds. {errorMessage(balance.error)}
                  </p>
                ) : null}
                <Field>
                  <FieldLabel htmlFor="payment-purpose">Purpose (optional)</FieldLabel>
                  <Input
                    id="payment-purpose"
                    value={purpose}
                    maxLength={120}
                    placeholder="December hosting"
                    onChange={(event) => setPurpose(event.target.value)}
                  />
                  <FieldDescription>
                    For your team, in Khoom. It is not written on chain and the recipient’s wallet
                    will not show it.
                  </FieldDescription>
                </Field>
              </FieldGroup>
            </SectionPanel>
          </Section>

          <ApproverChoice
            what="payment"
            signers={account.settings.signers}
            threshold={account.settings.threshold}
            proposerMemberId={proposerMemberId}
            mode={approvalMode}
            onModeChange={setApprovalMode}
            selected={approverMemberIds}
            onSelectionChange={setApproverMemberIds}
            touched={touched}
            disabled={flow.previewing}
          />

          {flow.previewError ? (
            <p role="alert" className="mt-3 text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}

          <div className="mt-4 flex justify-end">
            <Button
              type="submit"
              disabled={flow.previewing || balance.isPending || balance.isError}
              aria-busy={flow.previewing}
            >
              {flow.previewing ? (
                <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
              ) : null}
              {flow.previewing ? "Reviewing…" : "Review payment"}
            </Button>
          </div>
        </form>
      )}
    </ProposalFrame>
  );
}

function PaymentSummary({ account, summary }: { account: TreasuryAccount; summary: SpendSummary }) {
  const assetAmount = useAssetFormat([
    ...spendAssets(summary).map((one) => one.unit),
    ...summary.treasuryDebit.map((one) => one.unit),
    ...summary.treasuryRemainder.map((one) => one.unit),
  ]).amount;
  return (
    <Section>
      <SectionHeader icon={Send} title="Review the payment" />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <Fact label="Recipient">
            <span className="font-mono text-xs break-all">{summary.recipient}</span>
          </Fact>
          <Fact label="Amount">
            <span className="text-base font-semibold tabular-nums">
              {spendAssets(summary).map((one) => (
                <span key={one.unit} className="block">
                  {assetAmount(one)}
                </span>
              ))}
            </span>
          </Fact>
          {summary.accompanyingLovelace !== "0" ? (
            <Fact label="Minimum ADA added">
              <span className="tabular-nums">
                {assetAmount({ unit: "lovelace", quantity: summary.accompanyingLovelace })}
              </span>
              <span className="block text-xs text-muted-foreground">
                Added to the requested assets so the recipient’s output meets Cardano’s minimum. The
                treasury pays it.
              </span>
            </Fact>
          ) : null}
          <Fact label={`Leaves ${account.name}`}>
            {summary.treasuryDebit.map((one) => (
              <span key={one.unit} className="block font-medium tabular-nums">
                {assetAmount(one)}
              </span>
            ))}
          </Fact>
          {summary.treasuryRemainder.length > 0 ? (
            <Fact label="Comes back as change">
              {summary.treasuryRemainder.map((one) => (
                <span key={one.unit} className="block tabular-nums">
                  {assetAmount(one)}
                </span>
              ))}
              <span className="block text-xs text-muted-foreground">
                What the treasury’s selected funds hold beyond the payment returns to its address.
              </span>
            </Fact>
          ) : null}
          {summary.purpose ? <Fact label="Purpose">{summary.purpose}</Fact> : null}
        </dl>
      </SectionPanel>
    </Section>
  );
}

/**
 * The wallet that will pay the fee later, checked now without blocking anything: creating the
 * proposal needs no wallet, preparing it does.
 */
export function ProposerWallet({ account }: { account: TreasuryAccount }) {
  const { data: session } = useSession();
  const accept = useMemo(
    () =>
      addressesFor(
        session?.wallets,
        "cardano",
        account.settings.signers.filter((one) => one.chain === "cardano").map((one) => one.key),
      ),
    [session, account.settings.signers],
  );
  const signing = useSigningWallet({ chain: "cardano", accept });
  if (signing.state === "ready" || accept.length === 0) return null;
  return (
    <ConnectCardanoWallet
      state={signing.state}
      accept={accept}
      why="it prepares and pays for the transaction once the approvals are in. You can also connect it later"
    />
  );
}

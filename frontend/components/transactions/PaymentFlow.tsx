"use client";

// New payment: two steps, Payment and Review (TRANSACTIONS-PLAN §10). One recipient, one
// asset, an optional purpose. No UTxO picker, datum, fee or CBOR: the backend chooses the
// treasury's inputs and fixes the outputs at the preview.
//
// Before "Create proposal" everything is local to the page: closing it forgets the form.
// After, the proposal lives on the server and its page takes over. Nothing here asks a wallet
// to sign: approvals and signatures happen on the proposal's page, once its exact fee is known.

import type { SpendSummary, TreasuryAccount } from "@khoom/model";
import { Loader2, Send } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { ConnectCardanoWallet } from "@/components/wallets/ConnectSigningWallet";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { useSession } from "@/hooks/api/use-auth-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import { errorMessage } from "@/lib/errors";
import { addressesFor, lovelaceToAdaInput, parseAmount } from "@/lib/transactions";
import { assetAmount, assetLabel, fundAssets, treasuryHref } from "@/lib/treasury";

const STEPS = ["Payment", "Review"] as const;

/** A Cardano address as the model knows it. The backend checks network and key part. */
const ADDRESS = /^addr(_test)?1[02-9ac-hj-np-z]+$/;

export type PaymentPrefill = {
  recipient?: string | null;
  unit?: string | null;
  quantity?: string | null;
  purpose?: string | null;
};

export function PaymentFlow({
  account,
  prefill,
}: {
  account: TreasuryAccount;
  prefill: PaymentPrefill;
}) {
  const path = { organizationId: account.organizationId, accountId: account.id };
  const flow = useProposalFlow(path);
  const balance = useAccountBalance(account.id);

  const [recipient, setRecipient] = useState(prefill.recipient ?? "");
  const [unit, setUnit] = useState(prefill.unit ?? "lovelace");
  const [amount, setAmount] = useState(() =>
    prefill.quantity && /^\d+$/.test(prefill.quantity)
      ? (prefill.unit ?? "lovelace") === "lovelace"
        ? lovelaceToAdaInput(prefill.quantity)
        : prefill.quantity
      : "",
  );
  const [purpose, setPurpose] = useState(prefill.purpose ?? "");
  const [touched, setTouched] = useState(false);

  const assets = useMemo(
    () => (balance.data ? fundAssets(balance.data.availableAssets, account.scriptHash) : []),
    [balance.data, account.scriptHash],
  );
  const available = assets.find((one) => one.unit === unit)?.quantity ?? "0";
  const quantity = parseAmount(unit, amount);

  const recipientError =
    recipient.trim() === ""
      ? "Paste the recipient's Cardano address."
      : ADDRESS.test(recipient.trim())
        ? null
        : "That is not a Cardano address. It starts with addr1, or addr_test1 on a testnet.";
  const amountError =
    quantity === null
      ? unit === "lovelace"
        ? "Enter an amount in ADA, with at most six decimals."
        : "Enter a whole number of the token's smallest unit."
      : balance.data && BigInt(quantity) > BigInt(available)
        ? `More than is available: ${assetAmount({ unit, quantity: available })}.`
        : null;
  const valid = !recipientError && !amountError && purpose.trim().length <= 120;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid || quantity === null) return;
    flow.review({
      kind: "spend",
      request: {
        recipient: recipient.trim(),
        unit,
        quantity,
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
          <ApproversSection flow={flow} preview={reviewed.preview} />
          <PublishBar flow={flow} what="this payment" />
        </>
      ) : (
        <form onSubmit={submit} noValidate>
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

                <div className="grid gap-5 sm:grid-cols-[12rem_minmax(0,1fr)]">
                  <Field>
                    <FieldLabel htmlFor="payment-asset">Asset</FieldLabel>
                    {balance.isPending ? (
                      <Skeleton className="h-9 w-full rounded-3xl" />
                    ) : (
                      <Select
                        value={unit}
                        onValueChange={(next) => {
                          setUnit(next);
                          setAmount("");
                        }}
                      >
                        <SelectTrigger id="payment-asset" className="w-full">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {(assets.some((one) => one.unit === unit)
                            ? assets
                            : [{ unit, quantity: "0" }, ...assets]
                          ).map((one) => (
                            <SelectItem key={one.unit} value={one.unit}>
                              {assetLabel(one.unit)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    )}
                  </Field>
                  <Field data-invalid={touched && amountError ? true : undefined}>
                    <FieldLabel htmlFor="payment-amount">
                      {unit === "lovelace"
                        ? "Amount in ADA"
                        : "Amount, in the token's smallest unit"}
                    </FieldLabel>
                    <Input
                      id="payment-amount"
                      value={amount}
                      inputMode={unit === "lovelace" ? "decimal" : "numeric"}
                      autoComplete="off"
                      placeholder={unit === "lovelace" ? "0.00" : "0"}
                      className="tabular-nums"
                      aria-invalid={touched && amountError ? true : undefined}
                      onChange={(event) => setAmount(event.target.value)}
                    />
                    <FieldDescription>
                      {balance.isError
                        ? `Could not read what is available. ${errorMessage(balance.error)}`
                        : balance.data
                          ? `Available: ${assetAmount({ unit, quantity: available })}.${
                              unit === "lovelace"
                                ? ""
                                : " Its decimals are not known here, so the amount is in base units."
                            }`
                          : "Reading what is available…"}
                    </FieldDescription>
                    {touched && amountError ? <FieldError>{amountError}</FieldError> : null}
                  </Field>
                </div>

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

          {flow.previewError ? (
            <p role="alert" className="mt-3 text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}

          <div className="mt-4 flex justify-end">
            <Button type="submit" disabled={flow.previewing} aria-busy={flow.previewing}>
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
  return (
    <Section>
      <SectionHeader icon={Send} title="Review the payment" />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <Fact label="Recipient">
            <span className="font-mono text-xs break-all">{summary.recipient}</span>
          </Fact>
          <Fact label="Amount">
            <span className="text-base font-semibold tabular-nums">{assetAmount(summary)}</span>
          </Fact>
          {summary.accompanyingLovelace !== "0" ? (
            <Fact label="ADA sent with the token">
              <span className="tabular-nums">
                {assetAmount({ unit: "lovelace", quantity: summary.accompanyingLovelace })}
              </span>
              <span className="block text-xs text-muted-foreground">
                Every Cardano output carries some ADA. The treasury pays it.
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

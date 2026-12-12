"use client";

// Swap: two steps, Swap and Review (spec/swap.md). The proposer picks a token, buys it with ADA
// or sells it for ADA, the amount and the slippage; the backend reads the Minswap pool, prices
// the order and pays it from the treasury like any approved output. The approvers see the quote
// and the least the order accepts.
//
// As for a payment, nothing leaves the page before "Create proposal", and nothing asks a wallet
// to sign here: approvals and signatures happen on the proposal's page.

import type { TreasuryAccount } from "@khoom/model";
import { ArrowLeftRight, Loader2 } from "lucide-react";
import { type FormEvent, useMemo, useState } from "react";
import { SwapSummaryView } from "@/components/swap/SwapSummary";
import { ProposerWallet } from "@/components/transactions/PaymentFlow";
import { ProposalFrame } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useAccountBalance } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { errorMessage } from "@/lib/errors";
import { DEFAULT_SLIPPAGE, percent, SLIPPAGE_CHOICES, swapTokens } from "@/lib/swap";
import { assetLabel, treasuryHref } from "@/lib/treasury";

const STEPS = ["Swap", "Review"] as const;

type Direction = "buy" | "sell";

export function SwapFlow({ account }: { account: TreasuryAccount }) {
  const path = { organizationId: account.organizationId, accountId: account.id };
  const flow = useProposalFlow(path);
  const balance = useAccountBalance(account.id);
  const tokens = swapTokens();

  const [token, setToken] = useState(tokens[0] ?? "");
  const [direction, setDirection] = useState<Direction>("buy");
  const [amount, setAmount] = useState("");
  const [slippage, setSlippage] = useState<number>(DEFAULT_SLIPPAGE);
  const [purpose, setPurpose] = useState("");
  const [touched, setTouched] = useState(false);

  const unitIn = direction === "buy" ? "lovelace" : token;
  const unitOut = direction === "buy" ? token : "lovelace";
  const format = useAssetFormat(tokens);
  const available = useMemo(
    () => BigInt(balance.data?.availableAssets.find((one) => one.unit === unitIn)?.quantity ?? "0"),
    [balance.data, unitIn],
  );
  const quantity = format.parse(unitIn, amount);
  const amountError =
    quantity === null
      ? format.inputRule(unitIn)
      : balance.data && BigInt(quantity) > available
        ? `The treasury has ${format.amount({ unit: unitIn, quantity: available.toString() })} available.`
        : null;
  const valid = !!token && !amountError && !!balance.data && purpose.trim().length <= 120;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid || quantity === null) return;
    flow.review({
      kind: "swap",
      request: {
        unitIn,
        unitOut,
        amountIn: quantity,
        slippageBps: slippage,
        purpose: purpose.trim() || undefined,
      },
    });
  };

  const reviewed = flow.reviewed;
  const summary = reviewed?.preview.summary;

  return (
    <ProposalFrame
      eyebrow={account.name}
      title="Swap"
      description="Swap treasury funds on Minswap. Your team approves the order before anything is sent."
      closeHref={treasuryHref(path, "assets")}
      closeLabel={`Close and go back to ${account.name}`}
      steps={STEPS}
      step={reviewed ? 1 : 0}
    >
      {reviewed && summary?.kind === "swap" ? (
        <>
          <SwapSummaryView summary={summary} treasuryName={account.name} />
          <WhoPaysSection
            treasuryName={account.name}
            preview={reviewed.preview}
            treasuryDebit={
              <span className="flex flex-col">
                {summary.treasuryDebit.map((one) => (
                  <span key={one.unit} className="font-medium tabular-nums">
                    {format.amount(one)}
                  </span>
                ))}
                <span className="text-xs text-muted-foreground">
                  to the Minswap order, batcher fee and deposit included
                </span>
              </span>
            }
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} />
          <PublishBar flow={flow} what="this swap" />
        </>
      ) : tokens.length === 0 ? (
        <Section>
          <SectionHeader icon={ArrowLeftRight} title="Swap" />
          <SectionPanel divided={false} className="p-4 text-sm text-muted-foreground">
            Swaps run on preprod only for now.
          </SectionPanel>
        </Section>
      ) : (
        <form onSubmit={submit} noValidate>
          <Section>
            <SectionHeader
              icon={ArrowLeftRight}
              title="Swap"
              description={`From ${account.name}, on Minswap V2. The order also carries a 2 ADA batcher fee and a 2 ADA deposit that comes back.`}
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-5">
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
                  <Field>
                    <FieldLabel id="swap-direction">Direction</FieldLabel>
                    <ToggleGroup
                      type="single"
                      variant="outline"
                      value={direction}
                      aria-labelledby="swap-direction"
                      onValueChange={(value) => {
                        if (!value) return;
                        setDirection(value as Direction);
                        setAmount("");
                        setTouched(false);
                      }}
                    >
                      <ToggleGroupItem value="buy">
                        Buy {assetLabel(token)} with ADA
                      </ToggleGroupItem>
                      <ToggleGroupItem value="sell">
                        Sell {assetLabel(token)} for ADA
                      </ToggleGroupItem>
                    </ToggleGroup>
                  </Field>
                  <Field>
                    <FieldLabel htmlFor="swap-token">Token</FieldLabel>
                    <Select
                      value={token}
                      onValueChange={(next) => {
                        setToken(next);
                        setAmount("");
                      }}
                    >
                      <SelectTrigger id="swap-token" className="w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {tokens.map((one) => (
                          <SelectItem key={one} value={one}>
                            {assetLabel(one)}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </Field>
                </div>

                <Field data-invalid={touched && amountError ? true : undefined}>
                  <FieldLabel htmlFor="swap-amount">You swap, in {assetLabel(unitIn)}</FieldLabel>
                  <Input
                    id="swap-amount"
                    value={amount}
                    autoFocus
                    autoComplete="off"
                    inputMode="decimal"
                    placeholder="100"
                    className="tabular-nums"
                    aria-invalid={touched && amountError ? true : undefined}
                    onChange={(event) => setAmount(event.target.value)}
                  />
                  {touched && amountError ? (
                    <FieldError>{amountError}</FieldError>
                  ) : (
                    <FieldDescription>
                      {balance.data
                        ? `Available: ${format.amount({ unit: unitIn, quantity: available.toString() })}.`
                        : "Reading the treasury’s funds…"}{" "}
                      The review shows what the pool pays for it now.
                    </FieldDescription>
                  )}
                </Field>
                {balance.isError ? (
                  <p role="alert" className="text-sm text-destructive">
                    Could not read available funds. {errorMessage(balance.error)}
                  </p>
                ) : null}

                <Field>
                  <FieldLabel id="swap-slippage">Slippage</FieldLabel>
                  <ToggleGroup
                    type="single"
                    variant="outline"
                    value={String(slippage)}
                    aria-labelledby="swap-slippage"
                    onValueChange={(value) => {
                      if (value) setSlippage(Number(value));
                    }}
                  >
                    {SLIPPAGE_CHOICES.map((bps) => (
                      <ToggleGroupItem key={bps} value={String(bps)}>
                        {percent(bps)}
                      </ToggleGroupItem>
                    ))}
                  </ToggleGroup>
                  <FieldDescription>
                    How far the price may move before the order is filled. Past it, Minswap refunds
                    the order to the treasury.
                  </FieldDescription>
                </Field>

                <Field>
                  <FieldLabel htmlFor="swap-purpose">Purpose (optional)</FieldLabel>
                  <Input
                    id="swap-purpose"
                    value={purpose}
                    maxLength={120}
                    placeholder="Stablecoins for January salaries"
                    onChange={(event) => setPurpose(event.target.value)}
                  />
                  <FieldDescription>
                    For your team, in Khoom. It is not written on chain.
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
            <Button
              type="submit"
              disabled={flow.previewing || balance.isPending || balance.isError}
              aria-busy={flow.previewing}
            >
              {flow.previewing ? (
                <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
              ) : null}
              {flow.previewing ? "Quoting…" : "Review swap"}
            </Button>
          </div>
        </form>
      )}
    </ProposalFrame>
  );
}

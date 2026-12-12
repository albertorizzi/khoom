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
import { type FormEvent, useRef, useState } from "react";
import { AssetLine, TokenMark } from "@/components/assets/AssetName";
import {
  SwapAmount,
  SwapArrow,
  SwapQuickAction,
  SwapSide,
  TOKEN_PILL,
  TokenPill,
} from "@/components/swap/SwapCard";
import { SwapSummaryView } from "@/components/swap/SwapSummary";
import { ApproverChoice, useApproverChoice } from "@/components/transactions/ApproverChoice";
import { ProposerWallet } from "@/components/transactions/PaymentFlow";
import { ProposalFrame } from "@/components/transactions/ProposalFrame";
import {
  ApproversSection,
  PublishBar,
  WhoPaysSection,
} from "@/components/transactions/ProposalParts";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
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
import { useSwapQuote } from "@/hooks/api/use-swaps-api";
import { useProposalFlow } from "@/hooks/use-proposal-flow";
import { errorMessage } from "@/lib/errors";
import {
  DEFAULT_SLIPPAGE,
  percent,
  SLIPPAGE_CHOICES,
  swapShare,
  swapShortfall,
  swapTokens,
} from "@/lib/swap";
import { assetLabel, treasuryHref } from "@/lib/treasury";
import { cn } from "@/lib/utils";

const STEPS = ["Swap", "Review"] as const;

type Direction = "buy" | "sell";

export function SwapFlow({ account }: { account: TreasuryAccount }) {
  const path = { organizationId: account.organizationId, accountId: account.id };
  const flow = useProposalFlow(path);
  const balance = useAccountBalance(account.id);
  const approvers = useApproverChoice(account);
  const tokens = swapTokens();

  const [token, setToken] = useState(tokens[0] ?? "");
  const [direction, setDirection] = useState<Direction>("buy");
  const [amount, setAmount] = useState("");
  // The amount the live quote is asked for: the typed one, 400 ms after the last keystroke.
  const [quotedAmount, setQuotedAmount] = useState("");
  const quoteTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [slippage, setSlippage] = useState<number>(DEFAULT_SLIPPAGE);
  const [purpose, setPurpose] = useState("");
  const [touched, setTouched] = useState(false);

  const unitIn = direction === "buy" ? "lovelace" : token;
  const unitOut = direction === "buy" ? token : "lovelace";
  const format = useAssetFormat(tokens);
  const held = (unit: string) =>
    BigInt(balance.data?.availableAssets.find((one) => one.unit === unit)?.quantity ?? "0");
  const available = held(unitIn);
  const quantity = format.parse(unitIn, amount);
  const shortfall =
    quantity === null || !balance.data
      ? null
      : swapShortfall(unitIn, BigInt(quantity), available, held("lovelace"));
  const amountError =
    quantity === null
      ? format.inputRule(unitIn)
      : shortfall?.kind === "order_ada"
        ? `The order also takes 4 ADA (batcher fee and deposit), and the treasury has ${format.amount({ unit: "lovelace", quantity: held("lovelace").toString() })} available.`
        : shortfall?.kind === "amount"
          ? unitIn === "lovelace"
            ? `You can swap up to ${format.amount({ unit: unitIn, quantity: shortfall.max.toString() })}: the order also takes 4 ADA, its batcher fee and deposit, and the Khoom fee up to 0.3%.`
            : `The treasury has ${format.amount({ unit: unitIn, quantity: available.toString() })} available.`
          : null;
  const valid =
    !!token && !amountError && !!balance.data && purpose.trim().length <= 120 && approvers.complete;

  const quotedQuantity = format.parse(unitIn, quotedAmount);
  const quote = useSwapQuote(
    token && quotedQuantity !== null
      ? { unitIn, unitOut, amountIn: quotedQuantity, slippageBps: slippage }
      : null,
  );
  // The quote on screen: the last one for this pair, kept while the next one is read.
  const shown =
    quantity !== null && quote.data?.unitIn === unitIn && quote.data.unitOut === unitOut
      ? quote.data
      : null;
  const settling =
    !!shown && (shown.amountIn !== quantity || shown.slippageBps !== slippage || quote.isFetching);
  const quoteError = quantity !== null && amount === quotedAmount && quote.isError;

  /** Sets the amount; the quote follows 400 ms later, or at once (`now`) for a whole value. */
  const changeAmount = (next: string, now = false) => {
    setAmount(next);
    clearTimeout(quoteTimer.current);
    if (now) setQuotedAmount(next);
    else quoteTimer.current = setTimeout(() => setQuotedAmount(next), 400);
  };
  const flip = () => {
    setDirection(direction === "buy" ? "sell" : "buy");
    changeAmount("", true);
    setTouched(false);
  };
  const pickToken = (next: string) => {
    setToken(next);
    changeAmount("", true);
  };
  const fill = (share: "half" | "max") => {
    const quantity = swapShare(unitIn, available, share);
    if (quantity !== null) changeAmount(format.toInput(unitIn, quantity.toString()), true);
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    if (!valid || quantity === null) return;
    flow.review({
      kind: "swap",
      ...approvers.body,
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
                  <AssetLine key={one.unit} unit={one.unit} className="font-medium tabular-nums">
                    {format.amount(one)}
                  </AssetLine>
                ))}
                <span className="text-xs text-muted-foreground">
                  to the Minswap order, batcher fee and deposit included
                </span>
              </span>
            }
          >
            <ProposerWallet account={account} />
          </WhoPaysSection>
          <ApproversSection flow={flow} preview={reviewed.preview} readOnly />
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
              description={`From ${account.name}, on Minswap V2.`}
            />
            <SectionPanel divided={false} className="p-4">
              <FieldGroup className="gap-5">
                <div className="flex flex-col">
                  <SwapSide
                    label="You pay"
                    labelFor="swap-amount"
                    invalid={touched && !!amountError}
                    actions={
                      <>
                        <SwapQuickAction
                          disabled={!balance.data || swapShare(unitIn, available, "half") === null}
                          onClick={() => fill("half")}
                        >
                          Half
                        </SwapQuickAction>
                        <SwapQuickAction
                          disabled={!balance.data || swapShare(unitIn, available, "max") === null}
                          onClick={() => fill("max")}
                        >
                          Max
                        </SwapQuickAction>
                      </>
                    }
                    amount={
                      <input
                        id="swap-amount"
                        value={amount}
                        // biome-ignore lint/a11y/noAutofocus: the amount is what this page is for, as before.
                        autoFocus
                        autoComplete="off"
                        inputMode="decimal"
                        placeholder="0.0"
                        aria-invalid={touched && amountError ? true : undefined}
                        aria-describedby="swap-amount-note"
                        onChange={(event) => changeAmount(event.target.value)}
                        className="w-full min-w-0 bg-transparent text-3xl font-semibold tracking-tight tabular-nums outline-none placeholder:text-muted-foreground/50 sm:text-4xl"
                      />
                    }
                    token={
                      direction === "buy" ? (
                        <TokenPill unit="lovelace" />
                      ) : (
                        <TokenSelect tokens={tokens} value={token} onChange={pickToken} />
                      )
                    }
                    balance={
                      balance.data
                        ? format.amount({ unit: unitIn, quantity: available.toString() })
                        : "…"
                    }
                    note={
                      <span
                        id="swap-amount-note"
                        className={touched && amountError ? "text-destructive" : undefined}
                      >
                        {touched && amountError
                          ? amountError
                          : `${
                              direction === "buy"
                                ? "Plus 2 ADA batcher fee and 2 ADA deposit that comes back"
                                : "Plus 4 ADA: 2 ADA batcher fee and a 2 ADA deposit that comes back"
                            }${
                              shown?.khoomFee
                                ? `, and a ${format.amount({ unit: "lovelace", quantity: shown.khoomFee.amount })} Khoom fee (${percent(shown.khoomFee.bps)}).`
                                : "."
                            }`}
                      </span>
                    }
                  />
                  <div className="relative z-10 -my-3.5 flex justify-center">
                    <SwapArrow
                      onClick={flip}
                      label={`Swap ${assetLabel(unitOut)} for ${assetLabel(unitIn)} instead`}
                    />
                  </div>
                  <SwapSide
                    label="You receive"
                    amount={
                      <SwapAmount
                        muted={!shown}
                        className={cn("transition-opacity", settling && "opacity-50")}
                      >
                        {shown
                          ? format.figure({ unit: unitOut, quantity: shown.expectedOut })
                          : "0.0"}
                      </SwapAmount>
                    }
                    token={
                      direction === "buy" ? (
                        <TokenSelect tokens={tokens} value={token} onChange={pickToken} />
                      ) : (
                        <TokenPill unit="lovelace" />
                      )
                    }
                    balance={
                      balance.data
                        ? format.amount({ unit: unitOut, quantity: held(unitOut).toString() })
                        : "…"
                    }
                    note={
                      <span
                        aria-live="polite"
                        className={quoteError ? "text-destructive" : undefined}
                      >
                        {quoteError ? (
                          errorMessage(quote.error)
                        ) : shown ? (
                          <>
                            At least{" "}
                            <span className="font-medium text-foreground tabular-nums">
                              {format.amount({ unit: unitOut, quantity: shown.minimumReceive })}
                            </span>{" "}
                            with {percent(shown.slippageBps)} slippage. Price impact{" "}
                            {percent(shown.priceImpactBps)}.
                          </>
                        ) : quantity !== null ? (
                          "Reading the Minswap pool…"
                        ) : (
                          "Priced from the Minswap pool as you type."
                        )}
                      </span>
                    }
                  />
                </div>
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

          <div className="mt-5">
            <ApproverChoice
              what="swap"
              signers={approvers.signers}
              threshold={approvers.threshold}
              proposerMemberId={approvers.proposerMemberId}
              mode={approvers.mode}
              onModeChange={approvers.setMode}
              selected={approvers.selected}
              onSelectionChange={approvers.setSelected}
              touched={touched}
              disabled={flow.previewing}
            />
          </div>

          {flow.previewError ? (
            <p role="alert" className="mt-3 text-sm text-pretty text-destructive">
              {errorMessage(flow.previewError)}
            </p>
          ) : null}

          <div className="mt-4">
            <Button
              type="submit"
              size="lg"
              className="h-12 w-full rounded-full text-base"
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

/** The token side's pill: a select of the tokens the form offers, worn as a pill. */
function TokenSelect({
  tokens,
  value,
  onChange,
}: {
  tokens: readonly string[];
  value: string;
  onChange: (unit: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label="Token" className={cn(TOKEN_PILL, "data-[size=default]:h-11")}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {tokens.map((one) => (
          <SelectItem key={one} value={one}>
            <TokenMark unit={one} className="size-6" />
            {assetLabel(one)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

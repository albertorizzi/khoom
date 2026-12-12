"use client";

// Pieces every proposal screen shares: a labelled fact row, the participant chip, who
// approves (with "Change approvers"), who pays what, and the footer that publishes.

import type { Participant, SignerRef, TransactionPreview } from "@khoom/model";
import { Loader2, Users, Wallet } from "lucide-react";
import type { ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import type { ProposalFlow } from "@/hooks/use-proposal-flow";
import { errorMessage } from "@/lib/errors";
import { ada } from "@/lib/treasury";
import { cn } from "@/lib/utils";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";

/** One labelled line of a summary: the label left, the value right (stacked on mobile). */
export function Fact({
  label,
  children,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "flex flex-col gap-0.5 px-3.5 py-3 sm:flex-row sm:items-baseline sm:gap-4",
        className,
      )}
    >
      <dt className="shrink-0 text-xs text-muted-foreground sm:w-44">{label}</dt>
      <dd className="min-w-0 flex-1 text-sm">{children}</dd>
    </div>
  );
}

/** "Alice · Cardano", with the chain's glyph. */
export function SignerName({ signer }: { signer: Pick<SignerRef, "displayName" | "chain"> }) {
  return (
    <span className="inline-flex items-center gap-1.5">
      <ChainGlyph chain={toWalletChain(signer.chain)} className="size-3.5" />
      <span className="font-medium">{signer.displayName}</span>
      <span className="text-muted-foreground">· {CHAIN_NAME[signer.chain]}</span>
    </span>
  );
}

/**
 * Who approves: the group the preview chose, exactly `threshold` signers with the proposer
 * first. "Change approvers" opens every signer of the treasury with exactly M selectable and
 * the proposer fixed on; applying it previews again. The API checks the group again, whatever
 * the checkboxes allowed.
 */
export function ApproversSection({
  flow,
  preview,
  readOnly = false,
}: {
  flow: ProposalFlow;
  preview: TransactionPreview;
  readOnly?: boolean;
}) {
  const { draft, setDraft } = flow;
  const proposer = preview.participants.find((one) => one.isProposer);
  const current = preview.participants.map((one) => one.memberId);
  const editing = draft !== null;
  const changed =
    editing &&
    (draft.length !== current.length || draft.some((memberId) => !current.includes(memberId)));

  const toggle = (memberId: string, on: boolean) => {
    if (!draft) return;
    setDraft(on ? [...draft, memberId] : draft.filter((one) => one !== memberId));
  };

  if (preview.approvalMode === "open")
    return (
      <Section>
        <SectionHeader
          icon={Users}
          title="Open approval"
          count={`${preview.threshold} of ${preview.eligibleApprovers.length}`}
          description="The first verified participants fill the group. Availability and final transaction signatures are separate steps."
        />
        <SectionPanel>
          {preview.eligibleApprovers.map((signer) => (
            <SectionRow key={signer.memberId}>
              <span className="flex-1 text-sm">
                <SignerName signer={signer} />
              </span>
              <span className="text-xs text-muted-foreground">
                {signer.memberId === proposer?.memberId
                  ? "Proposer · always required"
                  : "Eligible to participate"}
              </span>
            </SectionRow>
          ))}
          <p className="px-3.5 py-3 text-xs text-pretty text-muted-foreground">
            Once {preview.threshold} participants are in, the group is fixed. Selected Cardano
            signers must then sign the prepared transaction.
          </p>
        </SectionPanel>
      </Section>
    );

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Who approves"
        count={`${preview.threshold} of ${preview.eligibleApprovers.length}`}
        description={
          preview.threshold === 1
            ? "One signature is enough: yours, when you sign the transaction."
            : "Ethereum and Bitcoin signers approve first, from the proposal's page. Then the Cardano signers sign the transaction."
        }
        action={
          readOnly ? null : editing ? (
            <Button variant="ghost" size="sm" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          ) : preview.eligibleApprovers.length > preview.threshold ? (
            <Button variant="outline" size="sm" onClick={() => setDraft(current)}>
              Change approvers
            </Button>
          ) : null
        }
      />
      <SectionPanel>
        {editing ? (
          <>
            <p className="px-3.5 py-2.5 text-xs text-pretty text-muted-foreground">
              Choose exactly {preview.threshold}. You are always one of them: you prepare and sign
              the transaction. The group is fixed once the proposal is created.
            </p>
            {[...preview.eligibleApprovers]
              .sort((a, b) => a.index - b.index)
              .map((signer) => {
                const isProposer = signer.memberId === proposer?.memberId;
                const checked = draft.includes(signer.memberId);
                const full = draft.length >= preview.threshold;
                const id = `approver-${signer.memberId}`;
                return (
                  <label
                    key={signer.memberId}
                    htmlFor={id}
                    className={cn(
                      "flex cursor-pointer items-center gap-3 px-3.5 py-3 text-sm",
                      (isProposer || (!checked && full)) && "cursor-not-allowed opacity-60",
                    )}
                  >
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={isProposer || (!checked && full)}
                      onCheckedChange={(value) => toggle(signer.memberId, value === true)}
                    />
                    <span className="flex-1">
                      <SignerName signer={signer} />
                    </span>
                    {isProposer ? <Badge variant="secondary">You, proposer</Badge> : null}
                  </label>
                );
              })}
            <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5">
              <span className="text-xs text-muted-foreground tabular-nums">
                {draft.length} of {preview.threshold} chosen
              </span>
              <Button
                size="sm"
                disabled={!changed || draft.length !== preview.threshold || flow.previewing}
                aria-busy={flow.previewing}
                onClick={() => flow.applyApprovers(draft)}
              >
                {flow.previewing ? "Updating…" : "Use these approvers"}
              </Button>
            </div>
          </>
        ) : (
          preview.participants.map((participant) => (
            <ParticipantLine key={participant.memberId} participant={participant} />
          ))
        )}
      </SectionPanel>
    </Section>
  );
}

function ParticipantLine({ participant }: { participant: Participant }) {
  return (
    <SectionRow>
      <span className="flex-1 text-sm">
        <SignerName signer={participant} />
      </span>
      <span className="text-xs text-muted-foreground">
        {participant.isProposer
          ? "Proposes, prepares and signs"
          : participant.chain === "cardano"
            ? "Signs the transaction"
            : "Approves first"}
      </span>
    </SectionRow>
  );
}

/**
 * The two sources of money, kept apart: what leaves the treasury, and what the proposer's
 * Cardano wallet pays when they prepare the transaction.
 */
export function WhoPaysSection({
  treasuryName,
  treasuryDebit,
  preview,
  children,
}: {
  treasuryName: string;
  /** "120.00 ADA to the recipient", or "Nothing: only the settings move". */
  treasuryDebit: ReactNode;
  preview: TransactionPreview;
  /** Below the rows: the wallet connection check. */
  children?: ReactNode;
}) {
  return (
    <Section>
      <SectionHeader icon={Wallet} title="Who pays what" />
      <SectionPanel>
        <dl className="divide-y divide-border/60">
          <Fact label={`From ${treasuryName}`}>{treasuryDebit}</Fact>
          <Fact label="From your Cardano wallet">
            Network fee, about {ada(preview.estimatedFee)} (an estimate: the exact fee is shown
            before you sign). {ada(preview.collateral)} of collateral must be set in the wallet; it
            is not spent.
          </Fact>
        </dl>
        {children ? <div className="px-3.5 py-3">{children}</div> : null}
      </SectionPanel>
    </Section>
  );
}

/** The review's last word and its two buttons: back to the form, or create the proposal. */
export function PublishBar({
  flow,
  what,
  action = "Create proposal",
}: {
  flow: ProposalFlow;
  what: string;
  /** The button's words: "Propose run". */
  action?: string;
}) {
  // After PREVIEW_STALE the request is reviewed again; if that fails too, the old review must
  // not be published.
  const blocked =
    flow.draft !== null || flow.previewing || (flow.stale && flow.previewError !== null);
  return (
    <div className="flex flex-col gap-3">
      {flow.stale ? (
        <p
          role="alert"
          className="rounded-2xl border border-border/60 bg-primary/5 px-3.5 py-3 text-sm text-pretty"
        >
          The terms changed since your review: the treasury’s funds, the minimum ADA or its settings
          moved. Nothing was created. Check the updated review above, then create the proposal
          again.
        </p>
      ) : null}
      {flow.createError ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {errorMessage(flow.createError)}
        </p>
      ) : null}
      {flow.previewError ? (
        <p role="alert" className="text-sm text-pretty text-destructive">
          {errorMessage(flow.previewError)}
        </p>
      ) : null}
      <p className="text-sm text-pretty text-muted-foreground">
        Creating the proposal does not send anything. Your team must approve {what} first; the funds
        it uses are set aside until then.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" onClick={flow.back} disabled={flow.creating}>
          Back
        </Button>
        <Button
          onClick={flow.publish}
          disabled={blocked || flow.creating}
          aria-busy={flow.creating}
          title={flow.draft !== null ? "Apply or cancel the approver change first." : undefined}
        >
          {flow.creating ? (
            <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
          ) : null}
          {flow.creating ? "Creating…" : action}
        </Button>
      </div>
    </div>
  );
}

"use client";

// Creating a treasury, the five steps before the signature: Name → Who signs → How many
// signatures → Spend rules (optional) → Review. The sixth, Sign and confirm, is
// `CreationProgress`: once the backend has built the transaction, the URL names the new account
// and its transaction, and from then on the page reads its state from the server, so closing
// the tab loses nothing.
//
// What lives here is only the user's choices, in component state: nothing is stored until
// "Build the transaction", and a preview stores nothing either. Each rule the API enforces is
// restated where the choice is made — the user is a fixed signer because they sign the
// creation; at least one signer must be on Cardano; the threshold is 1 … N — so a refusal from
// the API is the exception, and when it comes it is shown on the step, in words
// (`lib/errors.ts`).

import type { Invitation, OrganizationSummary, PreviewAccount } from "@khoom/model";
import {
  ArrowLeft,
  ArrowRight,
  Ban,
  Clock,
  Coins,
  KeyRound,
  ListChecks,
  Loader2,
  PenLine,
  RotateCw,
  ShieldCheck,
  TriangleAlert,
  Type,
  UserPlus,
  Users,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { type FormEvent, type ReactNode, useMemo, useState } from "react";
import { InviteMemberDialog } from "@/components/organizations/InviteMemberDialog";
import { SpendRulesFields } from "@/components/treasury/SpendRulesFields";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
import { Section, SectionHeader, SectionPanel, SectionRow } from "@/components/ui/section";
import { Skeleton } from "@/components/ui/skeleton";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { ConnectCardanoWallet } from "@/components/wallets/ConnectSigningWallet";
import { useAccountPreview, useCreateAccount } from "@/hooks/api/use-accounts-api";
import { useAssetFormat } from "@/hooks/api/use-assets-api";
import { useSigningWallet } from "@/hooks/use-signing-wallet";
import { useTreasurySigners } from "@/hooks/use-treasury-signers";
import type { AssetFormat } from "@/lib/assets";
import { errorMessage } from "@/lib/errors";
import { shortAddress } from "@/lib/format";
import {
  draftUnit,
  EMPTY_RULES,
  type RulesDraft,
  ruleSentence,
  rulesFromDraft,
  ruleUnits,
} from "@/lib/spend-rules";
import {
  ada,
  CREATE_BLOCKER_SENTENCE,
  type EligibleSigner,
  estimatedCreationDebit,
  majority,
  thresholdSentence,
} from "@/lib/treasury";
import { cn } from "@/lib/utils";
import { CHAIN_NAME, toWalletChain } from "@/network/api/chains";
import { SummaryPanel } from "./SummaryPanel";
import { REVIEW_STEP, WizardFrame, type WizardStep } from "./WizardFrame";

const NAME_EXAMPLES = ["Operations", "Payroll reserve", "Grants", "Community fund"] as const;
const NAME_MAX = 80;

export function CreateTreasuryWizard({ organization }: { organization: OrganizationSummary }) {
  const router = useRouter();
  const { signers, me, pending, blocker, isPending, error, session, refresh } =
    useTreasurySigners(organization);

  const [step, setStep] = useState<WizardStep>(0);
  const [name, setName] = useState("");
  /** The other signers ticked; the user is always in. */
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  /** Null until the user picks: it then follows the majority of whoever is chosen. */
  const [chosenThreshold, setChosenThreshold] = useState<number | null>(null);
  const [rulesDraft, setRulesDraft] = useState<RulesDraft>(EMPTY_RULES);
  const [buildError, setBuildError] = useState<string | null>(null);
  const [collecting, setCollecting] = useState(false);

  const preview = useAccountPreview(organization.id);
  const create = useCreateAccount(organization.id);

  const chosen = signers.filter((one) => one.isMe || picked.has(one.memberId));
  const threshold = Math.min(
    Math.max(chosenThreshold ?? majority(chosen.length), 1),
    chosen.length,
  );

  // The creator signs with their own Cardano key: the session's Cardano addresses of that key
  // will do, whichever of them the wallet is on (`useSigningWallet`).
  const accept = useMemo(
    () =>
      (session?.wallets ?? [])
        .filter((wallet) => wallet.chain === "cardano" && wallet.key === me?.key)
        .map((wallet) => wallet.address),
    [session, me?.key],
  );
  const signing = useSigningWallet({ chain: "cardano", accept });

  const rulesFormat = useAssetFormat([draftUnit(rulesDraft)]);
  const rules = rulesFromDraft(rulesDraft, rulesFormat);
  const request: PreviewAccount = {
    signerMemberIds: chosen.map((one) => one.memberId),
    threshold,
    stake: "self",
    spendRules: rules.rules ?? [],
  };

  const summary = (
    <SummaryPanel
      name={name}
      signers={step >= REVIEW_STEP && preview.data ? preview.data.signers : step >= 1 ? chosen : []}
      threshold={step >= 2 ? threshold : null}
      spendRules={
        step >= REVIEW_STEP && preview.data
          ? preview.data.spendRules
          : step >= 3
            ? (rules.rules ?? undefined)
            : undefined
      }
      cost={step >= REVIEW_STEP ? preview.data?.cost : undefined}
      loading={step === REVIEW_STEP && (preview.isPending || preview.isIdle)}
    />
  );

  if (isPending || error || blocker || !organization.roles.isAdmin) {
    return (
      <WizardFrame organization={organization} step={0} summary={summary}>
        {isPending ? (
          <Skeleton className="h-72 w-full rounded-3xl" />
        ) : (
          <Section>
            <SectionPanel>
              <Empty className="p-8">
                <EmptyHeader>
                  <EmptyMedia variant="icon">
                    <Ban aria-hidden="true" />
                  </EmptyMedia>
                  <EmptyTitle>Not possible yet</EmptyTitle>
                  <EmptyDescription>
                    {error ? errorMessage(error) : CREATE_BLOCKER_SENTENCE[blocker ?? "not-admin"]}
                  </EmptyDescription>
                </EmptyHeader>
                <Button variant="outline" size="sm" asChild>
                  <Link href={`/o/${organization.id}/members`}>Go to Members</Link>
                </Button>
              </Empty>
            </SectionPanel>
          </Section>
        )}
      </WizardFrame>
    );
  }

  const goTo = (next: WizardStep) => {
    // Going back from the review forgets its numbers: they were for the choices being changed.
    if (next < REVIEW_STEP) preview.reset();
    setBuildError(null);
    setStep(next);
  };

  const review = () => {
    setStep(REVIEW_STEP);
    preview.mutate(request);
  };

  const build = async () => {
    setBuildError(null);
    setCollecting(true);
    let wallet: Awaited<ReturnType<typeof signing.walletContext>>;
    try {
      wallet = await signing.walletContext();
    } catch (e) {
      setBuildError(errorMessage(e));
      return;
    } finally {
      setCollecting(false);
    }
    create.mutate(
      { ...request, name: name.trim(), wallet },
      {
        onSuccess: ({ account, transaction }) => {
          router.replace(
            `/o/${organization.id}/treasury/new?account=${account.id}&tx=${transaction.id}`,
          );
        },
        onError: (e) => setBuildError(errorMessage(e)),
      },
    );
  };

  return (
    <WizardFrame organization={organization} step={step} summary={summary}>
      {step === 0 ? (
        <NameStep name={name} onChange={setName} onNext={() => goTo(1)} />
      ) : step === 1 ? (
        <SignersStep
          organizationId={organization.id}
          signers={signers}
          picked={picked}
          onToggle={(memberId) =>
            setPicked((current) => {
              const next = new Set(current);
              if (next.has(memberId)) next.delete(memberId);
              else next.add(memberId);
              return next;
            })
          }
          pending={pending}
          onRefresh={refresh}
          chosen={chosen}
          onBack={() => goTo(0)}
          onNext={() => goTo(2)}
        />
      ) : step === 2 ? (
        <ThresholdStep
          signers={chosen.length}
          threshold={threshold}
          onChange={setChosenThreshold}
          onBack={() => goTo(1)}
          onNext={() => goTo(3)}
        />
      ) : step === 3 ? (
        <RulesStep
          draft={rulesDraft}
          onChange={setRulesDraft}
          format={rulesFormat}
          problem={rules.problem}
          onBack={() => goTo(2)}
          onNext={review}
        />
      ) : (
        <ReviewStep
          preview={preview}
          signerCount={chosen.length}
          onRetry={() => preview.mutate(request)}
          onBack={() => goTo(3)}
          wallet={
            <ConnectCardanoWallet
              state={signing.state}
              accept={accept}
              why="it pays for the creation and signs it"
            />
          }
          ready={signing.state === "ready" && preview.isSuccess}
          // Still "building" after success: the page is navigating to the sign step, and a second
          // click would create a second account from the same wallet.
          building={collecting || create.isPending || create.isSuccess}
          buildError={buildError}
          onBuild={() => void build()}
        />
      )}
    </WizardFrame>
  );
}

// ------------------------------------------------------------------ the steps

function StepNav({
  onBack,
  next,
}: {
  onBack?: () => void;
  /** The forward button, or a sentence saying why there is none yet. */
  next: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-3">
      {onBack ? (
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft data-icon="inline-start" aria-hidden="true" />
          Back
        </Button>
      ) : (
        <span />
      )}
      {next}
    </div>
  );
}

function NameStep({
  name,
  onChange,
  onNext,
}: {
  name: string;
  onChange: (name: string) => void;
  onNext: () => void;
}) {
  const valid = name.trim().length > 0 && name.trim().length <= NAME_MAX;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (valid) onNext();
  };

  return (
    <Section>
      <SectionHeader
        icon={Type}
        title="What is it called?"
        description="For the people in the organization: the chain never sees it, and you can rename it any time."
      />
      <SectionPanel>
        <form onSubmit={submit} className="divide-y divide-border/60">
          <div className="space-y-3 px-3.5 py-4">
            <label htmlFor="treasury-name" className="sr-only">
              Treasury name
            </label>
            <Input
              id="treasury-name"
              value={name}
              maxLength={NAME_MAX}
              placeholder="Operations"
              autoFocus
              autoComplete="off"
              onChange={(event) => onChange(event.target.value)}
              className="h-11 text-base md:text-base"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">For example</span>
              {NAME_EXAMPLES.map((example) => (
                <Button
                  key={example}
                  type="button"
                  variant="secondary"
                  size="xs"
                  onClick={() => onChange(example)}
                >
                  {example}
                </Button>
              ))}
            </div>
            <p className="text-xs text-pretty text-muted-foreground">
              An organization can have several treasuries, each with its own signers: a name is how
              people tell them apart.
            </p>
          </div>
          <StepNav
            next={
              <Button type="submit" disabled={!valid}>
                Continue
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            }
          />
        </form>
      </SectionPanel>
    </Section>
  );
}

function SignersStep({
  organizationId,
  signers,
  picked,
  onToggle,
  pending,
  chosen,
  onBack,
  onNext,
  onRefresh,
}: {
  organizationId: string;
  signers: readonly EligibleSigner[];
  picked: ReadonlySet<string>;
  onToggle: (memberId: string) => void;
  pending: readonly Invitation[];
  chosen: readonly EligibleSigner[];
  onBack: () => void;
  onNext: () => void;
  onRefresh: () => Promise<unknown>;
}) {
  const hasCardano = chosen.some((one) => one.chain === "cardano");
  const [inviting, setInviting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  return (
    <Section>
      <SectionHeader
        icon={Users}
        title="Who signs?"
        count={`${chosen.length} chosen`}
        description="Everyone chosen here approves outflows with their own key. Members without a signing key are not listed."
        action={
          <Button variant="outline" size="sm" onClick={() => setInviting(true)}>
            <UserPlus data-icon="inline-start" aria-hidden="true" />
            Add member
          </Button>
        }
      />
      <SectionPanel>
        {signers.map((one) => {
          const id = `signer-${one.memberId}`;
          const checked = one.isMe || picked.has(one.memberId);
          return (
            <label
              key={one.memberId}
              htmlFor={id}
              className={cn(
                "flex w-full items-center gap-3 px-3.5 py-3",
                one.isMe ? "cursor-default" : "cursor-pointer transition-colors hover:bg-muted/40",
              )}
            >
              <Checkbox
                id={id}
                checked={checked}
                disabled={one.isMe}
                onCheckedChange={() => onToggle(one.memberId)}
              />
              <ChainGlyph chain={toWalletChain(one.chain)} className="size-4" />
              <span className="min-w-0 flex-1">
                <span className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate text-sm font-medium">{one.displayName}</span>
                  {one.isMe ? <Badge variant="secondary">You</Badge> : null}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {one.isMe
                    ? "You sign the creation, so you are in the set."
                    : `${CHAIN_NAME[one.chain]} key`}
                </span>
              </span>
              <span className="font-mono text-xs text-muted-foreground" title={one.key}>
                {shortAddress(one.key, 8, 6)}
              </span>
            </label>
          );
        })}

        {pending.map((invitation) => (
          <SectionRow key={invitation.id} className="opacity-60">
            <Clock aria-hidden="true" className="size-4 text-muted-foreground" />
            <ChainGlyph chain={toWalletChain(invitation.chain)} className="size-4" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm font-medium">{invitation.displayName}</span>
              <span className="block text-xs text-muted-foreground">
                Waiting for them to accept. They can join a treasury once they have.
              </span>
            </span>
            <span className="font-mono text-xs text-muted-foreground" title={invitation.address}>
              {shortAddress(invitation.address, 8, 6)}
            </span>
          </SectionRow>
        ))}

        {pending.length > 0 ? (
          <SectionRow>
            <span className="flex-1 text-xs text-muted-foreground">
              Once they accept, refresh to choose them as signers.
            </span>
            <Button
              variant="ghost"
              size="sm"
              disabled={refreshing}
              onClick={async () => {
                setRefreshing(true);
                try {
                  await onRefresh();
                } finally {
                  setRefreshing(false);
                }
              }}
            >
              <RotateCw
                data-icon="inline-start"
                aria-hidden="true"
                className={cn(refreshing && "animate-spin")}
              />
              Refresh
            </Button>
          </SectionRow>
        ) : null}
        <div className="flex items-start gap-2 bg-muted/30 px-3.5 py-3 text-xs text-pretty text-muted-foreground">
          <KeyRound aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
          <span>
            At least one signer must be on Cardano. Cardano signers sign the transaction body
            itself, so a person always sees the whole transaction; Ethereum and Bitcoin signers
            approve a digest of it.
            {pending.length > 0 ? (
              <>
                {" "}
                Someone missing? Invitations still out are greyed above; they appear here once
                accepted.
              </>
            ) : null}
          </span>
        </div>

        <StepNav
          onBack={onBack}
          next={
            <Button type="button" onClick={onNext} disabled={!hasCardano}>
              Continue
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            </Button>
          }
        />
      </SectionPanel>
      <InviteMemberDialog
        organizationId={organizationId}
        open={inviting}
        onOpenChange={setInviting}
      />
    </Section>
  );
}

function ThresholdStep({
  signers,
  threshold,
  onChange,
  onBack,
  onNext,
}: {
  signers: number;
  threshold: number;
  onChange: (threshold: number) => void;
  onBack: () => void;
  onNext: () => void;
}) {
  const options = Array.from({ length: signers }, (_, index) => index + 1);
  const presets = [
    { label: "Majority", value: majority(signers) },
    { label: "Everyone", value: signers },
  ];

  return (
    <Section>
      <SectionHeader
        icon={ListChecks}
        title="How many signatures?"
        description="How many of the signers must approve before anything leaves the treasury. Deposits never need any."
      />
      <SectionPanel>
        <div className="space-y-5 px-3.5 py-5">
          <fieldset className="flex w-fit flex-wrap gap-1 rounded-full bg-muted p-1">
            <legend className="sr-only">Signatures needed</legend>
            {options.map((value) => (
              <label
                key={value}
                className={cn(
                  "grid h-9 min-w-11 cursor-pointer place-items-center rounded-full px-3 text-sm font-semibold tabular-nums transition-colors has-focus-visible:ring-3 has-focus-visible:ring-ring/30",
                  value === threshold
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground/60 hover:text-foreground",
                )}
              >
                <input
                  type="radio"
                  name="threshold"
                  value={value}
                  checked={value === threshold}
                  onChange={() => onChange(value)}
                  className="sr-only"
                />
                {value}
              </label>
            ))}
          </fieldset>

          <p className="font-heading text-xl font-semibold tracking-tight text-balance">
            {thresholdSentence(threshold, signers)}
          </p>

          {signers > 1 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {presets.map((preset) => (
                <Button
                  key={preset.label}
                  type="button"
                  size="sm"
                  variant={preset.value === threshold ? "secondary" : "outline"}
                  onClick={() => onChange(preset.value)}
                >
                  {preset.label} · {preset.value}
                </Button>
              ))}
            </div>
          ) : null}

          {threshold === 1 && signers > 1 ? (
            <p className="flex items-start gap-2 text-xs text-pretty text-muted-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              With 1, any single signer can move everything on their own.
            </p>
          ) : threshold === signers && signers > 1 ? (
            <p className="flex items-start gap-2 text-xs text-pretty text-muted-foreground">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              With everyone, one lost key stops every outflow until the signers are changed.
            </p>
          ) : null}
        </div>
        <StepNav
          onBack={onBack}
          next={
            <Button type="button" onClick={onNext}>
              Continue
              <ArrowRight data-icon="inline-end" aria-hidden="true" />
            </Button>
          }
        />
      </SectionPanel>
    </Section>
  );
}

function RulesStep({
  draft,
  onChange,
  format,
  problem,
  onBack,
  onNext,
}: {
  draft: RulesDraft;
  onChange: (draft: RulesDraft) => void;
  format: AssetFormat;
  /** Why the draft cannot be sent yet, or null. */
  problem: string | null;
  onBack: () => void;
  onNext: () => void;
}) {
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!problem) onNext();
  };

  return (
    <form onSubmit={submit} noValidate>
      <SpendRulesFields
        draft={draft}
        onChange={onChange}
        format={format}
        description="Optional limits the chain enforces on every payment, whoever approves it. The signers can change them later with a settings change."
      >
        <div>
          {problem ? (
            <p className="px-3.5 pt-3 text-sm text-pretty text-muted-foreground">{problem}</p>
          ) : null}
          <StepNav
            onBack={onBack}
            next={
              <Button type="submit" disabled={Boolean(problem)}>
                Review
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Button>
            }
          />
        </div>
      </SpendRulesFields>
    </form>
  );
}

function ReviewStep({
  preview,
  signerCount,
  onRetry,
  onBack,
  wallet,
  ready,
  building,
  buildError,
  onBuild,
}: {
  preview: ReturnType<typeof useAccountPreview>;
  signerCount: number;
  onRetry: () => void;
  onBack: () => void;
  wallet: ReactNode;
  ready: boolean;
  building: boolean;
  buildError: string | null;
  onBuild: () => void;
}) {
  const data = preview.data;
  const loading = preview.isPending || preview.isIdle;
  const format = useAssetFormat(ruleUnits(data?.spendRules ?? []));

  return (
    <div className="flex flex-col gap-4">
      <Section>
        <SectionHeader
          icon={PenLine}
          title="Review"
          description="Signers in the order the chain will list them: an approval refers to a signer by this number."
        />
        <SectionPanel>
          {loading ? (
            <div className="divide-y divide-border/60" aria-busy="true">
              {Array.from(
                { length: signerCount + 2 },
                (_, index) => `review-placeholder-${index}`,
              ).map((id) => (
                <SectionRow key={id}>
                  <Skeleton className="size-6 shrink-0 rounded-full" />
                  <Skeleton className="h-5 w-3/5" />
                </SectionRow>
              ))}
              <span className="sr-only">Working out the order and the cost…</span>
            </div>
          ) : preview.isError ? (
            <div className="space-y-3 px-3.5 py-4">
              <p role="alert" className="text-sm text-pretty text-destructive">
                {errorMessage(preview.error)}
              </p>
              <Button variant="outline" size="sm" onClick={onRetry}>
                <RotateCw data-icon="inline-start" aria-hidden="true" />
                Try again
              </Button>
            </div>
          ) : data ? (
            <>
              {data.signers.map((one) => (
                <SectionRow key={one.key}>
                  <span className="grid size-6 shrink-0 place-items-center rounded-full bg-secondary font-mono text-xs tabular-nums">
                    {one.index}
                  </span>
                  <ChainGlyph chain={toWalletChain(one.chain)} className="size-4" />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {one.displayName}
                  </span>
                  <span className="font-mono text-xs text-muted-foreground" title={one.key}>
                    {shortAddress(one.key, 8, 6)}
                  </span>
                </SectionRow>
              ))}
              <SectionRow>
                <KeyRound aria-hidden="true" className="size-4 text-muted-foreground" />
                <span className="flex-1 text-sm">
                  {thresholdSentence(data.threshold, data.signers.length)}
                </span>
              </SectionRow>
              {data.spendRules.map((rule) => (
                <SectionRow key={rule.script}>
                  <ShieldCheck aria-hidden="true" className="size-4 text-muted-foreground" />
                  <span className="flex-1 text-sm text-pretty">{ruleSentence(rule, format)}</span>
                </SectionRow>
              ))}
              <SectionRow>
                <Coins aria-hidden="true" className="size-4 text-muted-foreground" />
                <span className="flex-1 text-sm text-pretty">
                  Staking rewards go to the treasury itself: its stake credential is registered in
                  the same transaction.
                </span>
              </SectionRow>
            </>
          ) : null}
        </SectionPanel>
      </Section>

      {data || loading ? (
        <Section>
          <SectionHeader
            icon={Coins}
            title="Creation cost"
            description="The estimated debit and the balance your wallet needs are different."
          />
          <SectionPanel>
            <CostRow amount={data ? ada(data.cost.estimatedFee) : undefined}>
              The network fee, estimated.
            </CostRow>
            <CostRow amount={data ? ada(data.cost.settingsOutput) : undefined}>
              Stays locked with the settings NFT, which holds the signers, the threshold and the
              spend rules.
            </CostRow>
            <CostRow amount={data ? ada(data.cost.stakeDeposit) : undefined}>
              The stake deposit. Refundable: it comes back if the stake credential is ever
              deregistered.
            </CostRow>
            <CostRow amount={data ? ada(estimatedCreationDebit(data.cost)) : undefined} strong>
              Estimated debit: settings + stake deposit + network fee. Your wallet shows the final
              amounts before signing.
            </CostRow>
            <CostRow amount={data ? ada(data.cost.collateral) : undefined}>
              Collateral your wallet must show. It is not spent: it would only be taken if a script
              failed on chain.
            </CostRow>
            <CostRow amount={data ? ada(data.cost.total) : undefined} strong>
              Minimum wallet balance, including collateral. This is not a payment. Keep it in at
              least two UTxOs.
            </CostRow>
            <p className="px-3.5 py-3 text-xs text-pretty text-muted-foreground">
              Your wallet may show a large input and a change output returning to you. Only their
              difference leaves your wallet. Collateral inputs are separate and stay in your wallet
              when the transaction succeeds.
            </p>
          </SectionPanel>
        </Section>
      ) : null}

      <Section>
        <SectionPanel>
          <div className="space-y-3 px-3.5 py-4">
            <p className="flex items-start gap-2 rounded-2xl border border-lime/60 bg-lime/15 px-3 py-2.5 text-xs text-pretty">
              <TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
              The treasury&apos;s address depends on a UTxO of your wallet, picked when the
              transaction is built. Do not spend from this wallet before you have signed.
            </p>
            {wallet}
            {buildError ? (
              <p role="alert" className="text-sm text-pretty text-destructive">
                {buildError}
              </p>
            ) : null}
          </div>
          <StepNav
            onBack={building ? undefined : onBack}
            next={
              <Button
                type="button"
                onClick={onBuild}
                disabled={!ready || building}
                aria-busy={building}
              >
                {building ? (
                  <Loader2 data-icon="inline-start" aria-hidden="true" className="animate-spin" />
                ) : null}
                {building ? "Building…" : "Build the transaction"}
                {building ? null : <ArrowRight data-icon="inline-end" aria-hidden="true" />}
              </Button>
            }
          />
          <p className="px-3.5 pb-3 text-xs text-pretty text-muted-foreground">
            Building signs nothing. Next you see the treasury&apos;s address, and only then does
            your wallet ask for its one signature.
          </p>
        </SectionPanel>
      </Section>
    </div>
  );
}

function CostRow({
  amount,
  strong = false,
  children,
}: {
  amount?: string;
  strong?: boolean;
  children: ReactNode;
}) {
  return (
    <SectionRow className={cn("items-start", strong && "bg-muted/30")}>
      <span
        className={cn(
          "flex-1 text-sm text-pretty",
          strong ? "font-medium" : "text-muted-foreground",
        )}
      >
        {children}
      </span>
      <span className={cn("shrink-0 text-sm tabular-nums", strong && "font-semibold")}>
        {amount ?? <Skeleton className="h-5 w-20" />}
      </span>
    </SectionRow>
  );
}

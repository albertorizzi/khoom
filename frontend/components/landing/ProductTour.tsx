"use client";

import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Gift,
  LayoutDashboard,
  ShieldCheck,
  Users,
  Wallet,
} from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import Link from "next/link";
import { memo, useState } from "react";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Badge } from "@/components/ui/badge";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { cn } from "@/lib/utils";
import styles from "./landing.module.css";

const features = [
  {
    id: "treasury",
    label: "Treasury",
    icon: Wallet,
    title: "A home for your team's money.",
    description:
      "Hold ADA and native tokens in one smart account. Set your signers, choose the approval threshold and keep every move in view.",
    detail: "Shared custody. Clear accountability.",
  },
  {
    id: "payroll",
    label: "Payroll",
    icon: Users,
    title: "Make payday the easy part.",
    description:
      "Set up your contributors, choose their currency and fund a payroll period in one transaction. When payday comes, they claim from their own wallets.",
    detail: "One funding transaction. Individual claims.",
  },
  {
    id: "rewards",
    label: "Rewards",
    icon: Gift,
    title: "Give your community its share.",
    description:
      "Turn a list of contributors into a reward drop. Set unlock dates, let recipients claim their allocation and recover anything left unclaimed.",
    detail: "From your first contributors to your whole community.",
  },
  {
    id: "defi",
    label: "DeFi",
    icon: ArrowLeftRight,
    title: "Put your treasury in motion.",
    description:
      "Propose a swap on Minswap with the same team approvals as a payment. The order is funded by your treasury, and the result returns straight to it.",
    detail: "One treasury. The same shared control.",
  },
];

export function ProductTour() {
  const [active, setActive] = useState(0);
  const reduced = useReducedMotion();
  return (
    <div className={styles.productTour}>
      <div className={styles.stories}>
        {features.map(({ id, label, icon: Icon, title, description, detail }, index) => (
          <motion.article
            id={`feature-${id}`}
            key={id}
            className={styles.story}
            onViewportEnter={() => {
              if (window.matchMedia("(min-width: 768px)").matches) setActive(index);
            }}
            viewport={{ amount: 0.6 }}
          >
            <p className={styles.featureLabel}>
              <span>0{index + 1}</span>
              <Icon size={16} aria-hidden="true" />
              {label}
            </p>
            <h3>{title}</h3>
            <p>{description}</p>
            <span className={styles.featureDetail}>
              <span />
              {detail}
            </span>
            <Link href="/login" className={styles.textLink}>
              Explore {label === "DeFi" ? label : label.toLowerCase()}{" "}
              <ArrowUpRight size={17} aria-hidden="true" />
            </Link>
            <div className={styles.mobilePreview}>
              <PreviewBody feature={index} />
              <p className={styles.mobileCaption}>Illustrative workspace · Test assets</p>
            </div>
          </motion.article>
        ))}
      </div>
      <div className={styles.previewTrack}>
        <div className={styles.stickyPreview}>
          <nav className={styles.previewNav} aria-label="Explore platform features">
            {features.map((feature, index) => (
              <a
                href={`#feature-${feature.id}`}
                key={feature.id}
                aria-current={active === index ? "location" : undefined}
                className={cn(styles.previewNavLink, active === index && styles.previewNavActive)}
              >
                {feature.label}
              </a>
            ))}
          </nav>
          <div className={styles.appPreview}>
            <div className={styles.previewSidebar} aria-hidden="true">
              <KhoomLogo direction="symbol" color="forest" height={22} alt="" />
              {[LayoutDashboard, Wallet, Users, Gift, ArrowLeftRight].map((Icon, index) => (
                <span
                  className={cn(index === active + 1 && styles.sidebarActive)}
                  key={Icon.displayName ?? index}
                >
                  <Icon size={17} strokeWidth={1.6} />
                </span>
              ))}
              <span className={styles.sidebarAvatar}>S</span>
            </div>
            <div className={styles.previewMain}>
              <div className={styles.previewTop}>
                <span>
                  <span className={styles.workspaceIcon}>S</span> Studio collective{" "}
                  <ChevronDown size={12} aria-hidden="true" />
                </span>
                <Badge variant="outline">Preprod</Badge>
              </div>
              <div className={styles.previewPanels}>
                {features.map((feature, index) => (
                  <motion.div
                    key={feature.id}
                    className={styles.previewPanel}
                    aria-hidden={active !== index}
                    inert={active !== index}
                    initial={false}
                    animate={{ opacity: active === index ? 1 : 0 }}
                    transition={{ duration: reduced ? 0 : 0.18, ease: "easeOut" }}
                  >
                    <PreviewBody feature={index} />
                  </motion.div>
                ))}
              </div>
            </div>
          </div>
          <p className={styles.previewCaption}>
            <span className={styles.liveDot} /> A little look inside Khoom{" "}
            <span>Illustrative workspace</span>
          </p>
        </div>
      </div>
    </div>
  );
}

const PreviewBody = memo(function PreviewBody({ feature }: { feature: number }) {
  return (
    <div className={styles.previewBody}>
      <div className={styles.previewTitle}>
        <h4>{features[feature].label}</h4>
        <span>Studio collective / Overview</span>
      </div>
      {feature === 0 && <TreasuryPreview />}
      {feature === 1 && <PayrollPreview />}
      {feature === 2 && <RewardsPreview />}
      {feature === 3 && <SwapPreview />}
    </div>
  );
});

function TreasuryPreview() {
  return (
    <>
      <div className={styles.balancePanel}>
        <span>Available balance</span>
        <strong>
          128,450<span> ADA</span>
        </strong>
        <div>
          <span className={styles.miniChip}>
            <ShieldCheck size={12} /> 2 of 3 multisig
          </span>
          <span className={styles.miniChip}>Team treasury</span>
        </div>
        <div className={styles.balanceBars} aria-hidden="true">
          {[22, 30, 25, 40, 35, 44, 37, 52, 48, 62, 57, 68, 61, 78, 70, 87, 80, 95].map((h) => (
            <i key={h} style={{ height: `${h}%` }} />
          ))}
        </div>
      </div>
      <div className={styles.previewSectionTitle}>
        Assets <span>2 assets</span>
      </div>
      <div className={styles.assetRow}>
        <span className={styles.tokenIcon}>
          <ChainGlyph chain="cardano" />
        </span>
        <span>
          <strong>Cardano</strong>
          <small>ADA</small>
        </span>
        <b>128,450.00</b>
      </div>
      <div className={styles.assetRow}>
        <span className={styles.tokenIcon}>$</span>
        <span>
          <strong>USDM</strong>
          <small>Stablecoin</small>
        </span>
        <b>24,000.00</b>
      </div>
      <div className={styles.previewSectionTitle}>
        Recent activity <ArrowUpRight size={13} />
      </div>
      <div className={styles.activityRow}>
        <ArrowDownLeft size={17} />
        <span>
          Treasury deposit<small>Today, 10:42</small>
        </span>
        <strong>+ 8,000 ADA</strong>
      </div>
    </>
  );
}

function PayrollPreview() {
  return (
    <>
      <div className={styles.periodPanel}>
        <div>
          <span>December payroll</span>
          <Badge variant="secondary">Funded</Badge>
        </div>
        <strong>
          18,500 <small>USDM</small>
        </strong>
        <p>
          6 contributors <span>·</span> 1 funding transaction
        </p>
      </div>
      <div className={styles.previewSectionTitle}>
        Your contributors <span>December 2026</span>
      </div>
      {[
        {
          initials: "AR",
          name: "Alex Rivera",
          role: "Engineering",
          amount: "4,500",
          claimed: true,
        },
        { initials: "JK", name: "Jamie Kim", role: "Design", amount: "3,500", claimed: true },
        { initials: "SM", name: "Sam Morgan", role: "Operations", amount: "3,000", claimed: false },
      ].map(({ initials, name, role, amount, claimed }) => (
        <div className={styles.contributorRow} key={name}>
          <span className={styles.contributorAvatar}>{initials}</span>
          <span>
            <strong>{name}</strong>
            <small>{role}</small>
          </span>
          <span>
            <strong>{amount} USDM</strong>
            <small>{claimed ? "Claimed" : "Ready to claim"}</small>
          </span>
        </div>
      ))}
      <div className={styles.previewInfo}>
        <Check size={15} /> Fund once. Your team takes it from here.
      </div>
    </>
  );
}

function RewardsPreview() {
  return (
    <>
      <div className={styles.rewardBanner}>
        <Gift size={30} strokeWidth={1.3} />
        <span>Community, rewarded.</span>
        <strong>Founding contributors</strong>
        <p>A little thank you. On-chain.</p>
      </div>
      <div className={styles.rewardStats}>
        <div>
          <strong>250</strong>
          <span>Recipients</span>
        </div>
        <div>
          <strong>10,000</strong>
          <span>ADA allocated</span>
        </div>
        <div>
          <strong>3</strong>
          <span>Unlock dates</span>
        </div>
      </div>
      <div className={styles.previewSectionTitle}>
        Unlock schedule <span>Monthly</span>
      </div>
      {["December 2026", "January 2027", "February 2027"].map((month, i) => (
        <div className={styles.unlockRow} key={month}>
          <span className={cn(styles.unlockDot, i === 0 && styles.unlocked)} /> <span>{month}</span>
          <strong>{i === 0 ? "Claimable" : "Upcoming"}</strong>
        </div>
      ))}
    </>
  );
}

function SwapPreview() {
  return (
    <>
      <div className={styles.swapHeading}>
        <span>Treasury swap</span>
        <span>via Minswap</span>
      </div>
      <div className={styles.swapField}>
        <span>You pay</span>
        <div>
          <strong>2,000</strong>
          <span>
            <ChainGlyph chain="cardano" /> ADA
          </span>
        </div>
      </div>
      <div className={styles.swapArrow}>
        <ArrowDownLeft size={18} />
      </div>
      <div className={styles.swapField}>
        <span>Estimated receive</span>
        <div>
          <strong>800.00</strong>
          <span>
            <span className={styles.swapDollar}>$</span> USDM
          </span>
        </div>
      </div>
      <p className={styles.quoteNote}>Illustrative quote · Not a live price</p>
      <div className={styles.swapDetails}>
        <span>Destination</span>
        <strong>Team treasury</strong>
        <span>Approval threshold</span>
        <strong>2 of 3 signers</strong>
      </div>
      <div className={styles.swapApproval}>
        <ShieldCheck size={17} /> Same signers. Same rules.
      </div>
    </>
  );
}

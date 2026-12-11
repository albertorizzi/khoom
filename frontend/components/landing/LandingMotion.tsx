"use client";

import { Check, ShieldCheck } from "lucide-react";
import { motion, useReducedMotion, useScroll, useTransform } from "motion/react";
import { type ReactNode, useRef } from "react";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import styles from "./landing.module.css";

export function Reveal({ children, className }: { children: ReactNode; className?: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      initial={reduced ? false : { opacity: 0, y: 16 }}
      whileInView={{ opacity: 1, y: 0 }}
      viewport={{ once: true, amount: 0.15 }}
      transition={{ duration: reduced ? 0 : 0.45, ease: [0.22, 1, 0.36, 1] }}
      className={className}
    >
      {children}
    </motion.div>
  );
}

export function HeroGraphic() {
  const ref = useRef<HTMLDivElement>(null);
  const reduced = useReducedMotion();
  const { scrollYProgress } = useScroll({ target: ref, offset: ["start start", "end start"] });
  const y = useTransform(scrollYProgress, [0, 1], [0, 35]);
  const rotate = useTransform(scrollYProgress, [0, 1], [-6, 2]);

  return (
    <div className={styles.heroGraphic} ref={ref} aria-hidden="true">
      <div className={styles.heroOrbit} />
      <motion.div className={styles.heroEmblem} style={reduced ? undefined : { y, rotate }}>
        <KhoomLogo direction="symbol" color="forest" height={200} alt="" />
      </motion.div>
    </div>
  );
}

export function ApprovalGraphic() {
  return (
    <div className={styles.approvalGraphic} aria-hidden="true">
      <div className={styles.approvalLines}>
        <svg aria-hidden="true" viewBox="0 0 600 260" fill="none" preserveAspectRatio="none">
          <path d="M80 60C220 60 160 130 300 130M80 200C220 200 160 130 300 130M300 130H520" />
        </svg>
      </div>
      <div className={styles.approvalWallets}>
        <div>
          <ChainGlyph chain="cardano" />
          <span>Cardano signer</span>
          <Check size={16} />
        </div>
        <div>
          <ChainGlyph chain="evm" />
          <span>Ethereum signer</span>
          <Check size={16} />
        </div>
      </div>
      <div className={styles.approvalCore}>
        <KhoomLogo direction="symbol" color="lime" height={52} alt="" />
      </div>
      <div className={styles.approvalResult}>
        <ShieldCheck size={25} />
        <span>
          2 of 3<br />
          <strong>Approved</strong>
        </span>
      </div>
    </div>
  );
}

import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Check,
  Code2,
  Fingerprint,
  Globe2,
  KeyRound,
  Plus,
  ShieldCheck,
} from "lucide-react";
import Link from "next/link";
import { KhoomLogo } from "@/components/logo/KhoomLogo";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ChainGlyph } from "@/components/wallets/ChainGlyph";
import { ApprovalGraphic, HeroGraphic, Reveal } from "./LandingMotion";
import styles from "./landing.module.css";
import { ProductTour } from "./ProductTour";

const repository = "https://github.com/albertorizzi/khoom";

const people = Array.from({ length: 28 }, (_, id) => id);

const questions = [
  {
    question: "What is Khoom?",
    answer:
      "Khoom is an on-chain back office for teams on Cardano. It brings a shared treasury, payroll, community rewards and DeFi into one workspace, with the same approval process for every treasury outflow.",
  },
  {
    question: "Do all signers need a Cardano wallet?",
    answer:
      "No. Signers can approve with a Cardano, Ethereum or Bitcoin wallet. Every treasury transaction still needs at least one Cardano signer. The assets stay on Cardano; Khoom does not bridge funds between chains.",
  },
  {
    question: "How does one transaction fund the whole team?",
    answer:
      "The company funds a payroll period in a single treasury transaction. Each contributor then claims their allocation from their own Cardano wallet on or after payday. Claims are separate transactions, and contributors pay their own network fees in ADA, even when receiving a stablecoin.",
  },
  {
    question: "Who holds the keys?",
    answer:
      "Your signers do. Khoom prepares transactions and collects approvals, but never stores your private keys. Signing happens in each person's wallet, and the smart account checks the agreed threshold and spending rules on-chain.",
  },
  {
    question: "Can we try it with real funds?",
    answer:
      "Khoom is currently a demo on Cardano preprod, a test network. Use test wallets and test assets only. The contracts, including the ContractsLibrary components we build on, are unaudited.",
  },
];

export function LandingPage() {
  return (
    <div className={styles.landing}>
      <section className={styles.hero} aria-labelledby="hero-title">
        <div className={styles.container}>
          <div className={styles.heroGrid}>
            <div className={styles.heroCopy}>
              <p className={styles.eyebrow}>
                <span className={styles.liveDot} /> THE ON-CHAIN BACK OFFICE
              </p>
              <h1 id="hero-title">
                Team money.
                <br />
                <span>Shared control.</span>
              </h1>
              <p className={styles.heroDescription}>
                A shared treasury. A paid team. A thriving community. Bring it all together on
                Cardano.
              </p>
              <div className={styles.actions}>
                <Button size="lg" asChild>
                  <Link href="/login">
                    Launch app
                    <ArrowUpRight data-icon="inline-end" aria-hidden="true" />
                  </Link>
                </Button>
                <a className={styles.textLink} href="#platform">
                  Explore Khoom <ArrowDown size={16} aria-hidden="true" />
                </a>
              </div>
              <p className={styles.heroNote}>
                <KeyRound size={14} aria-hidden="true" /> Your team holds the keys. Always.
              </p>
            </div>
            <HeroGraphic />
          </div>
          <div className={styles.heroFoot}>
            <span>BUILT ON CARDANO. OPEN TO YOUR TEAM.</span>
            <span className={styles.preprod}>
              <span className={styles.liveDot} /> Explore the preprod demo
            </span>
          </div>
        </div>
      </section>

      <div className={styles.chainStrip}>
        <div className={styles.container}>
          <p>
            Different wallets.
            <br />
            <strong>Same table.</strong>
          </p>
          <div className={styles.chainNames}>
            <span>
              <ChainGlyph chain="cardano" /> Cardano
            </span>
            <span>
              <ChainGlyph chain="evm" /> Ethereum
            </span>
            <span>
              <ChainGlyph chain="btc" /> Bitcoin
            </span>
          </div>
          <span className={styles.chainNote}>
            Multichain signers.
            <br />
            Cardano-native funds.
          </span>
        </div>
      </div>

      <section id="platform" className={styles.platform} aria-labelledby="platform-title">
        <div className={styles.container}>
          <Reveal className={styles.sectionIntro}>
            <p className={styles.eyebrow}>01 / ONE CONNECTED WORKSPACE</p>
            <div className={styles.sectionHeading}>
              <h2 id="platform-title">
                Less busywork.
                <br />
                <span>More building.</span>
              </h2>
              <p>
                From the first deposit to the next payday. Everything your team does with money,
                working together.
              </p>
            </div>
          </Reveal>
          <ProductTour />
        </div>
      </section>

      <section id="how-it-works" className={styles.control} aria-labelledby="control-title">
        <div className={styles.container}>
          <Reveal>
            <p className={styles.eyebrow}>02 / TOGETHER, BY DESIGN</p>
            <div className={styles.controlHeading}>
              <h2 id="control-title">
                Many moving parts.
                <br />
                <span>One approval flow.</span>
              </h2>
              <p>
                A salary run, a reward drop, a swap. Every treasury outflow goes through the people
                and rules your team agrees on.
              </p>
            </div>
          </Reveal>
          <ApprovalGraphic />
          <div className={styles.steps}>
            {[
              {
                title: "Propose a move",
                copy: "Prepare the payment or action. Everyone sees what will move and where it will go.",
              },
              {
                title: "Bring your signers",
                copy: "Each signer approves in their own wallet. Your team chooses how many approvals it takes.",
              },
              {
                title: "Make it happen",
                copy: "Once the required signatures are collected, Khoom submits it. The record stays on-chain.",
              },
            ].map((step, index) => (
              <Reveal key={step.title} className={styles.step}>
                <span className={styles.stepNumber}>0{index + 1}</span>
                <h3>{step.title}</h3>
                <p>{step.copy}</p>
              </Reveal>
            ))}
          </div>
          <p className={styles.controlNote}>
            At least one Cardano signer is required for every treasury transaction.
          </p>
        </div>
      </section>

      <section className={styles.payday} aria-labelledby="payday-title">
        <div className={styles.container}>
          <Reveal className={styles.paydayGrid}>
            <div>
              <p className={styles.eyebrow}>03 / BIG TEAM ENERGY</p>
              <h2 id="payday-title">
                One funding transaction.
                <br />
                <span>A whole lot of people.</span>
              </h2>
              <p>
                Fund a month of salaries or a community reward drop in one go. Each person claims
                their share when it unlocks.
              </p>
              <a href="#feature-payroll" className={styles.textLink}>
                Meet your next payday <ArrowUpRight size={17} aria-hidden="true" />
              </a>
            </div>
            <div className={styles.distribution} aria-hidden="true">
              <div className={styles.distributionLabel}>
                <span>ONE TEAM TREASURY</span>
                <ArrowDown size={18} />
              </div>
              <div className={styles.distributionSource}>
                <KhoomLogo direction="symbol" color="forest" height={38} alt="" />
                <span>1</span>
                <small>funding tx</small>
              </div>
              <div className={styles.distributionStem} />
              <div className={styles.peopleGrid}>
                {people.map((person) => (
                  <span key={person} className={styles.person}>
                    <span />
                    <i />
                  </span>
                ))}
              </div>
              <span className={styles.distributionCaption}>MORE PEOPLE. SAME FUNDING FLOW.</span>
            </div>
          </Reveal>
          <div className={styles.paydayFacts}>
            <span>
              <Check size={16} aria-hidden="true" /> ADA & native stablecoins
            </span>
            <span>
              <Check size={16} aria-hidden="true" /> Scheduled unlock dates
            </span>
            <span>
              <Check size={16} aria-hidden="true" /> Recover unclaimed funds
            </span>
          </div>
        </div>
      </section>

      <section id="principles" className={styles.principles} aria-labelledby="principles-title">
        <div className={styles.container}>
          <Reveal className={styles.sectionIntro}>
            <p className={styles.eyebrow}>04 / YOUR TEAM COMES FIRST</p>
            <h2 id="principles-title">
              Built for shared ownership.
              <br />
              <span>Down to the last key.</span>
            </h2>
          </Reveal>
          <div className={styles.principleGrid}>
            {[
              {
                icon: Fingerprint,
                title: "Your keys stay yours.",
                copy: "Connect a wallet, sign a message, get to work. Khoom never takes custody of your private keys.",
              },
              {
                icon: ShieldCheck,
                title: "Your rules have weight.",
                copy: "Choose your signers, set a threshold and add spending rules. The smart account enforces them on-chain.",
              },
              {
                icon: Globe2,
                title: "Your team can evolve.",
                copy: "People join. Roles change. Update signers and approvals without moving the treasury to a new address.",
              },
            ].map(({ icon: Icon, title, copy }) => (
              <Reveal className={styles.principle} key={title}>
                <Icon size={28} strokeWidth={1.4} aria-hidden="true" />
                <h3>{title}</h3>
                <p>{copy}</p>
              </Reveal>
            ))}
          </div>
          <div className={styles.openSource}>
            <Code2 size={21} aria-hidden="true" />
            <p>
              <strong>Open code. Clear foundations.</strong>
              <span>Built with Aiken, Mesh and IOG’s ContractsLibrary.</span>
            </p>
            <a href={repository} target="_blank" rel="noreferrer" className={styles.textLink}>
              Explore the code <ArrowUpRight size={17} aria-hidden="true" />
            </a>
          </div>
        </div>
      </section>

      <section id="questions" className={styles.questions} aria-labelledby="questions-title">
        <div className={styles.container}>
          <div className={styles.faqGrid}>
            <Reveal>
              <p className={styles.eyebrow}>A LITTLE MORE CLARITY</p>
              <h2 id="questions-title">
                Good questions.
                <br />
                <span>Straight answers.</span>
              </h2>
              <p className={styles.faqNote}>The essentials, before you connect.</p>
            </Reveal>
            <div className={styles.faqList}>
              {questions.map(({ question, answer }) => (
                <details className={styles.faqItem} key={question}>
                  <summary>
                    {question}
                    <Plus size={19} aria-hidden="true" />
                  </summary>
                  <p>{answer}</p>
                </details>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className={styles.finalCta} aria-labelledby="cta-title">
        <div className={styles.container}>
          <div className={styles.ctaMark} aria-hidden="true">
            <KhoomLogo direction="symbol" color="lime" height={330} alt="" />
          </div>
          <Reveal className={styles.ctaContent}>
            <Badge variant="secondary">Cardano preprod demo</Badge>
            <h2 id="cta-title">
              Build together.
              <br />
              <span>Move together.</span>
            </h2>
            <p>Your team’s next chapter starts with shared control.</p>
            <Button size="lg" asChild>
              <Link href="/login">
                Get started with Khoom
                <ArrowRight data-icon="inline-end" aria-hidden="true" />
              </Link>
            </Button>
            <span className={styles.ctaNote}>
              Test wallets. Test assets. A real team experience.
            </span>
          </Reveal>
        </div>
      </section>

      <footer className={styles.footer}>
        <div className={styles.container}>
          <div className={styles.footerTop}>
            <Link href="/" aria-label="Khoom home">
              <KhoomLogo direction="horizontal" color="forest" height={27} alt="Khoom" />
            </Link>
            <p>
              The on-chain back office
              <br />
              for teams on Cardano.
            </p>
            <nav aria-label="Footer navigation">
              <a href="#platform">Platform</a>
              <a href="#questions">FAQs</a>
              <a href={repository} target="_blank" rel="noreferrer">
                GitHub <ArrowUpRight size={13} aria-hidden="true" />
              </a>
            </nav>
          </div>
          <div className={styles.footerBottom}>
            <span>© 2026 Khoom. Shared by design.</span>
            <span>Preprod only · Unaudited contracts · Test assets only</span>
          </div>
        </div>
      </footer>
    </div>
  );
}

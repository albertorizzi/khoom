// Library entry point. Re-exports the framework-agnostic core so the package
// can be imported from a backend or a frontend:
//
//   import { GiftCardContract, ProtocolSettings } from "khoom-off-chain";
//
// Node-only helpers (reading the blueprint from disk, building a wallet from
// environment variables, persisting the Settings deployment) live behind the
// "khoom-off-chain/node" subpath so they never reach a browser
// bundle.
export * from "./contract.js";
export * from "./settings.js";
// Smart account, spend rules, payroll and native-script treasury.
export * from "./plutus/data.js";
export * from "./plutus/ledger.js";
export * from "./contracts.js";
export * from "./treasury/native-script.js";
export * from "./auth/proof.js";
export { bitcoinAddressInfo } from "./auth/bitcoin.js";
export * from "./smart-account/intent.js";
export * from "./smart-account/wallets.js";
export * from "./smart-account/payment.js";
export * from "./smart-account/transaction-check.js";
export * from "./smart-account/rules.js";
export * from "./payroll/payroll.js";
export * from "./payroll/drop.js";
export * from "./payroll/funding.js";
export * from "./payroll/decode.js";
export * from "./backend/payroll-store.js";
export * from "./tx/builders.js";
export * from "./swap/minswap.js";

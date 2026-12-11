// Waits until a devnet can be used: the node forges, the indexer follows it and the faucet can
// submit. Exits 0 when ready, 1 on timeout.
//
//   node scripts/wait-ready.mjs <indexerUrl> <adminUrl> <seconds> [--quiet]
//
// Used by devnet-test.sh (the ephemeral devnet and the shared one) and by shared.sh.

const [indexerUrl, adminBase, secondsArg] = process.argv.slice(2);
const quiet = process.argv.includes("--quiet");
if (!indexerUrl || !adminBase || !secondsArg) {
  console.error("usage: node scripts/wait-ready.mjs <indexerUrl> <adminUrl> <seconds> [--quiet]");
  process.exit(2);
}

const url = `${indexerUrl.replace(/\/?$/, "/")}blocks/latest`;
const adminUrl = `${adminBase.replace(/\/$/, "")}/local-cluster/api/admin/devnet/tip`;
const faucetUrl = `${adminBase.replace(/\/$/, "")}/local-cluster/api/addresses/topup`;
// An enterprise address with an all-zero key hash. Nobody can spend from it,
// so the probe's ADA never shows up in a test wallet.
const probeAddress = "addr_test1vqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqd9tg5t";
const deadline = Date.now() + Number(secondsArg) * 1000;
let firstHeight;
let chainReady = false;
let lastFaucet = "no response";

const probe = async () => {
  try {
    if (!chainReady) {
      const [res, admin] = await Promise.all([
        fetch(url, { signal: AbortSignal.timeout(5000) }),
        fetch(adminUrl, { signal: AbortSignal.timeout(5000) }),
      ]);
      if (res.ok && admin.ok) {
        const block = await res.json();
        const { tips } = await admin.json();
        const tip = tips?.find((value) => value.nodeName === "node-1");
        if (Number.isInteger(tip?.blockNumber) && tip.blockNumber >= 0 && Number.isInteger(block.height) && block.height >= 0) {
          firstHeight ??= tip.blockNumber;
          // HTTP 200 (including a genesis/bootstrapped tip) is not readiness:
          // wait for the live node to forge and the indexer to catch up.
          chainReady = tip.blockNumber > firstHeight && block.height >= firstHeight;
        }
      }
    }
    // A moving chain doesn't mean the faucet can submit yet: on slow machines
    // its first top-ups fail with HTTP 500. Wait for one to succeed (it returns
    // once the transaction is in a block).
    if (chainReady) {
      const res = await fetch(faucetUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address: probeAddress, adaAmount: 2 }),
        signal: AbortSignal.timeout(20000),
      });
      if (res.ok) process.exit(0);
      lastFaucet = `HTTP ${res.status} ${await res.text()}`;
    }
  } catch (err) {
    if (chainReady) lastFaucet = String(err);
  }
  if (Date.now() > deadline) {
    if (!quiet) {
      console.error(
        chainReady
          ? `timed out waiting for the devnet faucet (last response: ${lastFaucet})`
          : "timed out waiting for the devnet node and indexer",
      );
    }
    process.exit(1);
  }
  setTimeout(probe, 3000);
};
probe();

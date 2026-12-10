//// Payroll / vesting / rewards with a Merkle Patricia Forestry root.
////
//// The company locks the payroll of a period (for example one month) in one
//// UTxO. The datum holds the root of a trie of payouts
//// (beneficiary -> amount) and the time from which claims are open. Each
//// claim removes leaves from the trie and pays them; what is left stays at
//// the same address, so it keeps the creator's stake credential and keeps
//// earning staking rewards until it is claimed.
////
//// A year of monthly salaries = 12 UTxOs with 12 `claim_after` dates.
//// User rewards use the same contract (one trie per distribution).
////
//// The creator deposits the min-ADA of one UTxO only. Whoever submits a
//// claim pays the fees (and the min-ADA of token payout outputs). The last
//// claim closes the UTxO and its submitter takes what is left.
////
//// Known limit: one UTxO per period means claims of the same period compete
//// for the same input. Mitigations (off-chain): batch claims through a
//// relayer, and split a large payroll into several UTxOs (shards).

use aiken/collection/list
use aiken/merkle_patricia_forestry as mpf
use cardano/address.{Script}
use cardano/assets
use cardano/transaction.{InlineDatum, OutputReference, Transaction, find_input}
use khoom/payroll/checks.{apply_claims, owner_approves, single_script_input}
use khoom/payroll/types.{ClaimPayouts, PayrollDatum, PayrollRedeemer, Reclaim}
use khoom/time.{starts_at_or_after}

validator payroll {
  spend(
    datum: Option<PayrollDatum>,
    redeemer: PayrollRedeemer,
    own_ref: OutputReference,
    self: Transaction,
  ) {
    expect Some(state) = datum
    expect Some(own_input) = find_input(self.inputs, own_ref)
    let own_address = own_input.output.address
    expect Script(own_hash) = own_address.payment_credential
    when redeemer is {
      ClaimPayouts { claims, rest_output } -> {
        // The tag every payout output of this claim carries.
        let tag_data: Data = own_ref
        let (trie, total) = apply_claims(
          mpf.from_root(state.root),
          claims,
          self.outputs,
          InlineDatum(tag_data),
          state.policy_id,
          state.asset_name,
        )
        and {
          total > 0,
          starts_at_or_after(self.validity_range, state.claim_after),
          single_script_input(self.inputs, own_hash),
          if mpf.is_empty(trie) {
            // Last claim: the UTxO is closed. Whatever is left (the
            // creator's min-ADA deposit, staking dust) goes to whoever
            // submits it, so min-ADA can never block the last payout.
            True
          } else {
            // Same address (same stake credential), same terms, new root,
            // and nothing but the claimed amount leaves.
            expect Some(rest_out) = list.at(self.outputs, rest_output)
            let next: Data = PayrollDatum { ..state, root: mpf.root(trie) }
            let rest: Data = assets.add(
              own_input.output.value,
              state.policy_id,
              state.asset_name,
              -total,
            )
            and {
              // Not also a payout output.
              list.all(claims, fn(claim) { claim.output_index != rest_output }),
              rest_out.address == own_address,
              rest_out.datum == InlineDatum(next),
              assets.match(rest_out.value, rest, >=),
              rest_out.reference_script == None,
            }
          },
        }
      }
      Reclaim -> and {
          // A payroll cannot own itself.
          state.owner.payment_credential != own_address.payment_credential,
          owner_approves(state.owner, self),
        }
    }
  }

  else(_) {
    fail
  }
}

//// Validity-range helpers. Times are POSIX milliseconds.

use aiken/interval.{Finite}
use cardano/transaction.{ValidityRange}

/// The transaction ends no later than `deadline` (POSIX ms).
pub fn ends_before(range: ValidityRange, deadline: Int) -> Bool {
  when range.upper_bound.bound_type is {
    Finite(end) -> end <= deadline
    _ -> False
  }
}

/// The transaction starts at or after `moment` (POSIX ms): its lower bound
/// is finite and not earlier than `moment`.
pub fn starts_at_or_after(range: ValidityRange, moment: Int) -> Bool {
  when range.lower_bound.bound_type is {
    Finite(start) ->
      if range.lower_bound.is_inclusive {
        start >= moment
      } else {
        start + 1 >= moment
      }
    _ -> False
  }
}

# The shared devnet: one Yaci DevKit devnet that stays up on this machine, with
# its indexer on a port nobody else uses (38080; the admin/faucet API stays on
# Yaci's 10000), for every checkout, worktree and session. `just test` finds it and runs on it
# instead of starting (and so stopping) a devnet of its own.
#
#   sh scripts/shared.sh start    start it in the background, or find it running;
#                                 then write its URLs into ../.env
#   sh scripts/shared.sh status   say whether it is up
#   sh scripts/shared.sh stop     stop it
#
# Only one Yaci devnet can run on a machine: they share ~/.yaci-cli and the
# wrapper's PID file. `start` refuses while another devnet runs (an ephemeral
# one of a `just test` in progress); wait for it to end.
set -eu

INDEXER_PORT="${DEVNET_SHARED_INDEXER_PORT:-38080}"
# The admin port cannot move: Yaci reads it from SERVER_PORT, which its Yaci
# Store child process inherits and binds too.
ADMIN_PORT=10000
API_URL="http://localhost:${INDEXER_PORT}/api/v1/"
ADMIN_URL="http://localhost:${ADMIN_PORT}"
LOG="$HOME/.yaci-cli/khoom-shared-devnet.log"
YACI_PIDFILE="$HOME/.yaci-cli/yaci-cli.pid"

is_up() {
  node scripts/wait-ready.mjs "$API_URL" "$ADMIN_URL" "${1:-20}" --quiet
}

yaci_running() {
  [ -f "$YACI_PIDFILE" ] && ps -p "$(cat "$YACI_PIDFILE")" -o comm= 2>/dev/null | grep -q yaci-cli
}

publish() {
  node scripts/set-env.mjs --indexer-port "$INDEXER_PORT" --admin-port "$ADMIN_PORT"
}

case "${1:-}" in
  start)
    if is_up 20; then
      echo "✓ The shared devnet is already up at $API_URL"
      publish
      exit 0
    fi
    if yaci_running; then
      echo "✗ Another Yaci devnet is running (probably the ephemeral one of a \`just test\`)."
      echo "  Starting this one would stop it. Wait for it to end, then run this again."
      exit 1
    fi
    command -v yaci-devkit >/dev/null 2>&1 || {
      echo "✗ yaci-devkit is not installed: npm install -g @bloxbean/yaci-devkit"
      exit 1
    }
    mkdir -p "$HOME/.yaci-cli"
    echo "Starting the shared devnet (indexer :$INDEXER_PORT, admin :$ADMIN_PORT; log: $LOG) ..."
    # Spring reads the indexer's port from the environment (yaci.store.port).
    # Its own process group and no terminal: it outlives this shell.
    if command -v setsid >/dev/null 2>&1; then
      YACI_STORE_PORT="$INDEXER_PORT" \
        nohup setsid yaci-devkit up --enable-yaci-store >"$LOG" 2>&1 </dev/null &
    else
      set -m 2>/dev/null
      YACI_STORE_PORT="$INDEXER_PORT" \
        nohup yaci-devkit up --enable-yaci-store >"$LOG" 2>&1 </dev/null &
      set +m
    fi
    if is_up 300; then
      echo "✓ The shared devnet is up at $API_URL"
      publish
    else
      echo "✗ The shared devnet did not become ready. Last lines of $LOG:"
      tail -n 40 "$LOG" 2>/dev/null || true
      exit 1
    fi
    ;;
  status)
    if is_up 20; then
      echo "✓ up: INDEXER_URL=$API_URL YACI_ADMIN_URL=$ADMIN_URL"
    else
      echo "✗ down (start it with: just -f devnet/Justfile shared)"
      exit 1
    fi
    ;;
  stop)
    if yaci_running; then kill "$(cat "$YACI_PIDFILE")" 2>/dev/null || true; fi
    rm -f "$YACI_PIDFILE"
    pkill -f "$HOME/.yaci-cli/" 2>/dev/null || true
    echo "Stopped the shared devnet."
    ;;
  *)
    echo "usage: sh scripts/shared.sh start|status|stop"
    exit 2
    ;;
esac

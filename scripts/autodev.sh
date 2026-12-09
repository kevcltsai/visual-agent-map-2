#!/usr/bin/env bash
set -Eeuo pipefail
: "${ROUNDS:?}"
: "${ROUND_BUDGET:?}"
baseline="$(git rev-parse HEAD)"
for ((round=1; round<=ROUNDS; round++)); do
  echo "::group::Autonomous round $round/$ROUNDS"
  prompt="$(cat docs/AUTODEV.md)"
  set +e
  claude -p "$prompt

Current iteration: $round of $ROUNDS. Work on this checked-out branch. Do not ask questions. Implement a coherent, high-priority feature slice, including tests and docs. Do not push or merge. Do not modify secrets or workflow permissions. Finish your turn when the slice is complete." \
    --max-turns 25 \
    --max-budget-usd "$ROUND_BUDGET" \
    --permission-mode acceptEdits \
    --allowedTools "Bash,Read,Edit,Write,Glob,Grep" \
    > "/tmp/vam2-round-$round.log" 2>&1
  agent_status=$?
  set -e
  tail -n 100 "/tmp/vam2-round-$round.log"
  echo "Agent exit code: $agent_status"
  if [ -n "$(git status --porcelain)" ]; then
    git restore -- .github/workflows scripts/autodev.sh docs/AUTODEV.md 2>/dev/null || true
    git clean -fd -- .github/workflows 2>/dev/null || true
    git add -A
    git commit -m "autodev: iteration $round" || true
  fi
  set +e
  npm run check && npm test && npm run build
  verification=$?
  set -e
  if [ "$verification" -ne 0 ]; then
    echo "::warning::Verification failed in round $round; next round must prioritize repair"
  fi
  echo "::endgroup::"
  if [ "$round" -eq "$ROUNDS" ] && [ "$verification" -ne 0 ]; then
    echo "::error::Final verification failed; PR must not be merged"
    exit 1
  fi
  if [ "$agent_status" -ne 0 ] && [ "$round" -eq "$ROUNDS" ]; then
    echo "::warning::Final agent invocation failed"
  fi
done
if [ "$(git rev-parse HEAD)" = "$baseline" ]; then
  echo "::warning::No code changes produced"
fi

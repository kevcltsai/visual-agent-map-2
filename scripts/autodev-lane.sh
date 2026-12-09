#!/usr/bin/env bash
set -Eeuo pipefail
: "${LANE:?}" "${ROUNDS:?}" "${LANE_BUDGET:?}" "${BASE_SHA:?}"
case "$LANE" in
 canvas) scope='src/main.ts|styles.css|src/features/canvas/|src/domain/|tests/canvas-|tests/domain-'; goal='Complete interactive canvas and node editing. Use existing guarded application APIs; do not change legacy adapters.';;
 research) scope='src/features/research/|src/features/agents/|tests/research-|tests/agents-'; goal='Implement research and AI provider ports, topic expansion, issue tree and research-all workflows with fake-provider tests. No live provider calls.';;
 writing) scope='src/features/writing/|src/features/export/|src/features/images/|tests/writing-|tests/export-|tests/images-'; goal='Implement picture-book, image anchors and HTML export as tested feature modules. No destructive filesystem operations.';;
 compatibility) scope='src/adapters/|src/application/|src/features/i18n/|tests/legacy-|tests/compatibility-|tests/i18n-|tests/fixtures/'; goal='Improve legacy compatibility, guarded writes, history safety, migration and internationalization. Preserve existing public APIs.';;
 *) exit 2;;
esac
git config user.name 'vam2-autodev[bot]'
git config user.email 'vam2-autodev[bot]@users.noreply.github.com'
# Check the complete change set, including commits made by an agent.
validate_scope() {
  git merge-base --is-ancestor "$BASE_SHA" HEAD
  git diff --no-renames --name-only -z "$BASE_SHA" -- | while IFS= read -r -d '' path; do
    case "$LANE:$path" in
      canvas:src/main.ts|canvas:styles.css|canvas:src/features/canvas/*|canvas:src/domain/*|canvas:tests/canvas-*|canvas:tests/domain-*) ;;
      research:src/features/research/*|research:src/features/agents/*|research:tests/research-*|research:tests/agents-*) ;;
      writing:src/features/writing/*|writing:src/features/export/*|writing:src/features/images/*|writing:tests/writing-*|writing:tests/export-*|writing:tests/images-*) ;;
      compatibility:src/adapters/*|compatibility:src/application/*|compatibility:src/features/i18n/*|compatibility:tests/legacy-*|compatibility:tests/compatibility-*|compatibility:tests/i18n-*|compatibility:tests/fixtures/*) ;;
      *) echo "::error::Out-of-scope change: $path"; exit 1;;
    esac
  done
}
for ((round=1; round<=ROUNDS; round++)); do
  echo "::group::$LANE round $round/$ROUNDS"
  prompt="$(git show "$GITHUB_SHA:docs/AUTODEV.md")

Shared technical specification (read-only):
$(cat "$RUNNER_TEMP/spec/TECH-SPEC.md")

Parallel lane: $LANE. Objective: $goal
Allowed paths (exclusive): $scope. All other files are read-only. Do not edit package files, CI, shared parity ledger, or another lane's tests. Do not commit or push. Use the existing TypeScript toolchain. Inspect current behavior and tests; implement the highest-value complete slice, not just placeholders. If previous verification failed repair it first. Include regression tests. The integrator owns shared UI wiring, dependencies, and parity evidence. Round $round of $ROUNDS. Do not ask questions."
  status=0
  claude -p "$prompt" --max-turns 25 --max-budget-usd "$LANE_BUDGET" --permission-mode acceptEdits --allowedTools "Bash,Read,Edit,Write,Glob,Grep" || status=$?
  git add -A
  validate_scope
  if ! git diff --cached --quiet; then git commit -m "autodev($LANE): round $round"; fi
  verify=0
  npm run check && npm test && npm run build || verify=$?
  echo "::endgroup::"
  if (( round == ROUNDS && (verify != 0 || status != 0) )); then
    echo "::error::$LANE final verification or agent invocation failed"
    exit 1
  fi
done
mkdir -p "$RUNNER_TEMP/vam2-patch"
git diff --binary "$BASE_SHA" HEAD > "$RUNNER_TEMP/vam2-patch/$LANE.patch"

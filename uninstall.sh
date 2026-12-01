#!/usr/bin/env bash
set -euo pipefail

LOCAL_MODE=0
for arg in "$@"; do
  case "$arg" in
    --local) LOCAL_MODE=1 ;;
  esac
done

if [ "$LOCAL_MODE" -eq 1 ]; then
  BASE_DIR="$(pwd)/.agent"
  FILES=(
    "$BASE_DIR/agents/ui-visual-critic-subagent.md"
    "$BASE_DIR/rules/ui-visual-critic-subagent-rule.md"
    "$BASE_DIR/tools/saliency_cli.mjs"
    "$BASE_DIR/tools/saliency.html"
  )
else
  FILES=(
    "$HOME/.gemini/config/agents/ui-visual-critic-subagent.md"
    "$HOME/.gemini/config/rules/ui-visual-critic-subagent-rule.md"
    "$HOME/.gemini/antigravity/tools/saliency_cli.mjs"
    "$HOME/.gemini/antigravity/tools/saliency.html"
  )
fi

for f in "${FILES[@]}"; do
  if [ -f "$f" ]; then
    rm -f "$f"
    echo "Удалён: $f"
  else
    echo "Не найден (пропущен): $f"
  fi
done

echo "Удаление UI Visual Critic завершено."

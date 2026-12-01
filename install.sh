#!/usr/bin/env bash
set -euo pipefail

REPO_BASE="${AV_REPO_BASE:-https://raw.githubusercontent.com/sparkle-app/antigravity-ui-visual-critic/main/src}"
LOCAL_MODE=0

for arg in "$@"; do
  case "$arg" in
    --local) LOCAL_MODE=1 ;;
  esac
done

if [ "$LOCAL_MODE" -eq 1 ]; then
  BASE_DIR="$(pwd)/.agent"
  AGENTS_DIR="$BASE_DIR/agents"
  RULES_DIR="$BASE_DIR/rules"
  TOOLS_DIR="$BASE_DIR/tools"
  SCOPE_NAME="локально в проект ($BASE_DIR)"
else
  AGENTS_DIR="$HOME/.gemini/config/agents"
  RULES_DIR="$HOME/.gemini/config/rules"
  TOOLS_DIR="$HOME/.gemini/antigravity/tools"
  SCOPE_NAME="глобально ($HOME/.gemini)"
fi

mkdir -p "$AGENTS_DIR" "$RULES_DIR" "$TOOLS_DIR"

AGENT_PATH="$AGENTS_DIR/ui-visual-critic-subagent.md"
RULE_PATH="$RULES_DIR/ui-visual-critic-subagent-rule.md"
SALIENCY_CLI_PATH="$TOOLS_DIR/saliency_cli.mjs"
SALIENCY_HTML_PATH="$TOOLS_DIR/saliency.html"

curl -fsSL "$REPO_BASE/agents/ui-visual-critic-subagent.md" -o "$AGENT_PATH"
curl -fsSL "$REPO_BASE/tools/saliency_cli.mjs" -o "$SALIENCY_CLI_PATH"
curl -fsSL "$REPO_BASE/tools/saliency.html" -o "$SALIENCY_HTML_PATH"

ESCAPED_CLI_PATH="$(printf '%s' "$SALIENCY_CLI_PATH" | sed 's/[\\&|]/\\&/g')"
curl -fsSL "$REPO_BASE/rules/ui-visual-critic-subagent-rule.md" \
  | sed "s|{{SALIENCY_CLI_PATH}}|${ESCAPED_CLI_PATH}|g" > "$RULE_PATH"

echo "UI Visual Critic установлен $SCOPE_NAME:"
echo "  Субагент          : $AGENT_PATH"
echo "  Правило           : $RULE_PATH"
echo "  CLI-анализатор    : $SALIENCY_CLI_PATH"
echo "  HTML-анализатор   : $SALIENCY_HTML_PATH (для ручной проверки в браузере)"

if ! command -v node >/dev/null 2>&1; then
  echo "Внимание: Node.js не найден в PATH. Для автоматического расчёта карты внимания установите Node.js 18+." >&2
fi

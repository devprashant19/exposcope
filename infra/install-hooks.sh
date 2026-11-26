#!/usr/bin/env bash
# Installs a local pre-commit hook running gitleaks protect --staged.
set -euo pipefail

HOOK_PATH="$(git rev-parse --git-dir)/hooks/pre-commit"
cat > "$HOOK_PATH" <<'EOF'
#!/usr/bin/env bash
set -euo pipefail
if command -v gitleaks >/dev/null 2>&1; then
  gitleaks protect --staged --redact --verbose --config .gitleaks.toml
else
  echo "WARNING: gitleaks not found in PATH; install gitleaks to enforce secret scanning." >&2
fi
EOF
chmod +x "$HOOK_PATH"
echo "Installed gitleaks pre-commit hook at $HOOK_PATH"

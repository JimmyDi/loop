#!/usr/bin/env bash
set -euo pipefail

: "${GITEE_USER:?Set the GITEE_USER repository variable}"
: "${GITEE_REPO:?Set the GITEE_REPO repository variable}"
: "${GITEE_TOKEN:?Set the GITEE_TOKEN repository secret}"
if [[ ! "$GITEE_USER" =~ ^[A-Za-z0-9_.-]+$ || ! "$GITEE_REPO" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]]; then
  echo 'Invalid Gitee username or repository path.' >&2
  exit 1
fi

ref="$1"
expected_commit="${2:-}"
if [[ "$ref" != refs/heads/main && "$ref" != refs/tags/* ]]; then
  echo 'Expected the main branch or a tag.' >&2
  exit 1
fi
git check-ref-format "$ref"
git fetch --no-tags origin "$ref"
commit=
if [[ "$ref" == refs/tags/desktop-v* || -n "$expected_commit" ]]; then
  commit=$(git rev-parse 'FETCH_HEAD^{commit}')
fi
if [[ -n "$expected_commit" && "$commit" != "$expected_commit" ]]; then
  echo 'The GitHub tag does not point to the desktop build commit.' >&2
  exit 1
fi

askpass=$(mktemp "$RUNNER_TEMP/gitee-askpass.XXXXXX")
trap 'rm -f "$askpass"' EXIT
cat > "$askpass" <<'EOF'
#!/bin/sh
printf '%s\n' "$GITEE_TOKEN"
EOF
chmod 700 "$askpass"
GIT_TERMINAL_PROMPT=0 GIT_ASKPASS="$askpass" git -c credential.helper= \
  -c http.followRedirects=false push \
  "https://${GITEE_USER}@gitee.com/${GITEE_REPO}.git" "FETCH_HEAD:$ref" >&2
printf '%s\n' "$commit"

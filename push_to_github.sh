#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# push_to_github.sh — publish the PitchLab repo to GitHub WITHOUT ever
# exposing your token:
#   * the token is read from $GH_TOKEN, or prompted (hidden input) if unset
#   * the push uses a one-time authenticated URL; the token is NEVER written
#     to .git/config, remotes stay clean, and nothing is echoed
#
# Usage:
#   ./push_to_github.sh https://github.com/<you>/pitchlab.git
#
# Token scopes:
#   fine-grained: Repository access = your repo, Contents: Read and write
#   classic: the "repo" scope
#
# First run creates the initial commit (using your local git identity —
# you will be prompted for name/email if git is not configured yet).
# ---------------------------------------------------------------------------
set -euo pipefail
cd "$(dirname "$0")"

BRANCH="main"

usage() {
  sed -n '2,20p' "$0" | sed 's/^# \{0,1\}//'
  exit 0
}
[ "${1:-}" = "--help" ] || [ "${1:-}" = "-h" ] && usage

# --- 1. repo url ------------------------------------------------------------
REPO_URL="${1:-}"
while :; do
  [ -n "$REPO_URL" ] && break
  read -r -p "GitHub repo URL (https://github.com/OWNER/pitchlab.git): " REPO_URL
done
case "$REPO_URL" in
  https://github.com/*) : ;;
  *)
    echo "ERROR: the URL must look like https://github.com/OWNER/REPO(.git)" >&2
    exit 1
    ;;
esac
if [[ "$REPO_URL" == *"@"* ]]; then
  echo "ERROR: do not embed credentials in the URL — the script handles auth." >&2
  exit 1
fi

# --- 2. token ----------------------------------------------------------------
if [ -z "${GH_TOKEN:-}" ]; then
  read -r -s -p "GitHub token (input hidden): " GH_TOKEN
  echo
fi
if [ -z "${GH_TOKEN// /}" ]; then
  echo "ERROR: empty token — create one at github.com/settings/tokens (classic 'repo' scope, or fine-grained with Contents: read/write)." >&2
  exit 1
fi

# --- 3. git identity (only needed to author the commit) ----------------------
if [ ! -d .git ]; then git init -b "$BRANCH" >/dev/null; fi
if [ -z "$(git config user.name)" ] || [ -z "$(git config user.email)" ]; then
  echo "No git identity configured — used only to author YOUR commit (stored with --local)."
  read -r -p "Author name  (e.g. Your Name): " ANAME
  read -r -p "Author email (e.g. you@example.com): " AMAIL
  git config --local user.name  "$ANAME"
  git config --local user.email "$AMAIL"
fi

# --- 4. commit ----------------------------------------------------------------
git add -A
# safety net: never let .env (or a raw token file) ride along
if git diff --cached --name-only | grep -qE '(^|/)\.env$'; then
  echo "ERROR: .env is staged — check .gitignore before committing." >&2
  exit 1
fi
if git rev-parse HEAD >/dev/null 2>&1; then
  if ! git diff --cached --quiet; then
    git commit -q -m "PitchLab 3: publish updates ($(date +%Y-%m-%d))"
  fi
else
  git commit -q -m "PitchLab 3 — The AI Football Lab

12-module football-training platform (Next.js 16, on-device MediaPipe pose,
Prisma+SQLite, optional self-hosted SAM 3 / SAM 3D / SMPL-X engines).
See README.md and ARCHITECTURE.md."
fi

# --- 5. push (one-time authenticated URL; token never persisted) --------------
AUTH_URL="${REPO_URL/https:\/\//https:\/\/x-access-token:${GH_TOKEN}@}"
if ! git push "$AUTH_URL" "HEAD:refs/heads/${BRANCH}"; then
  cat >&2 <<'EOF'
Push failed. Common causes:
  401/403    : wrong token scope (classic: "repo"; fine-grained: Contents:
               Read and write) or the token is not authorized for this repo.
  rejected   : the GitHub repo was created with its own initial commit
               (README/.gitignore/license ticked at creation).
               Fix: delete the repo and recreate it EMPTY, re-run this script.
  network    : a proxy/firewall is blocking github.com.
EOF
  exit 1
fi
unset GH_TOKEN AUTH_URL

# --- 6. clean remote ----------------------------------------------------------
git remote remove origin >/dev/null 2>&1 || true
git remote add origin "$REPO_URL"
git fetch -q origin 2>/dev/null || true
git branch --set-upstream-to="origin/${BRANCH}" "$BRANCH" >/dev/null 2>&1 || true

echo
echo "Pushed to ${REPO_URL} (branch: ${BRANCH})."
echo "Next: invite teammates (Repo > Settings > Collaborators), then they run:"
echo "  git clone ${REPO_URL} && cd pitchlab"
echo "  npm install && echo 'DATABASE_URL=\"file:./db/custom.db\"' > .env"
echo "  npx prisma db push && npm run dev   # http://localhost:3000"

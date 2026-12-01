#!/usr/bin/env bash
# Usage: deploy/deploy.sh staging|production
set -euo pipefail

ENVIRONMENT="${1:?Usage: deploy/deploy.sh staging|production}"
case "$ENVIRONMENT" in staging | production) ;; *) echo "Unknown environment: $ENVIRONMENT" >&2; exit 1 ;; esac

if [ -z "${DEPLOY_HOST:-}" ] && [ -f .env ]; then
  DEPLOY_HOST=$(grep -E '^DEPLOY_HOST=' .env | cut -d= -f2- || true)
fi
HOST="${DEPLOY_HOST:?Set DEPLOY_HOST (user@server), in the environment or in .env}"
DIR="/opt/fitness-gym-$ENVIRONMENT"

if [ -z "${CI:-}" ] && [ -n "$(git status --porcelain)" ]; then
  echo "Commit or stash your changes first: only committed code is deployed." >&2
  exit 1
fi

echo "Deploying $(git rev-parse --short HEAD) to $ENVIRONMENT ($HOST:$DIR)"
ssh "$HOST" "test -f $DIR/deploy/.env" || { echo "Missing $DIR/deploy/.env on the server (see deploy/env.example)." >&2; exit 1; }
git archive --format=tar HEAD | ssh "$HOST" "cd $DIR && find . -mindepth 1 -maxdepth 1 ! -name deploy -exec rm -rf {} + && tar -xf - --exclude=deploy/.env"
ssh "$HOST" "cd $DIR/deploy && docker compose up -d --build --remove-orphans && docker image prune -f >/dev/null"

PORT=$(ssh "$HOST" "grep ^APP_PORT= $DIR/deploy/.env | cut -d= -f2")
for _ in $(seq 1 30); do
  if ssh "$HOST" "curl -fsS http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then
    echo "Healthy."
    exit 0
  fi
  sleep 2
done
echo "API did not become healthy. Logs: ssh $HOST 'cd $DIR/deploy && docker compose logs --tail=100 app'" >&2
exit 1

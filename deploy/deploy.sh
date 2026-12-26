#!/usr/bin/env bash
# Releases Twiggy Genie on this server.
#
#   sudo ./deploy/deploy.sh            the newest version
#   sudo ./deploy/deploy.sh <commit>   an earlier version (rollback)
#
# <commit> is a full hash, or the first 7 or more characters of one in .deploy-history.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."

ENV_FILE=.env.production
HISTORY=.deploy-history # one line for each successful release: date commit
export TWIGGY_REGISTRY="${TWIGGY_REGISTRY:-ghcr.io/krish-0210}"
export COMPOSE_FILE="${COMPOSE_FILE:-docker-compose.prod.yml}"

# --- Helpers ---

STEP="start"
step() { STEP="$1"; echo "==> $STEP"; }
fail() { printf '%s\n' "$@" >&2; exit 1; }
trap '[ $? -eq 0 ] || echo "Deployment stopped at: $STEP" >&2' EXIT

compose() { docker compose --env-file "$ENV_FILE" --profile release "$@"; }

pull_failed() {
  fail "Could not pull $1. The two usual causes:" \
    "- GitHub Actions has not finished building this commit, or it failed." \
    "- The package is private. Make it public on GitHub, or run: sudo docker login ghcr.io"
}

# Waits up to 2 minutes. A crash, a restart or a failed health check ends the wait at once.
wait_until_healthy() {
  local deadline=$((SECONDS + 120)) state
  while [ "$SECONDS" -lt "$deadline" ]; do
    state=$(docker inspect --format '{{.State.Status}} {{.State.Health.Status}} {{.RestartCount}}' "$(compose ps -aq app)")
    case "$state" in
      "running healthy 0") return 0 ;;
      "running starting 0") sleep 2 ;;
      *) echo "The app container is: $state (status, health, restarts)"; return 1 ;;
    esac
  done
  echo "The app was not healthy after 2 minutes."
  return 1
}

app_failed() {
  echo "--- Last log lines of the app ---"
  compose logs --no-log-prefix --tail 40 app || true
  echo "---------------------------------"
  [ -n "$PREVIOUS" ] || fail "The app does not work. Fix the problem above (often a value in $ENV_FILE) and run this again."
  fail "The new version does not work. Is a value in $ENV_FILE wrong? Fix it and run this again." \
    "Or go back with: sudo ./deploy/deploy.sh $PREVIOUS"
}

# Caddy needs a moment on its first start, so try a few times.
reload_caddy() {
  for _ in 1 2 3 4 5; do
    if compose exec -T caddy caddy reload --config /etc/caddy/Caddyfile >/dev/null 2>&1; then return 0; fi
    sleep 2
  done
  return 1
}

# Keeps the images of the last 3 different releases. The running one is the newest of them.
remove_old_images() {
  local keep repo tag
  keep=$(tac "$HISTORY" | awk '!seen[$2]++ && ++count <= 3 { print $2 }')
  for repo in "$TWIGGY_REGISTRY/twiggy-genie" "$TWIGGY_REGISTRY/twiggy-genie-migrate"; do
    for tag in $(docker image ls --format '{{.Tag}}' "$repo" | grep -E '^[0-9a-f]{40}$'); do
      grep -q "$tag" <<<"$keep" || docker image rm "$repo:$tag" >/dev/null || echo "Warning: could not remove $repo:$tag"
    done
  done
}

# --- Release ---

step "Check the server"
[ $# -le 1 ] || fail "Usage: sudo ./deploy/deploy.sh [commit]"
docker info >/dev/null 2>&1 || fail "Docker is not installed or not usable. Try again with sudo."
docker compose version >/dev/null 2>&1 || fail "The Docker Compose plugin is missing. Install docker-compose-plugin (with Ubuntu's own Docker: docker-compose-v2)."
exec 9>.deploy.lock
flock -n 9 || fail "Another deployment is running. Wait until it ends."
touch "$HISTORY"

# These checks name a variable, but never show a value.
step "Check $ENV_FILE"
[ -f "$ENV_FILE" ] || fail "$ENV_FILE is missing. Copy deploy/.env.production.example to $ENV_FILE and fill it in."
[ -z "$(find "$ENV_FILE" -perm -004)" ] || echo "Warning: every user can read $ENV_FILE. Run: sudo chmod 600 $ENV_FILE"
for name in SITE_ADDRESSES DATABASE_URL GEMINI_API_KEY MCP_ALLOWED_ORIGIN_HOSTNAMES; do
  grep -qE "^$name=.+" "$ENV_FILE" || fail "$name is missing in $ENV_FILE."
done
if grep -qE '^[^#]*CHANGE_ME' "$ENV_FILE"; then fail "$ENV_FILE still has a CHANGE_ME in it."; fi
if grep -qE "^[^#']*\\$" "$ENV_FILE"; then fail "A value in $ENV_FILE has a \$. Write %24 in the database password, use single quotes elsewhere."; fi
# Compose would show the broken line, and it may hold a secret. So its message is hidden.
TWIGGY_TAG=check compose config --quiet 2>/dev/null || fail "Docker Compose cannot read $COMPOSE_FILE or $ENV_FILE. Look for a line without NAME= or a quote that is not closed."

step "Choose the version"
if [ $# -eq 0 ]; then
  latest="$TWIGGY_REGISTRY/twiggy-genie:latest"
  docker pull --quiet "$latest" >/dev/null || pull_failed "$latest"
  commit=$(docker image inspect --format '{{index .Config.Labels "org.opencontainers.image.revision"}}' "$latest")
  [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || fail "$latest does not say which commit it was built from."
elif [[ "$1" =~ ^[0-9a-f]{40}$ ]]; then
  commit="$1"
elif [[ "$1" =~ ^[0-9a-f]{7,39}$ ]]; then
  commit=$(awk -v start="$1" 'index($2, start) == 1 { print $2 }' "$HISTORY" | sort -u)
  [ -n "$commit" ] || fail "No release in $HISTORY starts with $1. Use the full 40-character commit hash."
  [ "${#commit}" -eq 40 ] || fail "More than one release starts with $1. Use more characters."
else
  fail "'$1' is not a commit. Use a full hash, or 7 or more characters of one in $HISTORY."
fi
export TWIGGY_TAG="$commit"
PREVIOUS=$(awk -v now="$commit" '$2 != now { last = $2 } END { print last }' "$HISTORY")
echo "Version: $commit"

step "Pull the images"
compose pull --quiet app || pull_failed "$TWIGGY_REGISTRY/twiggy-genie:$commit"
compose pull --quiet migrate || pull_failed "$TWIGGY_REGISTRY/twiggy-genie-migrate:$commit"
compose pull --quiet caddy || fail "Could not pull the Caddy image from Docker Hub. Try again in a few minutes."

step "Check the Caddyfile"
report=$(compose run --rm --no-deps -T caddy caddy validate --config /etc/caddy/Caddyfile 2>&1) ||
  fail "$report" "The Caddyfile or SITE_ADDRESSES has a mistake (see above). Nothing was changed."

step "Update the database"
compose run --rm --no-deps -T migrate ||
  fail "The database update failed (see above). The app was not switched: the old version, if any, still runs."

# Always a new container, so that its health and restart count start fresh.
step "Start the app and wait until it is healthy"
compose up -d --no-deps --force-recreate app || app_failed
wait_until_healthy || app_failed

step "Start Caddy"
compose up -d --no-deps caddy || fail "Caddy did not start (see above). Is another program using port 80 or 443?"
reload_caddy || { compose logs --tail 40 caddy; fail "Caddy did not accept the Caddyfile (see above)."; }

step "Finish"
echo "$(date -u +%Y-%m-%dT%H:%M:%SZ) $commit" >>"$HISTORY"
remove_old_images || echo "Warning: could not remove old images."
echo "Done. Running version: $commit"
site=$(sed -n 's/^SITE_ADDRESSES=//p' "$ENV_FILE" | cut -d, -f1)
echo "Now open https://$site/api/health (the first certificate can take a minute)."
echo "Logs: sudo docker logs -f twiggy-app-1, and twiggy-caddy-1 for certificate problems"
[ -z "$PREVIOUS" ] || echo "Go back to the version before: sudo ./deploy/deploy.sh $PREVIOUS"

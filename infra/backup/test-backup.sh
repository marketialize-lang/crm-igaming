#!/usr/bin/env bash
# Regression: failures in each stage of the real backup pipeline must fail `once`
# and must never be reported as a completed backup.
set -Eeuo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/bin"

cat > "$TMP/bin/pg_dump" <<'STUB'
#!/bin/sh
if [ "${BACKUP_FAIL_STAGE:-}" = pg_dump ]; then exit 17; fi
printf 'dump-bytes'
STUB
cat > "$TMP/bin/age" <<'STUB'
#!/bin/sh
if [ "${BACKUP_FAIL_STAGE:-}" = age ]; then cat >/dev/null; exit 18; fi
cat
STUB
cat > "$TMP/bin/rclone" <<'STUB'
#!/bin/sh
cat >/dev/null
if [ "${BACKUP_FAIL_STAGE:-}" = rclone ]; then exit 19; fi
exit 0
STUB
chmod +x "$TMP/bin/pg_dump" "$TMP/bin/age" "$TMP/bin/rclone"

for stage in pg_dump age rclone; do
  set +e
  output="$(PATH="$TMP/bin:$PATH" BACKUP_FAIL_STAGE="$stage" \
    R2_BUCKET=test BACKUP_AGE_RECIPIENT=age1test \
    R2_ACCESS_KEY_ID=test R2_SECRET_ACCESS_KEY=test R2_ENDPOINT=https://r2.invalid \
    bash "$ROOT/backup.sh" once 2>&1)"
  status=$?
  set -e
  if [ "$status" -eq 0 ]; then
    printf 'FAIL: %s failure returned success\n%s\n' "$stage" "$output" >&2
    exit 1
  fi
  if [[ "$output" == *"[backup] concluido"* ]]; then
    printf 'FAIL: %s failure printed completion\n%s\n' "$stage" "$output" >&2
    exit 1
  fi
  [[ "$output" == *"[backup] FALHOU"* ]] || {
    printf 'FAIL: %s failure did not report pipeline error\n%s\n' "$stage" "$output" >&2
    exit 1
  }
done

echo "OK: pg_dump, age e rclone failures all return nonzero without a success message"

#!/usr/bin/env bash
set -euo pipefail

umask 077
backup_directory=${1:?}
: "${PGDATABASE:?}"
backup_date=$(date -u +%Y%m%dT%H%M%SZ)
backup_temp=$(mktemp -- "$backup_directory/.liga-$backup_date-XXXXXX")
trap 'rm -f -- "$backup_temp"' EXIT

pg_dump --no-password --format=custom --file="$backup_temp"
pg_restore --list "$backup_temp" >/dev/null

backup_name=${backup_temp##*/}
backup_file="$backup_directory/${backup_name#.}.dump"
mv -- "$backup_temp" "$backup_file"
printf '%s\n' "$backup_file"

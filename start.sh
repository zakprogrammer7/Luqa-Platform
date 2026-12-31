#!/usr/bin/env bash
# Starts LUQA. The first time, it copies the students from the old project.
# The old project's data is only read. Use "bash start.sh --empty" to start with no students.
set -euo pipefail
cd "$(dirname "$0")"
umask 077

OLD_VOLUME=lujproj-db-restored
READER=luqa-read-old-db
COUNTS='select (select count(*) from "Students"), (select count(*) from "Files"), (select count(*) from "Tasks")'

stop() {
  echo
  echo "STOPPED: $1"
  exit 1
}
new_sql() {
  docker compose exec -T db psql -U postgres -d lujproj -v ON_ERROR_STOP=1 "$@"
}

docker info >/dev/null 2>&1 || stop "Docker is not running. Open Docker, then try again."

docker volume create luqa-platform-db >/dev/null
docker compose up -d --wait db

ready=$(new_sql -Atc "select to_regclass('public.\"Students\"') is not null" </dev/null)
if [ "$ready" = t ] && [ "$(new_sql -Atc "select not exists (select from information_schema.columns where table_name = 'Admins' and column_name = 'IsBase')" </dev/null)" = t ]; then
  # Before an update changes this database, save a copy of it.
  docker compose exec -T db pg_dump -U postgres -d lujproj --no-owner --no-privileges \
    > "backups/before-update-$(date +%F_%H%M%S).sql" </dev/null \
    || stop "A copy of your data could not be saved, so nothing was updated."
  echo "Saved a copy of your data in backups."
fi

if [ "$ready" = f ] && [ "${1:-}" = --empty ]; then
  new_sql -q --single-transaction < database/empty.sql >/dev/null
  echo "Started with no students."
elif [ "$ready" = f ]; then
  docker volume inspect "$OLD_VOLUME" >/dev/null 2>&1 \
    || stop "The old database was not found on this computer. To start with no students, run: bash start.sh --empty"

  # Read from the old database if it is open; if not, open it for a moment.
  old=$(docker ps -q --filter "volume=$OLD_VOLUME" | head -n 1)
  if [ -z "$old" ]; then
    docker start "$READER" >/dev/null 2>&1 \
      || docker run -d --name "$READER" -v "$OLD_VOLUME:/var/lib/postgresql" postgres:18 >/dev/null
    old=$READER
    trap 'docker stop "$READER" >/dev/null' EXIT
    for _ in $(seq 60); do
      docker exec "$old" pg_isready -q -h 127.0.0.1 -U postgres -d lujproj && break
      sleep 1
    done
  fi

  echo "Copying the students from the old project..."
  copy="backups/first-copy-$(date +%F_%H%M%S).sql"
  docker exec "$old" pg_dump -U postgres -d lujproj --no-owner --no-privileges > "$copy" \
    || stop "The old database could not be read. Nothing was changed."
  # All or nothing: if anything fails, the new database stays empty and you can try again.
  new_sql -q --single-transaction < "$copy" >/dev/null \
    || stop "The copy did not finish. The old data is safe. Run this again."
  before=$(docker exec "$old" psql -U postgres -d lujproj -Atc "$COUNTS")
  after=$(new_sql -Atc "$COUNTS" </dev/null)
  echo "Students | files | tasks in the old project: $before"
  echo "Students | files | tasks in LUQA:            $after"
  [ "$before" = "$after" ] || echo "WARNING: the numbers are different. Tell Claude before you use LUQA."
fi

docker compose up -d --build
echo
echo "LUQA is ready: http://localhost:4300"

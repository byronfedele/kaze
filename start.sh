#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")"

PORT=8000
URL="http://localhost:${PORT}"

if command -v python3 >/dev/null 2>&1; then
  PY="python3"
elif command -v python >/dev/null 2>&1; then
  PY="python"
else
  echo "Error: Python 3 is required to serve Kaze locally." >&2
  echo "Install Python 3 from https://www.python.org/downloads/ and try again." >&2
  exit 1
fi

echo "Starting Kaze at ${URL}"
echo "Serving from: $(pwd)"
echo "Press Ctrl+C to stop."

(
  sleep 0.8
  if command -v open >/dev/null 2>&1; then
    open "${URL}" >/dev/null 2>&1 || true
  elif command -v xdg-open >/dev/null 2>&1; then
    xdg-open "${URL}" >/dev/null 2>&1 || true
  fi
) &

exec "${PY}" -m http.server "${PORT}" --bind 127.0.0.1

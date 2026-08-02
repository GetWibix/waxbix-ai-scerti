#!/bin/sh
# AI Guardian — Quick health check script (for Docker healthcheck)
set -e

# Check if process is running
if pgrep -f "node.*agent/index" > /dev/null 2>&1; then
  echo "OK: Guardian agent is running"
  exit 0
else
  echo "ERROR: Guardian agent is not running"
  exit 1
fi

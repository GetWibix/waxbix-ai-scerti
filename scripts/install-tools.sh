#!/bin/bash
# AI Guardian — Install required tools on the host
# Run this on the VPS to ensure all tools are available

set -e

echo "=== AI Guardian — Installing required tools ==="

# Update packages
apt-get update -qq

# Install system tools
apt-get install -y -qq \
  lynis \
  openssl \
  jq \
  curl \
  netcat-openbsd \
  dnsutils \
  util-linux \
  procps \
  lsof \
  fail2ban \
  rkhunter

# Install Node.js tools
npm install -g pm2

# Enable fail2ban
systemctl enable fail2ban --now

# Test installations
echo ""
echo "=== Verification ==="
for tool in lynis openssl jq curl nc dig ss lsof fail2ban-client pm2; do
  if command -v $tool > /dev/null 2>&1; then
    echo "✅ $tool: $(command -v $tool)"
  else
    echo "❌ $tool: NOT FOUND"
  fi
done

echo ""
echo "=== Done! ==="

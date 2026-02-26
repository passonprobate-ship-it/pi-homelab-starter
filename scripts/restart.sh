#!/bin/bash
# Restart all Pi Homelab services

INSTALL_DIR="$HOME/.pi-homelab"

# Source environment
if [ -f "$INSTALL_DIR/.env" ]; then
    set -a
    source "$INSTALL_DIR/.env"
    set +a
fi

echo "🔄 Restarting services..."

sudo systemctl restart mcp-server
sleep 2
sudo systemctl restart telegram-bot
sudo systemctl restart dashboard
sudo systemctl restart backup-web

echo "✅ All services restarted"
echo ""
echo "Check status: ~/.pi-homelab/scripts/status.sh"

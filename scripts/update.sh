#!/bin/bash
# Update Pi Homelab Starter - Pull latest and backup
# Usage: ~/.pi-homelab/scripts/update.sh

set -e

INSTALL_DIR="$HOME/.pi-homelab"
REPO_URL="https://github.com/passonprobate-ship-it/pi-homelab-starter"
BACKUP_DIR="$HOME/backups"

echo "🔄 Updating Pi Homelab Starter..."
echo "=================================="

# Create backup of current version
TIMESTAMP=$(date +%Y%m%d-%H%M%S)
BACKUP_NAME="pi-homelab-$TIMESTAMP"

echo "📦 Creating backup: $BACKUP_NAME"

# Backup the .env file
cp "$INSTALL_DIR/.env" "$BACKUP_DIR/$BACKUP_NAME.env" 2>/dev/null || true

# Backup current installation as zip
cd "$INSTALL_DIR"
zip -r "$BACKUP_DIR/$BACKUP_NAME.zip" . -x ".git/*" -x "node_modules/*" -x "dist/*" 2>/dev/null || true

echo "   Backup saved to: $BACKUP_DIR/$BACKUP_NAME.zip"

# Pull latest from git
echo ""
echo "📥 Pulling latest from GitHub..."

# Initialize git if needed
if [ ! -d "$INSTALL_DIR/.git" ]; then
    git clone "$REPO_URL" "$INSTALL_DIR"
else
    cd "$INSTALL_DIR"
    git fetch origin
    git pull origin main --allow-unrelated-histories
fi

# Rebuild MCP server
if [ -d "$INSTALL_DIR/mcp" ]; then
    echo ""
    echo "🔨 Rebuilding MCP server..."
    cd "$INSTALL_DIR/mcp"
    npm install --silent 2>/dev/null || true
    npm run build 2>/dev/null || true
fi

# Restart services
echo ""
echo "🚀 Restarting services..."
sudo systemctl restart mcp-server
sleep 2
sudo systemctl restart telegram-bot
sudo systemctl restart dashboard

echo ""
echo "✅ Update complete!"
echo ""
echo "📋 Backups:"
ls -la "$BACKUP_DIR"/pi-homelab-*.zip 2>/dev/null | tail -5

echo ""
echo "To rollback: unzip the backup zip to $INSTALL_DIR and restart services"

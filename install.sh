#!/bin/bash
#
# Pi Homelab Starter - Interactive Installer
# Run: curl -fsSL https://raw.githubusercontent.com/passonprobate-ship-it/pi-homelab-starter/main/install.sh | bash
#

set -e

# Colors
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
NC='\033[0m' # No Color

# Config
INSTALL_DIR="$HOME/.pi-homelab"
REPO_URL="https://github.com/passonprobate-ship-it/pi-homelab-starter"

echo -e "${BLUE}"
echo "╔═══════════════════════════════════════════════════════════╗"
echo "║          🍓 Pi Homelab Starter - Installer                ║"
echo "╚═══════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# Check if running as root (shouldn't be)
if [ "$EUID" -eq 0 ]; then
    echo -e "${YELLOW}⚠️  Warning: Running as root is not recommended. Running as regular user instead.${NC}"
fi

# Check if Raspberry Pi
echo -e "${BLUE}📋 Checking system...${NC}"
if grep -q "Raspberry" /proc/cpuinfo 2>/dev/null; then
    echo "   ✓ Raspberry Pi detected"
else
    echo -e "   ${YELLOW}⚠️  Not a Raspberry Pi - continuing anyway...${NC}"
fi

# Check internet
if ping -c 1 -W 2 8.8.8.8 &> /dev/null; then
    echo "   ✓ Internet connection detected"
else
    echo -e "   ${RED}✗ No internet connection${NC}"
    exit 1
fi

echo ""
echo -e "${BLUE}📦 Installing system dependencies...${NC}"
echo "   (This may take a few minutes)"

# Update apt
sudo apt update -qq

# Install core dependencies
sudo apt install -y -qq \
    curl \
    wget \
    git \
    gnupg \
    ca-certificates \
    apt-transport-https \
    unzip \
    zip \
    rsync \
    python3 \
    python3-pip \
    python3-venv \
    python3-dev \
    build-essential \
    jq

# Install Node.js 20.x
if ! command -v node &> /dev/null || [ "$(node -v | cut -d. -f1 | tr -d 'v')" -lt 20 ]; then
    echo "   Installing Node.js..."
    curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash - > /dev/null 2>&1
    sudo apt install -y -qq nodejs
fi
echo "   ✓ Node.js $(node -v)"

# Install Python packages
pip3 install --break-system-packages -q flask requests python-telegram-bot
echo "   ✓ Python packages installed"

# Create install directory
mkdir -p "$INSTALL_DIR"
cd "$INSTALL_DIR"

# Clone or update repo
echo ""
echo -e "${BLUE}📥 Downloading Pi Homelab files...${NC}"
if [ -d "$INSTALL_DIR/.git" ]; then
    echo "   Updating existing installation..."
    cd "$INSTALL_DIR"
    git pull -q
else
    echo "   Cloning repository..."
    git clone --depth 1 "$REPO_URL" "$INSTALL_DIR" 2>/dev/null || {
        echo -e "${YELLOW}   ⚠️  Could not clone - will use bundled files${NC}"
    }
fi

# If clone failed, check if we have local files
if [ ! -f "$INSTALL_DIR/install.sh" ]; then
    echo -e "${RED}✗ Could not download files. Please check your internet connection.${NC}"
    exit 1
fi

# =============================================================================
# INTERACTIVE CONFIGURATION
# =============================================================================
echo ""
echo -e "${BLUE}"
echo "╔═══════════════════════════════════════════════════════════╗"
echo "║          🔐 Configuration - Enter Your Keys              ║"
echo "╚═══════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# Function to prompt for required input
prompt_required() {
    local var_name="$1"
    local description="$2"
    local value=""
    
    while [ -z "$value" ]; do
        read -p "🔑 $description: " value
        if [ -z "$value" ]; then
            echo -e "   ${RED}This is required. Please enter a value.${NC}"
        fi
    done
    echo "$value"
}

# Function to prompt for optional input
prompt_optional() {
    local description="$1"
    local default="$2"
    
    read -p "🔐 $description (default: $default): " value
    echo "${value:-$default}"
}

# Telegram Bot Token
TELEGRAM_BOT_TOKEN=$(prompt_required "TELEGRAM_BOT_TOKEN" "Telegram Bot Token (get from @BotFather on Telegram)")
echo "   ✓ Telegram token saved"

# OpenRouter API Key
OPENROUTER_API_KEY=$(prompt_required "OPENROUTER_API_KEY" "OpenRouter API Key (get from https://openrouter.ai/settings)")
echo "   ✓ OpenRouter key saved"

# MCP API Key - generate if empty
read -p "🔑 MCP API Key (press Enter to generate random): " MCP_API_KEY
if [ -z "$MCP_API_KEY" ]; then
    MCP_API_KEY=$(openssl rand -hex 32 2>/dev/null || cat /dev/urandom | tr -dc 'a-f0-9' | fold -w 64 | head -1)
    echo "   ✓ Generated random MCP API key"
else
    echo "   ✓ MCP API key saved"
fi

# AgentMail API Key (optional)
AGENTMAIL_API_KEY=$(prompt_optional "AgentMail API Key (optional)" "skip")
if [ "$AGENTMAIL_API_KEY" = "skip" ]; then
    AGENTMAIL_API_KEY=""
    echo "   ○ AgentMail skipped"
else
    echo "   ✓ AgentMail key saved"
fi

# Setup Tailscale prompt
read -p "🔒 Setup Tailscale for remote access? (y/n): " SETUP_TAILSCALE
if [ "$SETUP_TAILSCALE" = "y" ]; then
    TAILSCALE_AUTH_KEY=$(prompt_required "TAILSCALE_AUTH_KEY" "Tailscale Auth Key (get from Tailscale admin console)")
    echo "   ✓ Tailscale will be configured"
else
    TAILSCALE_AUTH_KEY=""
    echo "   ○ Tailscale skipped"
fi

# =============================================================================
# WRITE CONFIG
# =============================================================================
echo ""
echo -e "${BLUE}💾 Saving configuration...${NC}"

# Create config directory
mkdir -p "$HOME/backups/incoming" "$HOME/backups/completed"

# Write .env file
cat > "$INSTALL_DIR/.env" << EOF
# Pi Homelab Configuration
# Generated by Pi Homelab Starter

MCP_API_KEY=$MCP_API_KEY
OPENROUTER_API_KEY=$OPENROUTER_API_KEY
TELEGRAM_BOT_TOKEN=$TELEGRAM_BOT_TOKEN
AGENTMAIL_API_KEY=$AGENTMAIL_API_KEY
TAILSCALE_AUTH_KEY=$TAILSCALE_AUTH_KEY

# Configuration
MCP_PORT=3333
DASHBOARD_PORT=8080
BACKUP_PORT=8090
PI_HOSTNAME=$(hostname)
EOF

chmod 600 "$INSTALL_DIR/.env"
echo "   ✓ Configuration saved to $INSTALL_DIR/.env"

# =============================================================================
# BUILD COMPONENTS
# =============================================================================
echo ""
echo -e "${BLUE}🔨 Building components...${NC}"

# Build MCP server
if [ -d "$INSTALL_DIR/mcp" ]; then
    echo "   Building MCP server..."
    cd "$INSTALL_DIR/mcp"
    npm install --silent > /dev/null 2>&1
    npm run build > /dev/null 2>&1
    echo "   ✓ MCP server built"
fi

# =============================================================================
# SETUP SYSTEMD SERVICES
# =============================================================================
echo ""
echo -e "${BLUE}⚙️  Configuring systemd services...${NC}"

# Load environment
set -a
source "$INSTALL_DIR/.env"
set +a

# MCP Server service
echo "   Creating mcp-server.service..."
sudo tee /etc/systemd/system/mcp-server.service > /dev/null << 'EOFMCP'
[Unit]
Description=Raspberry Pi MCP Server
After=network.target

[Service]
Type=simple
User=${USER}
WorkingDirectory=INSTALL_DIR_PLACEHOLDER
Environment=NODE_ENV=production
Environment=MCP_PORT=${MCP_PORT}
Environment=MCP_API_KEY=${MCP_API_KEY}
Environment=OPENROUTER_API_KEY=${OPENROUTER_API_KEY}
Environment=HOME=${HOME}
ExecStart=/usr/bin/node INSTALL_DIR_PLACEHOLDER/mcp/dist/index.js
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOFMCP

# Fix the paths
sudo sed -i "s|INSTALL_DIR_PLACEHOLDER|$INSTALL_DIR|g" /etc/systemd/system/mcp-server.service

# Telegram Bot service
echo "   Creating telegram-bot.service..."
sudo tee /etc/systemd/system/telegram-bot.service > /dev/null << 'EOFBOT'
[Unit]
Description=Pi Telegram Bot
After=network.target mcp-server.service

[Service]
Type=simple
User=${USER}
WorkingDirectory=INSTALL_DIR_PLACEHOLDER/telegram-bot
Environment=TELEGRAM_BOT_TOKEN=${TELEGRAM_BOT_TOKEN}
Environment=OPENROUTER_API_KEY=${OPENROUTER_API_KEY}
Environment=MCP_API_KEY=${MCP_API_KEY}
Environment=MCP_URL=http://localhost:${MCP_PORT}
Environment=AGENTMAIL_API_KEY=${AGENTMAIL_API_KEY}
ExecStart=/usr/bin/python3 INSTALL_DIR_PLACEHOLDER/telegram-bot/bot.py
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOFBOT

sudo sed -i "s|INSTALL_DIR_PLACEHOLDER|$INSTALL_DIR|g" /etc/systemd/system/telegram-bot.service

# Dashboard service
echo "   Creating dashboard.service..."
sudo tee /etc/systemd/system/dashboard.service > /dev/null << 'EOFDB'
[Unit]
Description=Pi Dashboard
After=network.target

[Service]
Type=simple
User=${USER}
WorkingDirectory=INSTALL_DIR_PLACEHOLDER/dashboard
Environment=FLASK_APP=app.py
Environment=MCP_API_KEY=${MCP_API_KEY}
Environment=AGENTMAIL_API_KEY=${AGENTMAIL_API_KEY}
Environment=TELEGRAM_BOT_TOKEN=${TELEGRAM_BOT_TOKEN}
ExecStart=/usr/bin/python3 INSTALL_DIR_PLACEHOLDER/dashboard/app.py
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOFDB

sudo sed -i "s|INSTALL_DIR_PLACEHOLDER|$INSTALL_DIR|g" /etc/systemd/system/dashboard.service

# Backup-web service
echo "   Creating backup-web.service..."
sudo tee /etc/systemd/system/backup-web.service > /dev/null << 'EOFBK'
[Unit]
Description=Backup Web Interface
After=network.target

[Service]
Type=simple
User=${USER}
WorkingDirectory=INSTALL_DIR_PLACEHOLDER/backups-web
ExecStart=/usr/bin/python3 INSTALL_DIR_PLACEHOLDER/backups-web/server.py
Restart=always
RestartSec=10

[Install]
WantedBy=multi-user.target
EOFBK

sudo sed -i "s|INSTALL_DIR_PLACEHOLDER|$INSTALL_DIR|g" /etc/systemd/system/backup-web.service

# Reload systemd
sudo systemctl daemon-reload
echo "   ✓ Services configured"

# =============================================================================
# OPTIONAL: TAILSCALE SETUP
# =============================================================================
if [ -n "$TAILSCALE_AUTH_KEY" ]; then
    echo ""
    echo -e "${BLUE}🔒 Setting up Tailscale...${NC}"
    
    # Install Tailscale
    if ! command -v tailscale &> /dev/null; then
        curl -fsSL https://tailscale.com/install.sh | sh > /dev/null 2>&1
    fi
    
    # Authenticate
    sudo tailscale up --authkey="$TAILSCALE_AUTH_KEY" --operator="$USER" > /dev/null 2>&1
    echo "   ✓ Tailscale installed and authenticated"
    
    TAILSCALE_IP=$(tailscale ip -4 2>/dev/null || echo "not available yet")
else
    TAILSCALE_IP="not configured"
fi

# =============================================================================
# START SERVICES
# =============================================================================
echo ""
echo -e "${BLUE}🚀 Starting services...${NC}"

# Start MCP first (others depend on it)
sudo systemctl start mcp-server
sleep 2
sudo systemctl start telegram-bot
sudo systemctl start dashboard
sudo systemctl start backup-web

# Enable services to start on boot
sudo systemctl enable mcp-server
sudo systemctl enable telegram-bot
sudo systemctl enable dashboard
sudo systemctl enable backup-web

echo "   ✓ Services started"

# =============================================================================
# FINAL INFO
# =============================================================================
echo ""
echo -e "${GREEN}"
echo "╔═══════════════════════════════════════════════════════════╗"
echo "║          ✅ Installation Complete!                       ║"
echo "╚═══════════════════════════════════════════════════════════╝"
echo -e "${NC}"

# Get IP addresses
LAN_IP=$(hostname -I | awk '{print $1}')
WLAN_IP=$(ip addr show wlan0 2>/dev/null | grep -oP 'inet \K[\d.]+' || echo "N/A")

echo -e "${BLUE}📍 Access Points:${NC}"
echo "   ┌─────────────────────────────────────────────────────┐"
echo "   │ Local Network:                                      │"
echo "   │   Dashboard:    http://$LAN_IP:8080                 │"
echo "   │   MCP Server:   http://$LAN_IP:3333                 │"
echo "   │   Health Check: http://$LAN_IP:3333/health          │"
if [ -n "$TAILSCALE_IP" ] && [ "$TAILSCALE_IP" != "not available yet" ]; then
echo "   │                                                     │"
echo "   │ Tailscale (Remote):                                  │"
echo "   │   Dashboard:    http://$TAILSCALE_IP:8080           │"
echo "   │   MCP Server:   http://$TAILSCALE_IP:3333          │"
fi
echo "   └─────────────────────────────────────────────────────┘"

echo ""
echo -e "${BLUE}🔧 Management Commands:${NC}"
echo "   Check status:  $INSTALL_DIR/scripts/status.sh"
echo "   Restart:       $INSTALL_DIR/scripts/restart.sh"
echo "   Stop:          $INSTALL_DIR/scripts/stop.sh"
echo "   View logs:     sudo journalctl -u mcp-server -f"

echo ""
echo -e "${YELLOW}📝 Important:${NC}"
echo "   • Your MCP API Key: $MCP_API_KEY"
echo "   • Config file: $INSTALL_DIR/.env"
echo "   • If you need to change keys, edit: $INSTALL_DIR/.env"
echo "   • After editing .env, run: $INSTALL_DIR/scripts/restart.sh"

echo ""
echo -e "${GREEN}🎉 Enjoy your Pi Homelab!${NC}"

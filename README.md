# 🍓 Pi Homelab Starter

One-command bootstrap for a Raspberry Pi with MCP server, Telegram bot, memory service, and web dashboard.

## Quick Start

```bash
curl -fsSL https://raw.githubusercontent.com/passonprobate-ship-it/pi-homelab-starter/main/install.sh | bash
```

## What's Included

| Component | Description |
|-----------|-------------|
| **MCP Server** | 30+ tools for shell, files, GPIO, Docker, system management, backups |
| **Memory Service** | Semantic memory storage with OpenRouter embeddings |
| **Telegram Bot** | AI-powered bot with MCP tool access |
| **Dashboard** | Web UI with file manager, terminal, system stats |
| **Backups-web** | Backup browser interface |

## Requirements

- Raspberry Pi 3 or newer
- Raspberry Pi OS (Lite or Desktop)
- Internet connection
- Telegram bot token (from @BotFather)
- OpenRouter API key (for memory + AI features)

## Setup

1. Run the installer:
   ```bash
   curl -fsSL https://raw.githubusercontent.com/passonprobate-ship-it/pi-homelab-starter/main/install.sh | bash
   ```

2. The installer will prompt for:
   - Telegram Bot Token
   - OpenRouter API Key  
   - MCP API Key (auto-generated if left blank)
   - AgentMail API Key (optional)
   - Tailscale setup (optional)

3. Services start automatically!

## Access Points

| Service | URL |
|---------|-----|
| Dashboard | http://YOUR_PI_IP:8080 |
| MCP Server | http://YOUR_PI_IP:3333 |
| Health Check | http://YOUR_PI_IP:3333/health |
| Backup Browser | http://YOUR_PI_IP:8090 |

## Management Commands

```bash
# Check status
~/.pi-homelab/scripts/status.sh

# Update to latest version
~/.pi-homelab/scripts/update.sh

# Restart all services
~/.pi-homelab/scripts/restart.sh

# Stop all services
~/.pi-homelab/scripts/stop.sh

# View MCP logs
sudo journalctl -u mcp-server -f

# View Telegram bot logs
sudo journalctl -u telegram-bot -f
```

## MCP Tools Available

- `shell_exec` - Run bash commands
- `file_read`, `file_write`, `file_list`, `file_search` - File operations
- `system_stats` - CPU, memory, disk, temperature
- `gpio_read`, `gpio_write`, `gpio_list` - GPIO control
- `memory_store`, `memory_search`, `memory_list` - Long-term memory
- `docker_ps`, `docker_logs`, `docker_stats` - Docker management
- `systemd_service` - Manage systemd services
- `backup_list`, `backup_complete`, `backup_delete` - Backup management
- `network_status`, `ping`, `tailscale_status` - Network tools
- `system_reboot`, `system_shutdown` - System control
- `homelab_update` - Update to latest version
- And more...

## Telegram Bot Commands

- `/start` - Start the bot
- `/update` - Update Pi Homelab to latest version
- `/stats` - System statistics
- `/ps` - Running processes
- `/network` - Network status
- `/backup` - List backups
- `/docker` - Docker containers
- `/help` - Show all commands
- Or just chat with AI!

## Configuration

Edit `~/.pi-homelab/.env` to change settings:

```bash
MCP_API_KEY=your_key_here
OPENROUTER_API_KEY=your_key_here
TELEGRAM_BOT_TOKEN=your_token_here
MCP_PORT=3333
DASHBOARD_PORT=8080
```

After editing, restart services:
```bash
~/.pi-homelab/scripts/restart.sh
```

## Upgrading

To update to the latest version:

```bash
cd ~/.pi-homelab
git pull
~/.pi-homelab/scripts/restart.sh
```

## License

MIT

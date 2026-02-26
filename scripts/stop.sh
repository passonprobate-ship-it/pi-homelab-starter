#!/bin/bash
# Stop all Pi Homelab services

echo "🛑 Stopping services..."

sudo systemctl stop mcp-server
sudo systemctl stop telegram-bot
sudo systemctl stop dashboard
sudo systemctl stop backup-web

echo "✅ All services stopped"

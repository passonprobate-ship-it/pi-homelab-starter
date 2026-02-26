#!/bin/bash
# Status script for Pi Homelab services

INSTALL_DIR="$HOME/.pi-homelab"

echo "📊 Pi Homelab Status"
echo "===================="
echo ""

for svc in mcp-server telegram-bot dashboard backup-web; do
    if systemctl is-active --quiet "$svc" 2>/dev/null; then
        echo "✅ $svc - running"
    else
        echo "❌ $svc - stopped"
    fi
done

echo ""
echo "🌐 Network"
hostname -I | awk '{print "   IP: " $1}'
echo -n "   Temp: "
vcgencmd measure_temp 2>/dev/null | cut -d= -f2 || echo "N/A"

echo ""
echo "📁 Directories"
echo "   Backups: ~/backups ($(ls -1 ~/backups/completed 2>/dev/null | wc -l) files)"
echo "   Memory: ~/memory/memories.db $([ -f ~/memory/memories.db ] && echo "(exists)" || echo "(not created)")"

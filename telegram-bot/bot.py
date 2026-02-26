#!/usr/bin/env python3
"""
Pi Telegram Bot - AI-powered bot with MCP tool access
"""

import os
import json
import re
import subprocess
import requests
from telegram import Update
from telegram.ext import Application, MessageHandler, filters, ContextTypes, CommandHandler, ConversationHandler

TOKEN = os.environ.get("TELEGRAM_BOT_TOKEN", "")
OPENROUTER_KEY = os.environ.get("OPENROUTER_API_KEY", "")
MCP_KEY = os.environ.get("MCP_API_KEY", "")
MCP_URL = os.environ.get("MCP_URL", "http://localhost:3333")
AGENTMAIL_API_KEY = os.environ.get("AGENTMAIL_API_KEY", "")

MAX_OUTPUT_LENGTH = 1500

ALLOWED_TOOLS = [
    "file_read", "file_list", "file_search", "shell_exec",
    "system_stats", "process_list", "docker_ps", "docker_stats",
    "network_status", "service_logs", "memory_search", "memory_store",
    "git_exec", "backup_list", "ping", "tailscale_status",
    "disk_usage", "network_connections"
]

DANGEROUS_PATTERNS = [
    r"rm\s+-?[rf]", r"dd\s+", r">\s*/dev/", r"mkfs",
    r"shutdown", r"reboot", r"init\s+0", r"init\s+6",
    r"curl.*\|\s*sh", r"wget.*\|\s*sh"
]

CONFIRM_ACTION = 1

print(f"Bot starting...")

def truncate_output(text: str, max_len: int = MAX_OUTPUT_LENGTH) -> str:
    if not text: return "No output"
    if len(text) <= max_len: return text
    return text[:max_len] + f"\n\n... ({len(text) - max_len} more chars)"

def is_dangerous(command: str) -> bool:
    cmd_lower = command.lower()
    return any(re.search(pattern, cmd_lower) for pattern in DANGEROUS_PATTERNS)

def format_error(error: str) -> str:
    error_lower = error.lower()
    if "connection" in error_lower or "timeout" in error_lower:
        return f"Connection issue: {error[:100]}"
    elif "unauthorized" in error_lower or "401" in error_lower:
        return "Authentication failed"
    elif "not found" in error_lower or "404" in error_lower:
        return "Not found"
    elif "permission" in error_lower or "denied" in error_lower:
        return "Permission denied"
    else:
        return f"Error: {error[:150]}"

def call_mcp_tool(tool_name: str, arguments: dict) -> str:
    try:
        resp = requests.post(
            f"{MCP_URL}/mcp",
            headers={"Authorization": f"Bearer {MCP_KEY}", "Content-Type": "application/json", "Accept": "application/json, text/event-stream"},
            json={"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": tool_name, "arguments": arguments}},
            timeout=60
        )
        
        text = resp.text
        if "data:" in text:
            for line in text.split("\n"):
                if line.startswith("data:"):
                    data = json.loads(line[5:])
                    if "result" in data:
                        content = data["result"].get("content", [])
                        if content and isinstance(content, list):
                            return content[0].get("text", "No output")
        return text if text else "No response"
    except Exception as e:
        return format_error(str(e))

async def start_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        "🍓 Pi Bot Ready!\n\n"
        "Commands:\n"
        "/stats - System stats\n"
        "/ps - Running processes\n"
        "/network - Network status\n"
        "/backup - List backups\n"
        "/docker - Docker containers\n"
        "/help - Show all commands\n\n"
        "Or just ask me anything!"
    )

async def help_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text(
        "📖 Available Commands:\n\n"
        "/stats - System statistics\n"
        "/ps [filter] - Process list\n"
        "/network - Network status\n"
        "/backup - List backups\n"
        "/docker [ps] - Docker containers\n"
        "/logs <service> - Service logs\n"
        "/update - Update Pi Homelab to latest version\n"
        "/reboot - Reboot Pi (confirms first)\n"
        "/shutdown - Shutdown Pi (confirms first)\n\n"
        "💬 Chat with AI: Just send a message!"
    )

async def update_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    """Update Pi Homelab Starter to latest version."""
    await update.message.reply_text("🔄 Updating Pi Homelab Starter...\n\nThis may take a minute.")
    
    try:
        result = subprocess.run(
            ["bash", "-c", "$HOME/.pi-homelab/scripts/update.sh"],
            capture_output=True,
            text=True,
            timeout=300
        )
        output = result.stdout + result.stderr
        await update.message.reply_text(f"✅ Update complete!\n\n{output[:4000]}")
    except subprocess.TimeoutExpired:
        await update.message.reply_text("❌ Update timed out")
    except Exception as e:
        await update.message.reply_text(f"❌ Update failed: {str(e)}")

async def stats_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    result = call_mcp_tool("system_stats", {})
    await update.message.reply_text(truncate_output(result), parse_mode="Markdown")

async def ps_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    args = context.args
    filter_val = args[0] if args else None
    result = call_mcp_tool("process_list", {"limit": 10, "filter": filter_val})
    await update.message.reply_text(truncate_output(result), parse_mode="Markdown")

async def network_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    result = call_mcp_tool("network_status", {})
    await update.message.reply_text(truncate_output(result), parse_mode="Markdown")

async def backup_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    result = call_mcp_tool("backup_list", {"limit": 10})
    await update.message.reply_text(truncate_output(result), parse_mode="Markdown")

async def docker_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    result = call_mcp_tool("docker_ps", {"all": False})
    await update.message.reply_text(truncate_output(result), parse_mode="Markdown")

async def logs_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not context.args:
        await update.message.reply_text("Usage: /logs <service>")
        return
    service = context.args[0]
    result = call_mcp_tool("service_logs", {"service": service, "lines": 30})
    await update.message.reply_text(truncate_output(result), parse_mode="Markdown")

async def reboot_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("⚠️ Confirm reboot? Reply 'yes' to confirm.")
    return CONFIRM_ACTION

async def shutdown_command(update: Update, context: ContextTypes.DEFAULT_TYPE):
    await update.message.reply_text("⚠️ Confirm shutdown? Reply 'yes' to confirm.")
    return CONFIRM_ACTION

async def confirm_action(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if update.message.text.lower() == "yes":
        if "reboot" in update.message.text:
            call_mcp_tool("system_reboot", {"confirm": True})
            await update.message.reply_text("Rebooting...")
        else:
            call_mcp_tool("system_shutdown", {"confirm": True})
            await update.message.reply_text("Shutting down...")
    else:
        await update.message.reply_text("Cancelled.")
    return ConversationHandler.END

async def handle_message(update: Update, context: ContextTypes.DEFAULT_TYPE):
    if not OPENROUTER_KEY:
        await update.message.reply_text("AI not configured (missing OPENROUTER_API_KEY)")
        return
    
    user_msg = update.message.text
    
    try:
        response = requests.post(
            "https://openrouter.ai/api/v1/chat/completions",
            headers={"Authorization": f"Bearer {OPENROUTER_KEY}", "Content-Type": "application/json"},
            json={
                "model": "anthropic/claude-3-haiku",
                "messages": [{"role": "user", "content": user_msg}],
                "max_tokens": 500
            },
            timeout=30
        )
        
        if response.status_code == 200:
            result = response.json()
            reply = result["choices"][0]["message"]["content"]
            await update.message.reply_text(truncate_output(reply))
        else:
            await update.message.reply_text(f"AI error: {response.status_code}")
    except Exception as e:
        await update.message.reply_text(f"Error: {str(e)}")

def main():
    if not TOKEN:
        print("ERROR: TELEGRAM_BOT_TOKEN not set")
        return
    
    app = Application.builder().token(TOKEN).build()
    
    app.add_handler(CommandHandler("start", start_command))
    app.add_handler(CommandHandler("help", help_command))
    app.add_handler(CommandHandler("stats", stats_command))
    app.add_handler(CommandHandler("ps", ps_command))
    app.add_handler(CommandHandler("network", network_command))
    app.add_handler(CommandHandler("backup", backup_command))
    app.add_handler(CommandHandler("docker", docker_command))
    app.add_handler(CommandHandler("logs", logs_command))
    app.add_handler(CommandHandler("update", update_command))
    
    conv_handler = ConversationHandler(
        entry_points=[CommandHandler("reboot", reboot_command), CommandHandler("shutdown", shutdown_command)],
        states={CONFIRM_ACTION: [MessageHandler(filters.TEXT & ~filters.COMMAND, confirm_action)]},
        fallbacks=[]
    )
    app.add_handler(conv_handler)
    
    app.add_handler(MessageHandler(filters.TEXT & ~filters.COMMAND, handle_message))
    
    print("Bot running...")
    app.run_polling()

if __name__ == "__main__":
    main()

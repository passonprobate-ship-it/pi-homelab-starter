#!/usr/bin/env python3
"""
Pi Dashboard - Web interface with system stats, file manager, terminal, and more.
"""

import os
import json
import subprocess
import sqlite3
from pathlib import Path
from datetime import datetime
from flask import Flask, render_template, request, jsonify, send_file
import urllib.request
import urllib.error

app = Flask(__name__, template_folder='templates', static_folder='static')

ROOT_DIR = Path.home() / "backups"
MCP_PORT = int(os.environ.get("MCP_PORT", "3333"))
MCP_HOST = "127.0.0.1"
MCP_API_KEY = os.environ.get('MCP_API_KEY', '')
AGENTMAIL_API_KEY = os.environ.get('AGENTMAIL_API_KEY', '')
TELEGRAM_BOT_TOKEN = os.environ.get('TELEGRAM_BOT_TOKEN', '')
MAX_FILE_SIZE = 1024 * 1024 * 1024

ROOT_DIR.mkdir(parents=True, exist_ok=True)

_crypto_cache = {'data': None, 'timestamp': 0}
CACHE_TTL = 60
REMINDER_DB = Path.home() / ".reminders.db"

def init_reminders():
    conn = sqlite3.connect(str(REMINDER_DB))
    conn.execute('''
        CREATE TABLE IF NOT EXISTS reminders (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            message TEXT NOT NULL,
            remind_at INTEGER NOT NULL,
            repeat TEXT DEFAULT NULL,
            shell_command TEXT DEFAULT NULL,
            telegram_chat_id TEXT DEFAULT NULL,
            created_at INTEGER DEFAULT (strftime('%s', 'now')),
            completed INTEGER DEFAULT 0
        )
    ''')
    conn.commit()
    conn.close()

init_reminders()

def get_safe_path(path_str):
    if path_str:
        safe = (ROOT_DIR / path_str).resolve()
    else:
        safe = ROOT_DIR.resolve()
    try:
        safe.relative_to(ROOT_DIR)
        return safe
    except ValueError:
        return ROOT_DIR

def format_size(size):
    for unit in ['B', 'KB', 'MB', 'GB', 'TB']:
        if size < 1024:
            return f"{size:.1f} {unit}"
        size /= 1024
    return f"{size:.1f} PB"

def mcp_request(method, params=None):
    try:
        req = urllib.request.Request(
            f'http://{MCP_HOST}:{MCP_PORT}/mcp',
            data=json.dumps({'jsonrpc': '2.0', 'id': 1, 'method': method, 'params': params or {}}).encode(),
            headers={'Content-Type': 'application/json', 'Authorization': f'Bearer {MCP_API_KEY}'}
        )
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read().decode())
    except Exception as e:
        return {'error': str(e)}

@app.route('/')
def index():
    stats = mcp_request('tools/call', {'name': 'system_stats', 'arguments': {}})
    network = mcp_request('tools/call', {'name': 'network_status', 'arguments': {}})
    disk = mcp_request('tools/call', {'name': 'disk_usage', 'arguments': {'path': str(ROOT_DIR), 'depth': 1}})
    return render_template('index.html', stats=stats, network=network, disk=disk)

@app.route('/api/files')
def list_files():
    path = request.args.get('path', '')
    safe = get_safe_path(path)
    items = []
    for entry in safe.iterdir():
        try:
            stat = entry.stat()
            items.append({
                'name': entry.name,
                'is_dir': entry.is_dir(),
                'size': format_size(stat.st_size) if entry.is_file() else '',
                'modified': datetime.fromtimestamp(stat.st_mtime).strftime('%Y-%m-%d %H:%M')
            })
        except:
            pass
    items.sort(key=lambda x: (not x['is_dir'], x['name'].lower()))
    return jsonify(items)

@app.route('/api/upload', methods=['POST'])
def upload_file():
    if 'file' not in request.files:
        return jsonify({'error': 'No file'}), 400
    file = request.files['file']
    path = request.form.get('path', '')
    safe = get_safe_path(path) / file.filename
    try:
        file.save(safe)
        return jsonify({'success': True})
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/terminal', methods=['POST'])
def terminal():
    cmd = request.json.get('cmd', '')
    try:
        result = mcp_request('tools/call', {'name': 'shell_exec', 'arguments': {'command': cmd, 'timeout_ms': 30000}})
        return jsonify(result)
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/quick-action', methods=['POST'])
def quick_action():
    action = request.json.get('action', '')
    try:
        if action == 'reboot':
            result = mcp_request('tools/call', {'name': 'system_reboot', 'arguments': {'confirm': True}})
        elif action == 'shutdown':
            result = mcp_request('tools/call', {'name': 'system_shutdown', 'arguments': {'confirm': True}})
        elif action == 'restart-mcp':
            result = {'content': [{'text': 'Service restart triggered'}]}
            subprocess.run(['sudo', 'systemctl', 'restart', 'mcp-server'], check=False)
        elif action == 'backup':
            result = {'content': [{'text': 'Backup triggered'}]}
            subprocess.Popen(['bash', '-c', f'cd ~ && zip -r backups/completed/backup-$(date +%Y%m%d-%H%M%S).zip backups/incoming/* 2>/dev/null'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        else:
            result = {'error': 'Unknown action'}
        return jsonify(result)
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/stats')
def api_stats():
    stats = mcp_request('tools/call', {'name': 'system_stats', 'arguments': {}})
    return jsonify(stats)

@app.route('/api/backups')
def list_backups():
    completed = ROOT_DIR / 'completed'
    backups = []
    if completed.exists():
        for d in sorted(completed.iterdir(), key=lambda x: x.stat().st_mtime, reverse=True)[:20]:
            if d.is_dir():
                size = sum(f.stat().st_size for f in d.rglob('*') if f.is_file())
                backups.append({'name': d.name, 'size': format_size(size), 'date': datetime.fromtimestamp(d.stat().st_mtime).isoformat()})
    return jsonify(backups)

@app.route('/api/crypto')
def crypto_prices():
    global _crypto_cache
    now = datetime.now().timestamp()
    if _crypto_cache['data'] and (now - _crypto_cache['timestamp']) < CACHE_TTL:
        return jsonify(_crypto_cache['data'])
    try:
        req = urllib.request.Request('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,solana,ethereum&vs_currencies=usd')
        with urllib.request.urlopen(req, timeout=10) as r:
            data = json.loads(r.read().decode())
            _crypto_cache = {'data': data, 'timestamp': now}
            return jsonify(data)
    except:
        return jsonify({'bitcoin': {'usd': 0}, 'solana': {'usd': 0}, 'ethereum': {'usd': 0}})

@app.route('/api/telegram/send', methods=['POST'])
def telegram_send():
    if not TELEGRAM_BOT_TOKEN:
        return jsonify({'error': 'Telegram not configured'}), 500
    data = request.json
    chat_id = data.get('chat_id')
    text = data.get('text', '')
    try:
        r = requests.post(f'https://api.telegram.org/bot{TELEGRAM_BOT_TOKEN}/sendMessage', json={'chat_id': chat_id, 'text': text}, timeout=10)
        return jsonify(r.json())
    except Exception as e:
        return jsonify({'error': str(e)}), 500

@app.route('/api/reminders', methods=['GET', 'POST'])
def reminders():
    conn = sqlite3.connect(str(REMINDER_DB))
    if request.method == 'POST':
        data = request.json
        message = data.get('message', '')
        remind_at = data.get('remind_at')
        repeat = data.get('repeat')
        shell_command = data.get('shell_command')
        telegram_chat_id = data.get('telegram_chat_id')
        timestamp = int(datetime.fromisoformat(remind_at).timestamp())
        conn.execute('INSERT INTO reminders (message, remind_at, repeat, shell_command, telegram_chat_id) VALUES (?, ?, ?, ?, ?)', (message, timestamp, repeat, shell_command, telegram_chat_id))
        conn.commit()
        conn.close()
        return jsonify({'success': True})
    else:
        cursor = conn.execute('SELECT * FROM reminders WHERE completed = 0 ORDER BY remind_at')
        rows = [{'id': r[0], 'message': r[1], 'remind_at': r[2], 'repeat': r[3], 'shell_command': r[4], 'telegram_chat_id': r[5]} for r in cursor.fetchall()]
        conn.close()
        return jsonify(rows)

@app.route('/api/reminders/<int:id>', methods=['DELETE'])
def delete_reminder(id):
    conn = sqlite3.connect(str(REMINDER_DB))
    conn.execute('DELETE FROM reminders WHERE id = ?', (id,))
    conn.commit()
    conn.close()
    return jsonify({'success': True})

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=8080, debug=False)

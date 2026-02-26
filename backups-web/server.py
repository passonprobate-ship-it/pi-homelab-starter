#!/usr/bin/env python3
"""Backup Web Interface for Raspberry Pi."""

import http.server
import json
import os
import socketserver
from pathlib import Path
from datetime import datetime

PORT = 8090
BACKUPS_DIR = Path.home() / "backups"

class BackupHandler(http.server.SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.path == "/api/backups":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            backups = self.list_backups("completed")
            self.wfile.write(json.dumps(backups).encode())
        elif self.path == "/api/incoming":
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.end_headers()
            backups = self.list_backups("incoming")
            self.wfile.write(json.dumps(backups).encode())
        else:
            super().do_GET()

    def list_backups(self, folder):
        path = BACKUPS_DIR / folder
        if not path.exists():
            return []
        
        results = []
        for item in path.iterdir():
            if item.is_dir():
                size = self.get_dir_size(item)
                results.append({
                    "name": item.name,
                    "date": datetime.fromtimestamp(item.stat().st_mtime).isoformat(),
                    "size": size
                })
        
        results.sort(key=lambda x: x["date"], reverse=True)
        return results

    def get_dir_size(self, path):
        total = 0
        for entry in path.rglob("*"):
            if entry.is_file():
                total += entry.stat().st_size
        return total

    def log_message(self, format, *args):
        print(f"[{self.log_date_time_string()}] {format % args}")

if __name__ == "__main__":
    os.chdir(str(Path(__file__).parent))
    with socketserver.TCPServer(("", PORT), BackupHandler) as httpd:
        print(f"Backup server running on port {PORT}")
        httpd.serve_forever()

#!/usr/bin/env python3
"""
Raspberry Pi Memory Service
Semantic memory storage with OpenRouter embeddings and SQLite.
"""

import sqlite3
import json
import sys
import os
import argparse
import urllib.request
import urllib.error
import math
import uuid
from datetime import datetime
from pathlib import Path

DB_PATH = Path.home() / "memory" / "memories.db"
OPENROUTER_API_KEY = os.environ.get("OPENROUTER_API_KEY", "")
EMBEDDING_MODEL = "text-embedding-3-small"
EMBEDDING_DIM = 1536

def init_db():
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    cursor.execute("""
        CREATE TABLE IF NOT EXISTS memories (
            id          TEXT PRIMARY KEY,
            content     TEXT NOT NULL,
            category    TEXT NOT NULL,
            tags        TEXT,
            project     TEXT,
            embedding   TEXT NOT NULL,
            created_at  TEXT NOT NULL,
            updated_at  TEXT NOT NULL
        )
    """)
    
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_category ON memories(category)")
    cursor.execute("CREATE INDEX IF NOT EXISTS idx_project ON memories(project)")
    
    conn.commit()
    conn.close()

def get_embedding(text: str) -> list[float]:
    if not OPENROUTER_API_KEY:
        raise RuntimeError("OPENROUTER_API_KEY environment variable not set")
    
    url = "https://openrouter.ai/api/v1/embeddings"
    headers = {
        "Authorization": f"Bearer {OPENROUTER_API_KEY}",
        "Content-Type": "application/json"
    }
    data = {"model": EMBEDDING_MODEL, "input": text}
    
    req = urllib.request.Request(url, data=json.dumps(data).encode("utf-8"), headers=headers, method="POST")
    
    try:
        with urllib.request.urlopen(req, timeout=30) as response:
            result = json.loads(response.read().decode("utf-8"))
            return result["data"][0]["embedding"]
    except urllib.error.HTTPError as e:
        error_body = e.read().decode("utf-8") if e.fp else ""
        raise RuntimeError(f"OpenRouter API error {e.code}: {error_body}")
    except Exception as e:
        raise RuntimeError(f"Failed to get embedding: {e}")

def cosine_similarity(a: list[float], b: list[float]) -> float:
    if len(a) != len(b):
        raise ValueError(f"Vector dimension mismatch")
    
    dot_product = sum(x * y for x, y in zip(a, b))
    magnitude_a = math.sqrt(sum(x * x for x in a))
    magnitude_b = math.sqrt(sum(x * x for x in b))
    
    if magnitude_a == 0 or magnitude_b == 0:
        return 0.0
    
    return dot_product / (magnitude_a * magnitude_b)

def store_memory(content: str, category: str, tags: list[str] | None = None, project: str | None = None) -> dict:
    init_db()
    
    embedding = get_embedding(content)
    memory_id = str(uuid.uuid4())
    now = datetime.utcnow().isoformat() + "Z"
    
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    cursor.execute("""
        INSERT INTO memories (id, content, category, tags, project, embedding, created_at, updated_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    """, (memory_id, content, category, json.dumps(tags or []), project, json.dumps(embedding), now, now))
    
    conn.commit()
    conn.close()
    
    return {"id": memory_id, "category": category, "tags": tags or [], "project": project, "created_at": now}

def search_memories(query: str, limit: int = 5, category: str | None = None) -> list[dict]:
    init_db()
    
    query_embedding = get_embedding(query)
    
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    if category:
        cursor.execute("SELECT id, content, category, tags, project, embedding FROM memories WHERE category = ?")
        rows = cursor.fetchall()
    else:
        cursor.execute("SELECT id, content, category, tags, project, embedding FROM memories")
        rows = cursor.fetchall()
    
    conn.close()
    
    results = []
    for row in rows:
        memory_id, content, cat, tags_json, project, embedding_json = row
        embedding = json.loads(embedding_json)
        similarity = cosine_similarity(query_embedding, embedding)
        results.append({
            "id": memory_id, "content": content, "category": cat,
            "tags": json.loads(tags_json), "project": project, "similarity": round(similarity, 4)
        })
    
    results.sort(key=lambda x: x["similarity"], reverse=True)
    return results[:limit]

def list_memories(category: str | None = None, project: str | None = None, limit: int = 20) -> list[dict]:
    init_db()
    
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    if category and project:
        cursor.execute("SELECT id, content, category, tags, project, created_at FROM memories WHERE category = ? AND project = ? ORDER BY created_at DESC LIMIT ?", (category, project, limit))
    elif category:
        cursor.execute("SELECT id, content, category, tags, project, created_at FROM memories WHERE category = ? ORDER BY created_at DESC LIMIT ?", (category, limit))
    elif project:
        cursor.execute("SELECT id, content, category, tags, project, created_at FROM memories WHERE project = ? ORDER BY created_at DESC LIMIT ?", (project, limit))
    else:
        cursor.execute("SELECT id, content, category, tags, project, created_at FROM memories ORDER BY created_at DESC LIMIT ?", (limit,))
    
    rows = cursor.fetchall()
    conn.close()
    
    return [{"id": row[0], "content": row[1], "category": row[2], "tags": json.loads(row[3]), "project": row[4], "created_at": row[5]} for row in rows]

def delete_memory(memory_id: str) -> dict:
    init_db()
    
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    cursor.execute("SELECT id, content FROM memories WHERE id = ?", (memory_id,))
    row = cursor.fetchone()
    
    if not row:
        conn.close()
        return {"deleted": False, "error": f"Memory {memory_id} not found"}
    
    cursor.execute("DELETE FROM memories WHERE id = ?", (memory_id,))
    conn.commit()
    conn.close()
    
    return {"deleted": True, "id": memory_id}

def get_stats() -> dict:
    init_db()
    
    conn = sqlite3.connect(str(DB_PATH))
    cursor = conn.cursor()
    
    cursor.execute("SELECT COUNT(*) FROM memories")
    total = cursor.fetchone()[0]
    
    cursor.execute("SELECT category, COUNT(*) FROM memories GROUP BY category")
    by_category = {row[0]: row[1] for row in cursor.fetchall()}
    
    cursor.execute("SELECT MIN(created_at), MAX(created_at) FROM memories")
    row = cursor.fetchone()
    
    conn.close()
    
    return {"total": total, "by_category": by_category, "oldest": row[0], "newest": row[1]}

def main():
    parser = argparse.ArgumentParser(description="Pi Memory Service")
    subparsers = parser.add_subparsers(dest="command", help="Commands")
    
    store_parser = subparsers.add_parser("store", help="Store a memory")
    store_parser.add_argument("--content", required=True, help="Memory content")
    store_parser.add_argument("--category", required=True, choices=["preference", "project", "lesson", "snippet", "person", "task"])
    store_parser.add_argument("--tags", help="Comma-separated tags")
    store_parser.add_argument("--project", help="Project name")
    
    search_parser = subparsers.add_parser("search", help="Search memories")
    search_parser.add_argument("--query", required=True)
    search_parser.add_argument("--limit", type=int, default=5)
    search_parser.add_argument("--category")
    
    list_parser = subparsers.add_parser("list", help="List memories")
    list_parser.add_argument("--category")
    list_parser.add_argument("--project")
    list_parser.add_argument("--limit", type=int, default=20)
    
    delete_parser = subparsers.add_parser("delete", help="Delete a memory")
    delete_parser.add_argument("--id", required=True)
    
    subparsers.add_parser("stats", help="Get statistics")
    
    args = parser.parse_args()
    
    try:
        if args.command == "store":
            tags = [t.strip() for t in args.tags.split(",")] if args.tags else []
            result = store_memory(args.content, args.category, tags, args.project)
            print(json.dumps({"success": True, "data": result}))
        
        elif args.command == "search":
            results = search_memories(args.query, args.limit, args.category)
            print(json.dumps({"success": True, "data": results, "count": len(results)}))
        
        elif args.command == "list":
            results = list_memories(args.category, args.project, args.limit)
            print(json.dumps({"success": True, "data": results, "count": len(results)}))
        
        elif args.command == "delete":
            result = delete_memory(args.id)
            if result.get("deleted"):
                print(json.dumps({"success": True, "data": result}))
            else:
                print(json.dumps({"success": False, "error": result.get("error")}))
                sys.exit(1)
        
        elif args.command == "stats":
            result = get_stats()
            print(json.dumps({"success": True, "data": result}))
        
        else:
            parser.print_help()
            sys.exit(1)
    
    except Exception as e:
        print(json.dumps({"success": False, "error": str(e)}))
        sys.exit(1)

if __name__ == "__main__":
    main()

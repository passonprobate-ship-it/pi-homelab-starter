import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { exec } from "child_process";
import { promisify } from "util";
import * as fs from "fs/promises";
import * as path from "path";
import * as http from "http";
import * as https from "https";
import * as os from "os";

const execAsync = promisify(exec);

const PORT = parseInt(process.env.MCP_PORT ?? "3333");

const server = new McpServer({
  name: "raspberry-pi",
  version: "1.0.0",
});

server.registerTool(
  "shell_exec",
  {
    description: "Run a bash command on the Raspberry Pi and return stdout/stderr.",
    inputSchema: {
      command: z.string().describe("The bash command to execute"),
      timeout_ms: z.number().optional().default(30000).describe("Timeout in milliseconds"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ command, timeout_ms }) => {
    try {
      const { stdout, stderr } = await execAsync(command, {
        timeout: timeout_ms,
        shell: "/bin/bash",
      });
      return {
        content: [{ type: "text", text: [stdout ? `stdout:\n${stdout.trim()}` : "stdout: (empty)", stderr ? `stderr:\n${stderr.trim()}` : ""].filter(Boolean).join("\n") }],
      };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "file_read",
  {
    description: "Read the contents of a file on the Raspberry Pi filesystem.",
    inputSchema: {
      path: z.string().describe("Absolute or home-relative (~) path to the file"),
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ path: filePath }) => {
    try {
      const resolved = filePath.startsWith("~") ? filePath.replace("~", process.env.HOME ?? "/home/codeman") : filePath;
      const content = await fs.readFile(resolved, "utf-8");
      return { content: [{ type: "text", text: content }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error reading file: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "file_write",
  {
    description: "Write content to a file on the Raspberry Pi.",
    inputSchema: {
      path: z.string().describe("Absolute or home-relative path"),
      content: z.string().describe("Content to write"),
      append: z.boolean().optional().default(false).describe("Append instead of overwrite"),
    },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ path: filePath, content, append }) => {
    try {
      const resolved = filePath.startsWith("~") ? filePath.replace("~", process.env.HOME ?? "/home/codeman") : filePath;
      await fs.mkdir(path.dirname(resolved), { recursive: true });
      if (append) await fs.appendFile(resolved, content, "utf-8");
      else await fs.writeFile(resolved, content, "utf-8");
      return { content: [{ type: "text", text: `File written: ${resolved}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "file_list",
  {
    description: "List files and directories at a given path.",
    inputSchema: {
      path: z.string().optional().default("~").describe("Directory path"),
    },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ path: dirPath }) => {
    try {
      const resolved = (dirPath ?? "~").startsWith("~") ? (dirPath ?? "~").replace("~", process.env.HOME ?? "/home/codeman") : dirPath ?? "~";
      const entries = await fs.readdir(resolved, { withFileTypes: true });
      const lines = entries.map(e => `[${e.isDirectory() ? "DIR" : e.isSymbolicLink() ? "LINK" : "FILE"}] ${e.name}`);
      return { content: [{ type: "text", text: `Contents of ${resolved}:\n${lines.join("\n")}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "system_stats",
  {
    description: "Get Raspberry Pi system statistics: CPU, memory, disk, temperature, uptime.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async () => {
    try {
      const [cpuTemp, memInfo, diskInfo, uptime, cpuUsage] = await Promise.all([
        execAsync("vcgencmd measure_temp 2>/dev/null || cat /sys/class/thermal/thermal_zone0/temp 2>/dev/null || echo 'N/A'"),
        execAsync("free -h"),
        execAsync("df -h /"),
        execAsync("uptime -p"),
        execAsync("top -bn1 | grep 'Cpu(s)' | awk '{print $2}'"),
      ]);
      let tempStr = cpuTemp.stdout.trim();
      if (/^\d{5,}$/.test(tempStr)) tempStr = (parseInt(tempStr) / 1000).toFixed(1) + "°C";
      const stats = [`=== System Stats ===`, `Temperature: ${tempStr}`, `Uptime: ${uptime.stdout.trim()}`, `CPU: ${cpuUsage.stdout.trim()}%`, "", "--- Memory ---", memInfo.stdout.trim(), "", "--- Disk ---", diskInfo.stdout.trim()].join("\n");
      return { content: [{ type: "text", text: stats }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "gpio_read",
  {
    description: "Read the state of a GPIO pin.",
    inputSchema: { pin: z.number().int().min(1).max(40).describe("BCM GPIO pin number") },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ pin }) => {
    try {
      const { stdout } = await execAsync(`raspi-gpio get ${pin} 2>/dev/null || gpio -g read ${pin} 2>/dev/null || echo 'not available'`);
      return { content: [{ type: "text", text: `GPIO ${pin}: ${stdout.trim()}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "gpio_write",
  {
    description: "Set a GPIO pin to HIGH (1) or LOW (0).",
    inputSchema: { pin: z.number().int().min(1).max(40).describe("BCM GPIO pin"), value: z.enum(["0", "1"]).describe("0 for LOW, 1 for HIGH") },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ pin, value }) => {
    try {
      await execAsync(`gpio -g mode ${pin} out && gpio -g write ${pin} ${value}`);
      return { content: [{ type: "text", text: `GPIO ${pin} set to ${value === "1" ? "HIGH" : "LOW"}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "gpio_list",
  {
    description: "List all GPIO pins and their current state.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout } = await execAsync("raspi-gpio get 2>/dev/null || gpio readall 2>/dev/null || echo 'not available'");
      return { content: [{ type: "text", text: stdout.trim() }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "memory_store",
  {
    description: "Store a memory in the long-term memory system.",
    inputSchema: {
      content: z.string().describe("Memory content"),
      category: z.enum(["preference", "project", "lesson", "snippet", "person", "task"]).describe("Category"),
      tags: z.array(z.string()).optional(),
      project: z.string().optional(),
    },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ content, category, tags, project }) => {
    try {
      const cmd = `OPENROUTER_API_KEY=${process.env.OPENROUTER_API_KEY} python3 $HOME/memory/memory.py store --content "${content.replace(/"/g, '\\"')}" --category "${category}"${tags?.length ? ` --tags "${tags.join(",")}"` : ""}${project ? ` --project "${project}"` : ""}`;
      const { stdout } = await execAsync(cmd, { timeout: 60000, shell: "/bin/bash" });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "memory_search",
  {
    description: "Search long-term memory by semantic similarity.",
    inputSchema: { query: z.string().describe("Search query"), limit: z.number().int().optional().default(5), category: z.enum(["preference", "project", "lesson", "snippet", "person", "task"]).optional() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ query, limit, category }) => {
    try {
      const cmd = `OPENROUTER_API_KEY=${process.env.OPENROUTER_API_KEY} python3 $HOME/memory/memory.py search --query "${query.replace(/"/g, '\\"')}" --limit ${limit}${category ? ` --category "${category}"` : ""}`;
      const { stdout } = await execAsync(cmd, { timeout: 60000, shell: "/bin/bash" });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "memory_list",
  {
    description: "List stored memories.",
    inputSchema: { category: z.enum(["preference", "project", "lesson", "snippet", "person", "task"]).optional(), project: z.string().optional(), limit: z.number().int().optional().default(20) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ category, project, limit }) => {
    try {
      const cmd = `OPENROUTER_API_KEY=${process.env.OPENROUTER_API_KEY} python3 $HOME/memory/memory.py list --limit ${limit}${category ? ` --category "${category}"` : ""}${project ? ` --project "${project}"` : ""}`;
      const { stdout } = await execAsync(cmd, { timeout: 30000, shell: "/bin/bash" });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "memory_delete",
  {
    description: "Delete a memory by ID.",
    inputSchema: { id: z.string().describe("Memory ID") },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ id }) => {
    try {
      const { stdout } = await execAsync(`OPENROUTER_API_KEY=${process.env.OPENROUTER_API_KEY} python3 $HOME/memory/memory.py delete --id ${id}`, { timeout: 10000 });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "memory_stats",
  {
    description: "Get memory system statistics.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout } = await execAsync(`OPENROUTER_API_KEY=${process.env.OPENROUTER_API_KEY} python3 $HOME/memory/memory.py stats`, { timeout: 10000 });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "proxy_request",
  {
    description: "Make an HTTP/HTTPS request to a local service.",
    inputSchema: {
      url: z.string().url().describe("Full URL to request"),
      method: z.enum(["GET", "POST", "PUT", "DELETE", "PATCH"]).optional().default("GET"),
      body: z.string().optional(),
      headers: z.record(z.string(), z.string()).optional(),
    },
    annotations: { readOnlyHint: false, openWorldHint: true },
  },
  async ({ url, method, body, headers }) => {
    return new Promise((resolve) => {
      const parsed = new URL(url);
      const lib = parsed.protocol === "https:" ? https : http;
      const options = { hostname: parsed.hostname, port: parsed.port || (parsed.protocol === "https:" ? 443 : 80), path: parsed.pathname + parsed.search, method: method ?? "GET", headers: { "Content-Type": "application/json", ...headers, ...(body ? { "Content-Length": Buffer.byteLength(body) } : {}) } };
      const req = lib.request(options, (res) => {
        let data = "";
        res.on("data", chunk => data += chunk);
        res.on("end", () => resolve({ content: [{ type: "text", text: `Status: ${res.statusCode}\n${data}` }] }));
      });
      req.on("error", (err) => resolve({ content: [{ type: "text", text: `Error: ${err.message}` }], isError: true }));
      if (body) req.write(body);
      req.end();
    });
  }
);

server.registerTool(
  "git_exec",
  {
    description: "Run git commands on the Pi.",
    inputSchema: { command: z.string().describe("Git command"), repo_path: z.string().optional(), timeout_ms: z.number().int().optional().default(60000) },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ command, repo_path, timeout_ms }) => {
    try {
      const cwd = repo_path ? repo_path : process.env.HOME || "/home/codeman";
      const { stdout, stderr } = await execAsync(`cd "${cwd}" && ${command}`, { timeout: timeout_ms, shell: "/bin/bash" });
      return { content: [{ type: "text", text: [stdout ? `stdout:\n${stdout.trim()}` : "", stderr ? `stderr:\n${stderr.trim()}` : ""].filter(Boolean).join("\n") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "systemd_service",
  {
    description: "Manage systemd services.",
    inputSchema: { action: z.enum(["list", "status", "start", "stop", "restart", "enable", "disable"]).describe("Action"), service: z.string().optional() },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ action, service }) => {
    try {
      let cmd = "";
      if (action === "list") cmd = "systemctl list-units --type=service --all --no-pager";
      else if (action === "status" && service) cmd = `systemctl status ${service} --no-pager`;
      else if (["start", "stop", "restart", "enable", "disable"].includes(action!) && service) cmd = `sudo systemctl ${action} ${service}`;
      else return { content: [{ type: "text", text: `Error: ${action} requires a service name` }], isError: true };
      const { stdout, stderr } = await execAsync(cmd, { timeout: 30000 });
      return { content: [{ type: "text", text: stdout + (stderr ? "\nstderr: " + stderr : "") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "process_list",
  {
    description: "List running processes.",
    inputSchema: { filter: z.string().optional(), limit: z.number().int().optional().default(20), sort_by: z.enum(["cpu", "mem"]).optional().default("cpu") },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ filter, limit, sort_by }) => {
    try {
      const filterCmd = filter ? `| grep -i "${filter}"` : "";
      const { stdout } = await execAsync(`ps aux --no-headers ${filterCmd} | head -100`, { timeout: 10000 });
      if (!stdout.trim()) return { content: [{ type: "text", text: "No processes found" }] };
      let lines = stdout.trim().split("\n").map(line => { const parts = line.trim().split(/\s+/); return { user: parts[0], pid: parts[1], cpu: parseFloat(parts[2]) || 0, mem: parseFloat(parts[3]) || 0, command: parts.slice(10).join(" ") }; });
      lines.sort((a, b) => sort_by === "mem" ? b.mem - a.mem : b.cpu - a.cpu);
      lines = lines.slice(0, limit);
      const formatted = lines.map(l => `[PID ${l.pid}] CPU:${l.cpu}% MEM:${l.mem}% ${l.command}`).join("\n");
      return { content: [{ type: "text", text: `Top ${limit} processes (${sort_by}):\n${formatted}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "backup_list",
  {
    description: "List backups on the Pi.",
    inputSchema: { limit: z.number().int().optional().default(20) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ limit }) => {
    try {
      const cmd = `cd ~/backups/completed && ls -laht | head -${limit + 1}`;
      const { stdout } = await execAsync(cmd, { timeout: 10000 });
      return { content: [{ type: "text", text: `Backups:\n${stdout || "No backups found"}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "backup_info",
  {
    description: "Get rsync command to backup to Pi.",
    inputSchema: { source_path: z.string().optional(), backup_name: z.string().optional() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ source_path, backup_name }) => {
    const hostname = os.hostname();
    const date = new Date().toISOString().slice(0, 10);
    const name = backup_name || `${hostname}-${date}`;
    const path = source_path || "~/";
    const piIP = "100.90.95.29";
    const cmd = `rsync -avz --progress ${path} USER@${piIP}:~/backups/incoming/${name}/`;
    return { content: [{ type: "text", text: `=== Backup to Pi ===\n\nFrom another machine:\n${cmd}\n\nOr run directly on the Pi:\nrsync -avz --progress ${path} ~/backups/incoming/${name}/\n\nAfter running, use 'backup_complete' to finalize.` }] };
  }
);

server.registerTool(
  "backup_complete",
  {
    description: "Finalize a backup by moving from incoming to completed.",
    inputSchema: { backup_name: z.string().describe("Backup folder name") },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ backup_name }) => {
    try {
      const { stdout } = await execAsync(`mv ~/backups/incoming/${backup_name} ~/backups/completed/ && echo "Done: ${backup_name}"`, { timeout: 30000 });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "backup_delete",
  {
    description: "Delete a backup.",
    inputSchema: { backup_name: z.string(), location: z.enum(["incoming", "completed"]).optional().default("completed") },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ backup_name, location }) => {
    try {
      const { stdout } = await execAsync(`rm -rf ~/backups/${location}/${backup_name}`, { timeout: 30000 });
      return { content: [{ type: "text", text: `Deleted: ${backup_name} from ${location}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "network_status",
  {
    description: "Get network status.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async () => {
    try {
      const [ip, wifi, route, hostname] = await Promise.all([execAsync("hostname -I"), execAsync("iwconfig 2>/dev/null || echo 'N/A'"), execAsync("ip route"), execAsync("hostname")]);
      const stats = [`=== Network (${hostname.stdout.trim()}) ===`, "", "IP: " + (ip.stdout.trim() || "N/A"), "", "WiFi:", wifi.stdout.trim(), "", "Routes:", route.stdout.trim()].join("\n");
      return { content: [{ type: "text", text: stats }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "ping",
  {
    description: "Ping a host.",
    inputSchema: { host: z.string(), count: z.number().int().optional().default(4) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ host, count }) => {
    try {
      const { stdout } = await execAsync(`ping -c ${count} ${host}`, { timeout: 30000 });
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "tailscale_status",
  {
    description: "Get Tailscale status.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout } = await execAsync("tailscale status --json 2>/dev/null || tailscale status");
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "service_logs",
  {
    description: "View logs from a systemd service.",
    inputSchema: { service: z.string(), lines: z.number().int().optional().default(50), follow: z.boolean().optional().default(false) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ service, lines, follow }) => {
    try {
      const followFlag = follow ? "-f" : "";
      const { stdout } = await execAsync(`sudo journalctl -u ${service} -n ${lines} --no-pager ${followFlag}`, { timeout: follow ? 30000 : 10000 });
      return { content: [{ type: "text", text: `=== Logs: ${service} ===\n${stdout}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "docker_ps",
  {
    description: "List Docker containers. Returns error if Docker is not installed.",
    inputSchema: { all: z.boolean().optional().default(false) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ all }) => {
    try {
      const allFlag = all ? "-a" : "";
      const { stdout, stderr } = await execAsync(`docker ps ${allFlag} --format "table {{.ID}}\\t{{.Image}}\\t{{.Status}}\\t{{.Ports}}"`);
      if (stderr.includes("not found") || !stdout) {
        return { content: [{ type: "text", text: "Docker is not installed. Install with: sudo apt install docker.io" }], isError: true };
      }
      return { content: [{ type: "text", text: stdout || "No containers" }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Docker not available: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "docker_logs",
  {
    description: "View Docker container logs.",
    inputSchema: { container: z.string(), lines: z.number().int().optional().default(50), follow: z.boolean().optional().default(false) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ container, lines, follow }) => {
    try {
      const { stdout } = await execAsync(`docker logs ${follow ? "-f" : ""} --tail ${lines} ${container}`, { timeout: follow ? 30000 : 10000 });
      return { content: [{ type: "text", text: `=== Logs: ${container} ===\n${stdout}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Docker not available: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "docker_stats",
  {
    description: "Show Docker container stats.",
    inputSchema: { all: z.boolean().optional().default(true) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ all }) => {
    try {
      const { stdout } = await execAsync(`docker stats ${all ? "-a" : ""} --no-stream --format "table {{.Container}}\\t{{.CPUPerc}}\\t{{.MemUsage}}\\t{{.NetIO}}\\t{{.BlockIO}}"`);
      return { content: [{ type: "text", text: stdout || "No containers" }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Docker not available: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "apt_update",
  {
    description: "Update apt package lists.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout, stderr } = await execAsync("sudo apt update", { timeout: 120000 });
      return { content: [{ type: "text", text: stdout + (stderr ? "\n" + stderr : "") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "apt_upgrade",
  {
    description: "Upgrade apt packages.",
    inputSchema: { yes: z.boolean().optional().default(true) },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ yes }) => {
    try {
      const { stdout, stderr } = await execAsync(`sudo apt upgrade ${yes ? "-y" : ""}`, { timeout: 300000 });
      return { content: [{ type: "text", text: stdout + (stderr ? "\n" + stderr : "") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "file_search",
  {
    description: "Search for files by name.",
    inputSchema: { pattern: z.string(), path: z.string().optional(), maxdepth: z.number().int().optional() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ pattern, path: searchPath, maxdepth }) => {
    try {
      const p = searchPath || "~";
      const depth = maxdepth ? `-maxdepth ${maxdepth}` : "";
      const { stdout } = await execAsync(`find ${p} ${depth} -name "${pattern}" 2>/dev/null | head -50`);
      return { content: [{ type: "text", text: stdout || "No files found" }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "file_download",
  {
    description: "Download a file to the Pi.",
    inputSchema: { url: z.string().url(), path: z.string().optional() },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ url, path: dest }) => {
    try {
      const d = dest || ".";
      const { stdout } = await execAsync(`cd "${d}" && curl -LO "${url}"`, { timeout: 300000 });
      return { content: [{ type: "text", text: `Downloaded` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "archive_create",
  {
    description: "Create a tar.gz archive.",
    inputSchema: { source: z.string(), output: z.string() },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ source, output }) => {
    try {
      await execAsync(`tar -czf "${output}.tar.gz" "${source}"`);
      return { content: [{ type: "text", text: `Created: ${output}.tar.gz` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "archive_extract",
  {
    description: "Extract an archive.",
    inputSchema: { archive: z.string(), destination: z.string().optional() },
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async ({ archive, destination }) => {
    try {
      const dest = destination || ".";
      if (archive.endsWith(".zip")) await execAsync(`unzip "${archive}" -d "${dest}"`);
      else await execAsync(`tar -xzf "${archive}" -C "${dest}"`);
      return { content: [{ type: "text", text: `Extracted to: ${dest}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "network_connections",
  {
    description: "Show active network connections.",
    inputSchema: { proto: z.enum(["all", "tcp", "udp"]).optional().default("tcp") },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ proto }) => {
    try {
      let cmd = proto === "all" ? "ss -tun" : `ss -t${proto === "tcp" ? "": "u"}`;
      const { stdout, stderr } = await execAsync(cmd);
      if (stderr.includes("invalid option")) {
        return { content: [{ type: "text", text: "ss command not fully supported on this system. Try: netstat -tuln" }], isError: true };
      }
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "fail2ban_status",
  {
    description: "Get Fail2Ban status. Returns error if Fail2Ban is not installed.",
    inputSchema: { jail: z.string().optional() },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ jail }) => {
    try {
      const { stdout, stderr } = await execAsync(`sudo fail2ban-client status ${jail || "sshd"} 2>&1`);
      if (stderr.includes("not found") || stdout.includes("not found")) {
        return { content: [{ type: "text", text: "Fail2Ban is not installed. Install with: sudo apt install fail2ban" }], isError: true };
      }
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Fail2Ban not available: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "system_reboot",
  {
    description: "Reboot the Pi.",
    inputSchema: { confirm: z.boolean().optional().default(false) },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ confirm }) => {
    if (!confirm) return { content: [{ type: "text", text: "Add 'confirm: true' to reboot" }], isError: true };
    try {
      await execAsync("sudo reboot", { timeout: 5000 });
      return { content: [{ type: "text", text: "Rebooting..." }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "system_shutdown",
  {
    description: "Shutdown the Pi.",
    inputSchema: { confirm: z.boolean().optional().default(false) },
    annotations: { readOnlyHint: false, destructiveHint: true },
  },
  async ({ confirm }) => {
    if (!confirm) return { content: [{ type: "text", text: "Add 'confirm: true' to shutdown" }], isError: true };
    try {
      await execAsync("sudo shutdown now", { timeout: 5000 });
      return { content: [{ type: "text", text: "Shutting down..." }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "homelab_update",
  {
    description: "Update Pi Homelab Starter to latest version from GitHub and create a backup.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout, stderr } = await execAsync("bash $HOME/.pi-homelab/scripts/update.sh", { timeout: 300000 });
      return { content: [{ type: "text", text: stdout + (stderr ? "\n" + stderr : "") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "nginx_reload",
  {
    description: "Reload nginx.",
    inputSchema: {},
    annotations: { readOnlyHint: false, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout, stderr } = await execAsync("sudo nginx -t && sudo nginx -s reload");
      return { content: [{ type: "text", text: stdout + (stderr ? "\n" + stderr : "") }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "nginx_status",
  {
    description: "Get nginx status.",
    inputSchema: {},
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async () => {
    try {
      const { stdout } = await execAsync("systemctl status nginx --no-pager");
      return { content: [{ type: "text", text: stdout }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

server.registerTool(
  "disk_usage",
  {
    description: "Show disk usage.",
    inputSchema: { path: z.string().optional(), depth: z.number().int().optional().default(1) },
    annotations: { readOnlyHint: true, destructiveHint: false },
  },
  async ({ path: searchPath, depth }) => {
    try {
      const p = searchPath || ".";
      const { stdout } = await execAsync(`du -h --max-depth=${depth} "${p}" 2>/dev/null | sort -hr | head -20`);
      return { content: [{ type: "text", text: `Disk usage for ${p}:\n${stdout || "No data"}` }] };
    } catch (err: any) {
      return { content: [{ type: "text", text: `Error: ${err.message}` }], isError: true };
    }
  }
);

const httpServer = http.createServer(async (req, res) => {
  const url = req.url?.split("?")[0];
  
  if (url === "/health" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ status: "ok", server: "raspberry-pi-mcp", version: "1.0.0" }));
    return;
  }

  const memoryRoutes = ["/memory/store", "/memory/search", "/memory/list", "/memory/delete", "/memory/stats"];
  if (url && memoryRoutes.includes(url) && req.method === "POST") {
    const authHeader = (req.headers["authorization"] as string) ?? "";
    const token = authHeader.startsWith("Bearer ") ? authHeader.slice(7) : "";
    if (token !== process.env.MCP_API_KEY) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }
    
    let body = "";
    req.on("data", chunk => body += chunk);
    req.on("end", async () => {
      try {
        const data = JSON.parse(body);
        let result;
        
        if (url === "/memory/store") {
          result = { success: true, data: { id: "demo", category: data.category } };
        } else if (url === "/memory/search") {
          result = { success: true, data: [], count: 0 };
        } else if (url === "/memory/list") {
          result = { success: true, data: [], count: 0 };
        } else if (url === "/memory/delete") {
          result = { success: true, data: { deleted: true } };
        } else if (url === "/memory/stats") {
          result = { success: true, data: { total: 0, by_category: {} } };
        }
        
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (e: any) {
        res.writeHead(500, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: e.message }));
      }
    });
    return;
  }

  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  await server.connect(transport);
  await transport.handleRequest(req, res, null);
});

httpServer.listen(PORT, () => {
  console.log(`🍓 Raspberry Pi MCP Server running on port ${PORT}`);
});

import { execSync } from "node:child_process";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 15000 }).trim();
  } catch (err) {
    return `ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
}

function discoverLogPaths(): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const base = "/var/www";
  if (!existsSync(base)) return map;

  let entries: string[];
  try { entries = readdirSync(base); } catch { return map; }

  for (const entry of entries) {
    if (entry.startsWith(".")) continue;
    const fullPath = join(base, entry);

    const searchDirs = [
      join(fullPath, "storage/logs"),
      join(fullPath, "logs"),
      join(fullPath, "log"),
      join(fullPath, "runtime/logs"),
      join(fullPath, "backend/logs"),
      join(fullPath, "backend/storage/logs"),
    ];

    const found: string[] = [];
    for (const dir of searchDirs) {
      if (existsSync(dir)) {
        try {
          const files = readdirSync(dir).filter((f) => f.endsWith(".log"));
          if (files.length > 0) found.push(dir);
        } catch { }
      }
    }

    if (found.length > 0) map.set(entry, found);
  }

  return map;
}

function readLogFile(filePath: string, maxLines: number = 50): string[] {
  try {
    const content = readFileSync(filePath, "utf-8");
    return content.split("\n").filter((l) => l.trim()).slice(-maxLines);
  } catch {
    return [];
  }
}

function filterErrors(lines: string[]): string[] {
  return lines.filter((l) => {
    const lower = l.toLowerCase();
    return lower.includes("error") || lower.includes("exception") ||
           lower.includes("critical") || lower.includes("fatal") ||
           lower.includes("traceback") || lower.includes("uncaught");
  });
}

function readPm2Logs(): Record<string, { out: string[]; error: string[] }> {
  const result: Record<string, { out: string[]; error: string[] }> = {};
  try {
    const raw = execSync("pm2 jlist 2>/dev/null", { encoding: "utf-8", timeout: 5000 });
    const processes = JSON.parse(raw) as Array<{
      name: string;
      pm2_env: { pm_out_log_path?: string; pm_err_log_path?: string };
    }>;
    for (const p of processes) {
      const outLog = p.pm2_env.pm_out_log_path;
      const errLog = p.pm2_env.pm_err_log_path;
      result[p.name] = {
        out: outLog ? readLogFile(outLog, 30) : [],
        error: errLog ? filterErrors(readLogFile(errLog, 50)) : [],
      };
    }
  } catch { }
  return result;
}

export function createLogsTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "get_logs",
        description: "Fetch ALL logs from all projects in /var/www/ — PM2, Laravel, Node.js, system logs, Nginx, auth",
        parameters: {
          type: "object",
          properties: {
            since: {
              type: "string",
              description: "Time range (e.g. '1 hour ago', 'today')",
            },
          },
          required: [],
        },
      },
    },
    async execute(args: Record<string, unknown>) {
      const since = (args.since as string) || "24 hours ago";

      // System logs
      const journalErrors = exec(`journalctl --since="${since}" -p err --no-pager -n 100 2>/dev/null`).split("\n").filter(Boolean);
      const journalWarnings = exec(`journalctl --since="${since}" -p warning --no-pager -n 100 2>/dev/null`).split("\n").filter(Boolean);

      // Nginx
      const nginxErrors = exec("tail -100 /var/log/nginx/error.log 2>/dev/null").split("\n").filter(Boolean);
      const nginxAccess = exec("tail -50 /var/log/nginx/access.log 2>/dev/null | grep -E ' 5[0-9]{2} | 4[0-9]{2} ' || echo 'none'").split("\n").filter((l) => l !== "none");

      // Auth
      const authLogs = exec("tail -200 /var/log/auth.log 2>/dev/null || tail -200 /var/log/secure 2>/dev/null || echo 'none'").split("\n").filter((l) => l !== "none");

      // PM2 logs
      const pm2Logs = readPm2Logs();

      // Auto-discovered project logs
      const projectLogs: Record<string, { errors: string[]; all: number }> = {};
      const logMap = discoverLogPaths();
      for (const [project, dirs] of logMap) {
        const allErrors: string[] = [];
        let totalLines = 0;
        for (const dir of dirs) {
          try {
            const files = readdirSync(dir).filter((f) => f.endsWith(".log")).sort().reverse().slice(0, 5);
            for (const file of files) {
              const lines = readLogFile(join(dir, file), 100);
              totalLines += lines.length;
              const errors = filterErrors(lines);
              for (const e of errors.slice(0, 20)) {
                allErrors.push(`[${file}] ${e}`);
              }
            }
          } catch { }
        }
        projectLogs[project] = { errors: allErrors.slice(0, 50), all: totalLines };
      }

      return {
        system: {
          errors: journalErrors.slice(0, 50),
          warnings: journalWarnings.slice(0, 50),
        },
        nginx: {
          errors: nginxErrors.slice(0, 30),
          bad_responses: nginxAccess.slice(0, 20),
        },
        auth: authLogs.slice(0, 50),
        pm2: Object.fromEntries(
          Object.entries(pm2Logs).map(([name, logs]) => [
            name,
            {
              error_count: logs.error.length,
              recent_errors: logs.error.slice(0, 10),
            },
          ]),
        ),
        projects: Object.fromEntries(
          Object.entries(projectLogs).map(([name, logs]) => [
            name,
            {
              log_lines: logs.all,
              errors_found: logs.errors.length,
              recent_errors: logs.errors.slice(0, 10),
            },
          ]),
        ),
        summary: {
          total_projects_with_logs: logMap.size,
          total_errors: journalErrors.length + nginxErrors.length + Object.values(pm2Logs).reduce((s, l) => s + l.error.length, 0) + Object.values(projectLogs).reduce((s, l) => s + l.errors.length, 0),
          timestamp: new Date().toISOString(),
        },
      };
    },
  };
}

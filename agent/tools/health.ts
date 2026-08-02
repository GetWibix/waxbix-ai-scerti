import { execSync } from "node:child_process";
import { discoverProjects } from "./discover.js";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string, timeout = 10000): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout }).trim();
  } catch {
    return "";
  }
}

function checkUrl(url: string, timeout = 8): { url: string; status: number; time: string; alive: boolean; error?: string } {
  const start = Date.now();
  const out = exec(`curl -s -o /dev/null -w "%{http_code}" --connect-timeout ${timeout} --max-time ${timeout} "${url}" 2>/dev/null`);
  const elapsed = Date.now() - start;

  if (!out) {
    return { url, status: 0, time: `${elapsed}ms`, alive: false, error: "unreachable" };
  }

  const code = parseInt(out, 10);
  return { url, status: code, time: `${elapsed}ms`, alive: code >= 200 && code < 500 };
}

export function createHealthTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "check_health",
        description: "Health check for all discovered projects — verifies HTTP response on project ports and domains",
        parameters: {
          type: "object",
          properties: {
            check_domains: {
              type: "boolean",
              description: "Also check domain URLs (default: true)",
            },
          },
          required: [],
        },
      },
    },
    async execute(args: Record<string, unknown>) {
      const checkDomains = args.check_domains !== false;
      const projects = discoverProjects();
      const results: Record<string, unknown>[] = [];

      for (const p of projects) {
        const checks: Record<string, unknown>[] = [];

        // Check by port
        if (p.port) {
          const local = checkUrl(`http://localhost:${p.port}`);
          checks.push({ type: "port", ...local });
        }

        // Check by domain
        if (checkDomains && p.domain) {
          const https = checkUrl(`https://${p.domain}`);
          checks.push({ type: "domain_https", ...https });
          if (!https.alive) {
            const http = checkUrl(`http://${p.domain}`);
            checks.push({ type: "domain_http", ...http });
          }
        }

        if (checks.length > 0) {
          results.push({
            name: p.name,
            type: p.type,
            port: p.port,
            domain: p.domain,
            pm2: p.pm2Name,
            checks,
            alive: checks.some((c) => c.alive),
          });
        }
      }

      return {
        total: results.length,
        alive: results.filter((r) => r.alive).length,
        down: results.filter((r) => !r.alive).map((r) => r.name),
        projects: results,
        timestamp: new Date().toISOString(),
      };
    },
  };
}

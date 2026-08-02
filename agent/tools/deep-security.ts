import { execSync } from "node:child_process";
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 30000 }).trim();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return `ERROR: ${msg}`;
  }
}

function scanEnvFiles(baseDir: string, depth: number = 0): Array<{ path: string; permissions: string; world_readable: boolean; has_keys: boolean }> {
  try {
    const entries = readdirSync(baseDir);
    const results: Array<{ path: string; permissions: string; world_readable: boolean; has_keys: boolean }> = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      if (entry === "node_modules") continue;
      const fullPath = join(baseDir, entry);

      // Check for .env in this directory
      const envPath = join(fullPath, ".env");
      if (existsSync(envPath)) {
        try {
          const perms = exec(`stat -c '%a' "${envPath}"`).trim();
          const worldReadable = perms.endsWith("4") || perms.endsWith("5") || perms.endsWith("6") || perms.endsWith("7");
          const content = readFileSync(envPath, "utf-8");
          const hasKeys = /(=|\s)([A-Z0-9_-]{20,}|ghp_|gho_|ghu_|ghs_|sk-|pk-|AKIA|eyJ)/.test(content);

          results.push({ path: envPath.replace(baseDir, "").replace(/^\//, "") + "/.env", permissions: perms, world_readable: worldReadable, has_keys: hasKeys });
        } catch { }
      }

      // Recurse into subdirectories (max 2 levels)
      if (depth < 2) {
        try {
          if (existsSync(fullPath)) {
            const sub = scanEnvFiles(fullPath, depth + 1);
            results.push(...sub);
          }
        } catch { }
      }
    }

    return results;
  } catch {
    return [];
  }
}

function scanGitSecrets(baseDir: string): Array<{ project: string; remote_url: string; has_token: boolean; token_prefix: string | null }> {
  try {
    const entries = readdirSync(baseDir);
    const results: Array<{ project: string; remote_url: string; has_token: boolean; token_prefix: string | null }> = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const gitPath = join(baseDir, entry, ".git");
      if (!existsSync(gitPath)) continue;

      const remote = exec(`git -C "${join(baseDir, entry)}" remote -v 2>/dev/null`).split("\n")[0] || "";
      if (!remote) continue;

      const tokenMatch = remote.match(/https:\/\/[^:]+:(ghp_|gho_|ghu_|ghs_|github_pat_|glpat-)[^@]+@/);
      results.push({
        project: entry,
        remote_url: remote.replace(/:([^@]+)@/, ":***@"),
        has_token: !!tokenMatch,
        token_prefix: tokenMatch?.[1] || null,
      });
    }

    return results;
  } catch {
    return [];
  }
}

function runNpmAudit(baseDir: string): Array<{ project: string; total: number; critical: number; high: number; moderate: number; low: number; summary: string }> {
  try {
    const entries = readdirSync(baseDir);
    const results: Array<{ project: string; total: number; critical: number; high: number; moderate: number; low: number; summary: string }> = [];

    for (const entry of entries) {
      if (entry.startsWith(".")) continue;
      const pkgPath = join(baseDir, entry, "package.json");
      if (!existsSync(pkgPath)) continue;
      if (!existsSync(join(baseDir, entry, "node_modules"))) continue;

      const auditOut = exec(`npm audit --production --json 2>/dev/null`);
      if (auditOut.startsWith("ERROR") || !auditOut) continue;

      try {
        const audit = JSON.parse(auditOut);
        const vulns = audit.vulnerabilities || {};
        const counts = { critical: 0, high: 0, moderate: 0, low: 0 };
        for (const v of Object.values(vulns) as Array<{ severity: string }>) {
          if (counts[v.severity as keyof typeof counts] !== undefined) counts[v.severity as keyof typeof counts]++;
        }
        const total = counts.critical + counts.high + counts.moderate + counts.low;
        if (total > 0) {
          results.push({
            project: entry,
            total,
            ...counts,
            summary: `${total} vulnerabilities (${counts.critical} critical, ${counts.high} high, ${counts.moderate} moderate, ${counts.low} low)`,
          });
        }
      } catch { }
    }

    return results;
  } catch {
    return [];
  }
}

function checkRedis(): { available: boolean; auth_required: boolean; ping_response: string; mode: string } {
  const ping = exec("timeout 3 redis-cli PING 2>/dev/null");
  const info = exec("timeout 3 redis-cli CONFIG GET requirepass 2>/dev/null");
  const authTest = exec("timeout 3 redis-cli AUTH wrongpassword 2>/dev/null");
  const mode = exec("timeout 3 redis-cli INFO server 2>/dev/null | grep redis_mode | cut -d: -f2").trim();

  // If PING works, check if AUTH is needed: if AUTH wrongpassword returns NOAUTH, no password set
  // If it returns ERR (invalid password), then auth IS required
  const pingOk = !ping.startsWith("ERROR") && ping !== "";
  const needsAuth = pingOk && authTest.includes("ERR") && !authTest.includes("NOAUTH");

  return {
    available: pingOk,
    auth_required: needsAuth,
    ping_response: pingOk ? ping : "unreachable",
    mode: mode || "unknown",
  };
}

function checkFirewall(): { active: boolean; tool: string; rules: number; details: string } {
  // Check ufw
  const ufwStatus = exec("ufw status verbose 2>/dev/null");
  if (!ufwStatus.startsWith("ERROR")) {
    const active = ufwStatus.includes("Status: active");
    const rules = ufwStatus.split("\n").filter((l) => l.includes("ALLOW") || l.includes("DENY") || l.includes("LIMIT")).length;
    return { active, tool: "ufw", rules, details: ufwStatus.split("\n").slice(0, 5).join(" | ") };
  }

  // Check iptables
  const iptables = exec("iptables -L -n --line-numbers 2>/dev/null | head -30");
  if (!iptables.startsWith("ERROR")) {
    const rules = exec("iptables -L -n 2>/dev/null | grep -cE '(ACCEPT|DROP|REJECT)'");
    const hasRules = iptables.includes("ACCEPT") || iptables.includes("DROP");
    return { active: hasRules, tool: "iptables", rules: parseInt(rules) || 0, details: iptables.split("\n").slice(0, 3).join(" | ") };
  }

  return { active: false, tool: "none", rules: 0, details: "No firewall detected" };
}

function findWorldWritable(baseDir: string): { files: number; dirs: number; examples: string[] } {
  try {
    const files = exec(`find "${baseDir}" -maxdepth 3 -perm -o=w -type f 2>/dev/null | grep -v node_modules | grep -v '.git/' | head -50`);
    const dirs = exec(`find "${baseDir}" -maxdepth 3 -perm -o=w -type d 2>/dev/null | grep -v node_modules | grep -v '.git/' | head -20`);

    const fileList = files.split("\n").filter(Boolean).map((f) => f.replace(baseDir, ""));
    const dirList = dirs.split("\n").filter(Boolean).map((d) => d.replace(baseDir, ""));

    return {
      files: fileList.length,
      dirs: dirList.length,
      examples: [...fileList.slice(0, 5), ...dirList.slice(0, 3)],
    };
  } catch {
    return { files: 0, dirs: 0, examples: [] };
  }
}

function checkSystemUpdates(): { pending: number; security: number; details: string } {
  const pending = exec("apt list --upgradable 2>/dev/null | grep -c upgradable");
  const security = exec("apt list --upgradable 2>/dev/null | grep -ci security");
  const important = exec("apt list --upgradable 2>/dev/null | head -10");

  return {
    pending: parseInt(pending) || 0,
    security: parseInt(security) || 0,
    details: important.split("\n").slice(0, 5).join(", "),
  };
}

export function createDeepSecurityTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "deep_security_scan",
        description: "Deep security scan: .env permissions, git secrets, npm audit, Redis auth, firewall, world-writable files, system updates",
        parameters: {
          type: "object",
          properties: {
            base_dir: {
              type: "string",
              description: "Base directory to scan (default: /var/www)",
            },
            npm_audit: {
              type: "boolean",
              description: "Run npm audit (slow - default: true)",
            },
          },
          required: [],
        },
      },
    },
    async execute(args: Record<string, unknown>) {
      const baseDir = (args.base_dir as string) || "/var/www";
      const runAudit = args.npm_audit !== false;

      const results: Record<string, unknown> = {
        env_scanner: {
          total_env_files: 0,
          world_readable: 0,
          files_with_keys: 0,
          files: [],
        },
        git_secrets: {
          scanned: 0,
          leaked_tokens: 0,
          repos: [],
        },
        npm_audit: {
          scanned: 0,
          total_vulnerabilities: 0,
          total_critical: 0,
          total_high: 0,
          projects: [],
        },
        redis: checkRedis(),
        firewall: checkFirewall(),
        world_writable: findWorldWritable(baseDir),
        system_updates: checkSystemUpdates(),
        timestamp: new Date().toISOString(),
      };

      // .env scanner
      const envFiles = scanEnvFiles(baseDir);
      results.env_scanner = {
        total_env_files: envFiles.length,
        world_readable: envFiles.filter((f) => f.world_readable).length,
        files_with_keys: envFiles.filter((f) => f.has_keys).length,
        files: envFiles.slice(0, 30),
      };

      // Git secrets
      const gitRepos = scanGitSecrets(baseDir);
      results.git_secrets = {
        scanned: gitRepos.length,
        leaked_tokens: gitRepos.filter((r) => r.has_token).length,
        repos: gitRepos.slice(0, 20),
      };

      // npm audit
      if (runAudit) {
        const audits = runNpmAudit(baseDir);
        results.npm_audit = {
          scanned: audits.length,
          total_vulnerabilities: audits.reduce((s, a) => s + a.total, 0),
          total_critical: audits.reduce((s, a) => s + a.critical, 0),
          total_high: audits.reduce((s, a) => s + a.high, 0),
          projects: audits.slice(0, 20),
        };
      }

      return results;
    },
  };
}

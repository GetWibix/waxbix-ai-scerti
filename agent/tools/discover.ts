import { readdirSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import { execSync } from "node:child_process";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 10000 }).trim();
  } catch { return ""; }
}

export interface DiscoveredProject {
  name: string;
  path: string;
  type: "node" | "laravel" | "python" | "static";
  hasPackageJson: boolean;
  hasArtisan: boolean;
  hasComposerJson: boolean;
  hasRequirementsTxt: boolean;
  hasMainPy: boolean;
  hasDockerfile: boolean;
  hasEnv: boolean;
  logPaths: string[];
  pm2Name: string | null;
  port: number | null;
  domain: string | null;
  size: string;
  lastModified: string;
}

function getDirSize(path: string): string {
  try {
    const out = execSync(`du -sh "${path}" 2>/dev/null`, { encoding: "utf-8", timeout: 5000 });
    return out.split("\t")[0] || "?";
  } catch { return "?"; }
}

function detectPm2Projects(): Map<string, string> {
  const map = new Map<string, string>();
  try {
    const raw = execSync("pm2 jlist 2>/dev/null", { encoding: "utf-8", timeout: 5000 });
    const processes = JSON.parse(raw) as Array<{ name: string; pm2_env: { pm_cwd?: string } }>;
    for (const p of processes) {
      if (p.pm2_env.pm_cwd) map.set(p.name, p.pm2_env.pm_cwd);
    }
  } catch { }
  return map;
}

function detectDomains(): Map<string, string> {
  const map = new Map<string, string>();
  // Check Nginx sites
  const nginxDir = "/etc/nginx/sites-enabled";
  if (existsSync(nginxDir)) {
    try {
      const files = readdirSync(nginxDir);
      for (const f of files) {
        const content = readFileSync(join(nginxDir, f), "utf-8");
        const match = content.match(/server_name\s+(.+?);/);
        if (match) {
          const domains = match[1].split(/\s+/).filter((d) => d !== "_" && !d.includes("."));
          for (const d of domains) map.set(d, f);
        }
      }
    } catch { }
  }
  // Check Caddy
  const caddyFile = "/etc/caddy/Caddyfile";
  if (existsSync(caddyFile)) {
    try {
      const content = readFileSync(caddyFile, "utf-8");
      const matches = content.matchAll(/(\S+\.\S+)\s*\{/g);
      for (const m of matches) map.set(m[1], "caddy");
    } catch { }
  }
  return map;
}

export function discoverProjects(): DiscoveredProject[] {
  const baseDir = "/var/www";
  const projects: DiscoveredProject[] = [];
  const pm2Map = detectPm2Projects();
  const domainMap = detectDomains();

  let entries: string[] = [];
  try {
    entries = readdirSync(baseDir);
  } catch {
    return [];
  }

  for (const entry of entries) {
    const fullPath = join(baseDir, entry);
    let stat;
    try {
      stat = existsSync(fullPath) ? (readdirSync(fullPath).length > 0 ? true : false) : false;
      // check if it's a directory
      if (!readdirSync(fullPath) && !existsSync(join(fullPath, "package.json"))) continue;
    } catch { continue; }

    // Skip hidden, files, and non-project dirs
    if (entry.startsWith(".")) continue;
    if (entry.includes(".zip") || entry.includes(".tar")) continue;
    try {
      const s = exec(`stat -c "%Y" "${fullPath}"`);
      if (!s) continue;
    } catch { continue; }

    const hasPackageJson = existsSync(join(fullPath, "package.json"));
    const hasArtisan = existsSync(join(fullPath, "artisan"));
    const hasComposerJson = existsSync(join(fullPath, "composer.json"));
    const hasRequirementsTxt = existsSync(join(fullPath, "requirements.txt"));
    const hasMainPy = existsSync(join(fullPath, "main.py"));
    const hasDockerfile = existsSync(join(fullPath, "Dockerfile"));
    const hasEnv = existsSync(join(fullPath, ".env"));

    let type: string = "static";
    if (hasArtisan || hasComposerJson) type = "laravel";
    else if (hasPackageJson) type = "node";
    else if (hasRequirementsTxt || hasMainPy) type = "python";

    // Find log paths
    const logPaths: string[] = [];
    const possibleLogs = [
      join(fullPath, "storage/logs"),
      join(fullPath, "logs"),
      join(fullPath, "log"),
      join(fullPath, "runtime/logs"),
    ];
    for (const lp of possibleLogs) {
      if (existsSync(lp)) {
        try {
          const logFiles = readdirSync(lp).filter((f) => f.endsWith(".log"));
          if (logFiles.length > 0) logPaths.push(lp);
        } catch { }
      }
    }

    // Find PM2 name
    let pm2Name: string | null = null;
    for (const [name, cwd] of pm2Map) {
      if (cwd.startsWith(fullPath)) { pm2Name = name; break; }
    }

    // Find port from package.json scripts or .env
    let port: number | null = null;
    if (hasPackageJson) {
      try {
        const pkg = JSON.parse(readFileSync(join(fullPath, "package.json"), "utf-8"));
        // Check common port patterns
        const allText = JSON.stringify(pkg);
        const portMatch = allText.match(/:(\d{4,5})/);
        if (portMatch) port = parseInt(portMatch[1]);
      } catch { }
    }
    if (!port && hasEnv) {
      try {
        const envContent = readFileSync(join(fullPath, ".env"), "utf-8");
        const portMatch = envContent.match(/PORT\s*=\s*(\d{4,5})/);
        if (portMatch) port = parseInt(portMatch[1]);
        else {
          const appPortMatch = envContent.match(/APP_PORT\s*=\s*(\d{4,5})/);
          if (appPortMatch) port = parseInt(appPortMatch[1]);
        }
      } catch { }
    }

    // Domain
    const domain = domainMap.get(entry) || domainMap.get(entry.toLowerCase()) || null;

    // Also check subdirectories for nested projects
    let subDirFound = false;
    if (type === "static") {
      try {
        const subDirs = readdirSync(fullPath).filter((d) => {
          const p = join(fullPath, d);
          try { return !d.startsWith(".") && existsSync(join(p, "package.json")) || existsSync(join(p, "artisan")); }
          catch { return false; }
        });
        if (subDirs.length > 0) subDirFound = true;
      } catch { }
    }

    if (!subDirFound) {
      projects.push({
        name: entry,
        path: fullPath,
        type: type as DiscoveredProject["type"],
        hasPackageJson,
        hasArtisan,
        hasComposerJson,
        hasRequirementsTxt,
        hasMainPy,
        hasDockerfile,
        hasEnv,
        logPaths,
        pm2Name,
        port,
        domain,
        size: getDirSize(fullPath),
        lastModified: exec(`stat -c "%y" "${fullPath}" 2>/dev/null`).split(".")[0] || "?",
      });
    }
  }

  return projects.sort((a, b) => a.name.localeCompare(b.name));
}

export function createDiscoverTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "discover_projects",
        description: "Auto-discover all projects in /var/www/ — detects Node.js, Laravel, Python, static sites, PM2 processes, open ports, domains, log paths",
        parameters: {
          type: "object",
          properties: {},
          required: [],
        },
      },
    },
    async execute() {
      const projects = discoverProjects();
      const pm2Map = detectPm2Projects();

      return {
        total: projects.length,
        by_type: {
          node: projects.filter((p) => p.type === "node").length,
          laravel: projects.filter((p) => p.type === "laravel").length,
          python: projects.filter((p) => p.type === "python").length,
          static: projects.filter((p) => p.type === "static").length,
          unknown: projects.filter((p) => !["node", "laravel", "python", "static"].includes(p.type)).length,
        },
        pm2_processes: pm2Map.size,
        projects: projects.map((p) => ({
          name: p.name,
          type: p.type,
          size: p.size,
          last_modified: p.lastModified,
          has_env: p.hasEnv,
          has_docker: p.hasDockerfile,
          pm2: p.pm2Name,
          port: p.port,
          domain: p.domain,
          log_paths: p.logPaths,
        })),
        timestamp: new Date().toISOString(),
      };
    },
  };
}

import { execSync } from "node:child_process";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 10000 }).trim();
  } catch {
    return "INACTIVE";
  }
}

function checkSystemdService(name: string): { name: string; status: string; active: boolean; pid?: number } {
  const raw = exec(`systemctl is-active ${name}`);
  const active = raw === "active";
  let pid: number | undefined;
  if (active) {
    const pidStr = exec(`systemctl show -p MainPID ${name} | cut -d= -f2`).trim();
    pid = pidStr ? parseInt(pidStr, 10) : undefined;
  }
  return { name, status: raw, active, pid };
}

function checkPM2Process(name: string): { name: string; status: string; active: boolean; pid?: number } {
  try {
    const raw = execSync(`pm2 jlist 2>/dev/null`, { encoding: "utf-8", timeout: 5000 });
    const processes = JSON.parse(raw) as Array<{ name: string; pm2_env: { status: string; pid?: number } }>;
    const proc = processes.find((p) => p.name === name);
    if (!proc) return { name, status: "not found", active: false };
    return {
      name,
      status: proc.pm2_env.status,
      active: proc.pm2_env.status === "online",
      pid: proc.pm2_env.pid,
    };
  } catch {
    return { name, status: "pm2 not available", active: false };
  }
}

export function createServicesTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "check_services",
        description: "Check service status: systemd services and PM2 processes",
        parameters: {
          type: "object",
          properties: {},
          required: [],
        },
      },
    },
    async execute() {
      const { config } = await import("../config.js");
      const results = config.projects.map((p) => {
        if (p.type === "system" && p.service) {
          return checkSystemdService(p.service);
        }
        if (p.type === "pm2" && p.pm2_name) {
          return checkPM2Process(p.pm2_name);
        }
        return { name: p.name, status: "cloudflare (external)", active: true };
      });

      const down = results.filter((r) => !r.active);
      return {
        services: results,
        total: results.length,
        running: results.length - down.length,
        down,
        timestamp: new Date().toISOString(),
      };
    },
  };
}

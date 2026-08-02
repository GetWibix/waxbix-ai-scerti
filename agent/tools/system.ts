import { execSync } from "node:child_process";
import { cpus } from "node:os";
import { config } from "../config.js";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 15000 }).trim();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return `ERROR: ${msg}`;
  }
}

function parseCpuUsage(): number {
  const out = exec(`top -bn1 | grep "Cpu(s)" | awk '{print $2}' | cut -d'.' -f1`);
  const val = parseInt(out, 10);
  return isNaN(val) ? 0 : val;
}

function parseMemory(): { total: number; used: number; percent: number } {
  const out = exec("free -m | awk 'NR==2{print $2,$3,$3/$2*100}'");
  const parts = out.split(" ").map(Number);
  return {
    total: parts[0] || 0,
    used: parts[1] || 0,
    percent: Math.round(parts[2] || 0),
  };
}

function parseDisk(): Array<{ path: string; size: string; used: string; percent: number }> {
  const out = exec(`df -h | grep "^/" | awk '{print $6,$2,$3,$5}'`);
  return out.split("\n").filter(Boolean).map((line) => {
    const parts = line.split(" ");
    const pct = parseInt(parts[3]?.replace("%", "") || "0", 10);
    return {
      path: parts[0] || "",
      size: parts[1] || "",
      used: parts[2] || "",
      percent: isNaN(pct) ? 0 : pct,
    };
  });
}

function parseUptime(): { seconds: number; days: number; load: number[] } {
  const raw = exec("cat /proc/uptime");
  const [secStr] = raw.split(" ");
  const seconds = parseFloat(secStr || "0");
  const loadStr = exec("cat /proc/loadavg");
  const loadParts = loadStr.split(" ").map(Number);
  return {
    seconds: Math.floor(seconds),
    days: Math.floor(seconds / 86400),
    load: loadParts.slice(0, 3),
  };
}

export function createSystemTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "check_system",
        description: "Check system health: CPU usage, RAM, disk space, uptime, load average",
        parameters: {
          type: "object",
          properties: {},
          required: [],
        },
      },
    },
    async execute() {
      const cpu = parseCpuUsage();
      const memory = parseMemory();
      const disk = parseDisk();
      const uptime = parseUptime();
      const thresholds = config.thresholds;

      const toStatus = (val: number, warn: number, crit: number): "ok" | "warn" | "crit" =>
        val >= crit ? "crit" : val >= warn ? "warn" : "ok";

      return {
        cpu: { usage: cpu, cores: cpus().length, status: toStatus(cpu, thresholds.cpu.warn, thresholds.cpu.crit) },
        memory: { ...memory, status: toStatus(memory.percent, thresholds.ram.warn, thresholds.ram.crit) },
        disk: disk.map((d) => ({ ...d, status: toStatus(d.percent, thresholds.disk.warn, thresholds.disk.crit) })),
        uptime,
        timestamp: new Date().toISOString(),
      };
    },
  };
}

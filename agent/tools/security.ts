import { execSync } from "node:child_process";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 30000 }).trim();
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return `ERROR: ${msg}`;
  }
}

function checkFail2ban(): Record<string, unknown> {
  const jails = exec("fail2ban-client status 2>/dev/null | grep 'Jail list' | sed 's/.*:\\s*//'");
  if (!jails || jails.startsWith("ERROR")) {
    return { available: false, error: jails };
  }

  const names = jails.split(",").map((s) => s.trim()).filter(Boolean);
  const jailDetails = names.map((name) => {
    const status = exec(`fail2ban-client status ${name} 2>/dev/null`);
    const banned = parseInt(
      status.match(/Total banned:\s*(\d+)/)?.[1] || "0",
      10,
    );
    const active = parseInt(
      status.match(/Currently banned:\s*(\d+)/)?.[1] || "0",
      10,
    );
    return { name, total_banned: banned, currently_banned: active };
  });

  return {
    available: true,
    jails: names.length,
    jail_details: jailDetails,
  };
}

function checkOpenPorts(): Array<{ port: number; protocol: string; service: string }> {
  const out = exec("ss -tlnp 2>/dev/null | tail -n +2");
  return out.split("\n").filter(Boolean).map((line) => {
    const parts = line.split(/\s+/);
    const addr = parts[3] || "";
    const port = parseInt(addr.split(":").pop() || "0", 10);
    const proto = parts[0]?.includes("tcp") ? "tcp" : "udp";
    return { port, protocol: proto, service: "" };
  }).filter((p) => p.port > 0);
}

function runLynis(): Record<string, unknown> {
  const out = exec("lynis audit system --quick --no-colors 2>/dev/null | tail -50");
  if (out.startsWith("ERROR")) {
    return { available: false, error: out };
  }

  const hardening = parseInt(
    out.match(/Hardening index:\s*\[?(\d+)\]?/)?.[1] || "0",
    10,
  );
  const warnings = out.match(/Warning:\s*(.+)/g)?.map((w) => w.replace(/Warning:\s*/, "")) || [];
  const suggestions = out.match(/Suggestion:\s*(.+)/g)?.map((s) => s.replace(/Suggestion:\s*/, "")) || [];

  return {
    available: true,
    hardening_index: hardening,
    warnings_count: warnings.length,
    suggestions_count: suggestions.length,
    warnings: warnings.slice(0, 10),
    suggestions: suggestions.slice(0, 5),
  };
}

export function createSecurityTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "check_security",
        description: "Comprehensive security check: fail2ban stats, open ports, Lynis audit",
        parameters: {
          type: "object",
          properties: {},
          required: [],
        },
      },
    },
    async execute() {
      return {
        fail2ban: checkFail2ban(),
        open_ports: checkOpenPorts(),
        lynis: runLynis(),
        timestamp: new Date().toISOString(),
      };
    },
  };
}

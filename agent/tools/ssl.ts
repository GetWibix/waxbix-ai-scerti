import { execSync } from "node:child_process";
import type { ToolHandler } from "./registry.js";

function exec(cmd: string): string {
  try {
    return execSync(cmd, { encoding: "utf-8", timeout: 15000 }).trim();
  } catch (err) {
    return `ERROR: ${err instanceof Error ? err.message : String(err)}`;
  }
}

function checkDomainSSL(domain: string): Record<string, unknown> {
  const out = exec(`echo | openssl s_client -servername "${domain}" -connect "${domain}:443" 2>/dev/null | openssl x509 -noout -dates -subject 2>/dev/null`);
  if (out.startsWith("ERROR")) {
    return { domain, valid: false, error: out };
  }

  const notBefore = out.match(/notBefore=(.+)/)?.[1]?.trim() || "";
  const notAfter = out.match(/notAfter=(.+)/)?.[1]?.trim() || "";
  const subject = out.match(/subject=(.+)/)?.[1]?.trim() || "";

  const expiry = new Date(notAfter);
  const now = new Date();
  const daysLeft = isNaN(expiry.getTime()) ? 0 : Math.floor((expiry.getTime() - now.getTime()) / 86400000);

  let status: "valid" | "expiring" | "expired" | "error" = "error";
  if (notAfter) {
    status = "valid";
    if (daysLeft < 0) status = "expired";
    else if (daysLeft < 14) status = "expiring";
  }

  return {
    domain,
    valid: status === "valid" || status === "expiring",
    subject,
    not_before: notBefore,
    not_after: notAfter,
    days_remaining: daysLeft,
    status,
  };
}

export function createSSLTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "check_ssl",
        description: "Check SSL certificates for all registered domains — expiry, status, remaining days",
        parameters: {
          type: "object",
          properties: {},
          required: [],
        },
      },
    },
    async execute() {
      const { config } = await import("../config.js");
      const domains = config.projects
        .map((p) => p.domain)
        .filter((d): d is string => !!d);

      const sslResults = domains.map((d) => checkDomainSSL(d));
      const expiring = sslResults.filter((s) => s.status === "expiring");
      const expired = sslResults.filter((s) => s.status === "expired");

      return {
        certificates: sslResults,
        expiring: expiring.length,
        expired: expired.length,
        timestamp: new Date().toISOString(),
      };
    },
  };
}

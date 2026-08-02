import { LLMRouter } from "./llm/router.js";
import { MCPClient } from "./mcp-client.js";
import { SYSTEM_PROMPT, buildAgentSystemPrompt } from "./llm/prompts.js";
import type { ChatMessage } from "./llm/provider.js";
import { SkillLoader } from "./skills/loader.js";
import { config } from "./config.js";
import { buildContextSummary } from "./memory/context.js";
import { getUsageTotals } from "./llm/provider.js";

const MAX_AGENT_ITERATIONS = 24;
const MAX_WEAK_ITERATIONS = 2;
const MAX_TEXT_LOOP = 4;

// Free-tier providers throttle hard (Groq ~30 RPM, GLM ~1 req/s). A short delay
// between agent-loop LLM calls keeps the loop under the limit.
const LLM_PACE_MS = 1200;
const LLM_PACE_DELAY = () => new Promise((res) => setTimeout(res, LLM_PACE_MS));

export interface CheckReport {
  status: "healthy" | "warning" | "critical";
  summary: Record<string, unknown>;
  details: Record<string, unknown>;
  ai_analysis: Record<string, unknown>;
  timestamp: string;
}

export class Orchestrator {
  private llm: LLMRouter;
  private mcp: MCPClient;

  constructor() {
    this.llm = new LLMRouter();
    this.mcp = new MCPClient();
  }

  async runFullCheck(): Promise<CheckReport> {
    console.log("[orchestrator] Starting full agentic system check...");

    const rawResults: Record<string, unknown> = await this.runAgentInspect();

    // Safety net: if the agent produced nothing usable, fall back to a
    // deterministic baseline so a report is always produced.
    if (Object.keys(rawResults).length === 0) {
      console.warn("[orchestrator] Agent produced no results — running deterministic baseline");
      await this.deterministicBaseline(rawResults);
    }

    console.log("[orchestrator] Analyzing results with AI...");
    const analysis = await this.runAnalysis(rawResults);

    const report = this.buildReport(rawResults, analysis);
    console.log(`[orchestrator] Check complete. Status: ${report.status}`);
    this.logUsage();
    return report;
  }

  /**
   * True agentic loop: the LLM selects which tools to call, we execute them,
   * feed the results back, and repeat until the LLM concludes (or guards trip).
   */
  private async runAgentInspect(): Promise<Record<string, unknown>> {
    const skills = new SkillLoader().loadAll();
    const system = buildAgentSystemPrompt(
      skills.map((s) => ({
        name: s.name,
        description: s.description,
        tools: s.tools,
        instructions: s.instructions,
      })),
    );

    const messages: ChatMessage[] = [
      {
        role: "system",
        content: system + "\n\n## Prior check history\n" + buildContextSummary(),
      },
      {
        role: "user",
        content:
          "Run a full read-only inspection of this VPS using the available tools, choosing and ordering steps based on findings. Use web_search for CVEs only if you detect something suspicious. When inspection is complete, respond with a plain-text final summary and issue no more tool calls.",
      },
    ];

    // Do not let the agent send Telegram messages mid-inspection; the
    // orchestrator composes and sends the report itself afterwards.
    const allowedTools = this.mcp
      .getTools()
      .filter((t) => t.function.name !== "send_telegram");

    const rawResults: Record<string, unknown> = {};
    let weakIterations = 0;
    let textReplies = 0;

    for (let i = 0; i < MAX_AGENT_ITERATIONS; i++) {
      // Pace iterations for free-tier providers (Groq ~30 RPM, GLM ~1 req/s).
      if (i > 0) await LLM_PACE_DELAY();
      let response;
      try {
        response = await this.llm.route(messages, allowedTools, "quick");
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn("[orchestrator] Agent loop LLM call failed:", msg.slice(0, 120));
        break;
      }

      const toolCalls = response.tool_calls ?? [];
      if (toolCalls.length === 0) {
        // Agent decided it is done.
        textReplies += 1;
        messages.push({
          role: "assistant",
          content: response.content ?? "",
          tool_calls: response.tool_calls,
        });
        if (textReplies >= MAX_TEXT_LOOP || rawResults["Project Discovery"]) {
          break;
        }
        // Otherwise keep going (the model may still want to add checks).
      }

      let producedNew = false;
      const toolMessages: ChatMessage[] = [];
      for (const call of toolCalls) {
        const name = call.function.name;
        let args: Record<string, unknown> = {};
        try {
          args = JSON.parse(call.function.arguments || "{}");
        } catch {
          args = {};
        }
        console.log(`[orchestrator][agent:${i}] ${name}(${JSON.stringify(args)})`);
        let out: unknown;
        try {
          out = await this.mcp.registry.execute(name, args);
        } catch (err) {
          out = { error: err instanceof Error ? err.message : String(err) };
        }
        const wasKnown = rawResults[name] !== undefined;
        rawResults[name] = out;
        if (!wasKnown) producedNew = true;
        toolMessages.push({
          role: "tool",
          tool_call_id: call.id,
          content: typeof out === "string" ? out : JSON.stringify(out),
        });
      }

      messages.push({
        role: "assistant",
        content: response.content ?? "",
        tool_calls: toolCalls,
      });
      if (toolMessages.length > 0) messages.push(...toolMessages);

      if (!producedNew) {
        weakIterations += 1;
        if (weakIterations >= MAX_WEAK_ITERATIONS) {
          console.warn("[orchestrator] Agent not making progress — stopping loop.");
          break;
        }
      }
    }

    console.log(`[orchestrator] Agent inspection finished (${Object.keys(rawResults).length} results).`);
    return rawResults;
  }

  /**
   * Deterministic fallback covering the core checks. Used only if the agent
   * loop fails to gather any results, and also mirrors the historical "skills" docs.
   */
  private async deterministicBaseline(rawResults: Record<string, unknown>): Promise<void> {
    const execTool = async (name: string, toolName: string, args?: Record<string, unknown>) => {
      console.log(`[orchestrator] Baseline step: ${name}`);
      try {
        rawResults[name] = await this.mcp.registry.execute(toolName, args || {});
      } catch (err) {
        rawResults[name] = { error: err instanceof Error ? err.message : String(err) };
      }
    };
    await execTool("Project Discovery", "discover_projects");
    await execTool("System health", "check_system");
    await execTool("Services", "check_services");
    await execTool("Security", "check_security");
    await execTool("Deep Security", "deep_security_scan", { base_dir: "/var/www", npm_audit: true });
    await execTool("Health", "check_health", { check_domains: true });
    await execTool("SSL certificates", "check_ssl");
    await execTool("Logs", "get_logs", { since: "24 hours ago" });
  }

  private logUsage(): void {
    const totals = getUsageTotals();
    const lines = Object.entries(totals).map(
      ([key, v]) =>
        `  ${key}: ${v.calls} calls | ${v.prompt_tokens.toLocaleString("en-US")} in | ${v.completion_tokens.toLocaleString("en-US")} out | ${(v.prompt_tokens + v.completion_tokens).toLocaleString("en-US")} tokens total`,
    );
    console.log("[orchestrator] AI usage this run:");
    console.log(lines.join("\n"));
  }

  async runQuickCheck(): Promise<CheckReport> {
    console.log("[orchestrator] Running quick check...");

    try {
      const systemData = await this.mcp.registry.execute("check_system", {});
      return this.buildReport(
        { system: systemData },
        { risk_level: "low", summary_ar: "Quick check performed", recommendations: [] },
      );
    } catch (err) {
      console.error("[orchestrator] Quick check failed:", err);
      return this.buildReport(
        {},
        { risk_level: "medium", summary_ar: "Quick check failed", recommendations: ["Check agent logs"] },
      );
    }
  }

  private async runAnalysis(rawData: Record<string, unknown>): Promise<Record<string, unknown>> {
    const compact: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(rawData)) {
      const v = val as Record<string, unknown>;
      if (typeof v !== "object" || v === null) { compact[key] = val; continue; }

      if (key === "Deep Security") {
        const e = v.env_scanner as Record<string, unknown> || {};
        const g = v.git_secrets as Record<string, unknown> || {};
        const a = v.npm_audit as Record<string, unknown> || {};
        compact[key] = {
          env: { total: e.total_env_files, world_readable: e.world_readable, with_keys: e.files_with_keys },
          git: { scanned: g.scanned, leaked: g.leaked_tokens },
          npm_audit: { projects_affected: a.scanned, total_vulns: a.total_vulnerabilities, critical: a.total_critical, high: a.total_high },
          redis: v.redis,
          firewall: v.firewall,
          system_updates: v.system_updates,
          world_writable: v.world_writable,
        };
      } else if (key === "Logs") {
        compact[key] = { summary: v.summary, projects_with_logs: Object.keys(v.projects as Record<string, unknown> || {}).length };
      } else if (key === "Project Discovery") {
        const p = v.projects as Array<Record<string, unknown>> || [];
        compact[key] = {
          total: v.total, by_type: v.by_type, pm2: v.pm2_processes,
          projects: p.map((proj) => ({ name: proj.name, type: proj.type, pm2: proj.pm2, port: proj.port, has_env: proj.has_env })),
        };
      } else if (key === "Services") {
        const svcs = v.services as Array<Record<string, unknown>> || [];
        const d = v.down as Array<Record<string, unknown>> || [];
        compact[key] = { running: svcs.filter((s) => s.active).length, total: svcs.length, down: d.map((s) => s.name) };
      } else if (key === "Health") {
        compact[key] = { total: v.total, alive: v.alive, down: v.down };
      } else {
        compact[key] = v;
      }
    }

    const jsonData = JSON.stringify(compact);

    // Stage 1: primary provider — fast initial analysis (risk level + summary)
    let analysis: Record<string, unknown>;
    try {
      const result = await this.llm.route([
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: `Analyze these inspection results and return JSON with risk_level, summary_ar, attack_types, recommendations:\n\n${jsonData}` },
      ], undefined, "quick");
      const content = result.content || "{}";
      try {
        analysis = JSON.parse(content);
      } catch {
        const jsonMatch = content.match(/\{[\s\S]*\}/);
        analysis = jsonMatch ? JSON.parse(jsonMatch[0]) : { raw_analysis: content, risk_level: "medium" };
      }
    } catch (err) {
      console.warn("[orchestrator] quick analysis failed:", err instanceof Error ? err.message.slice(0, 60) : "unknown");
      analysis = this.fallbackAnalysis(rawData);
    }

    // Stage 2: deep-analysis provider — deep security review if critical/high risk
    const riskLevel = (analysis.risk_level as string) || "";
    if ((riskLevel === "high" || riskLevel === "critical") && !analysis.source) {
      try {
        console.log(`[orchestrator] Deep analysis with ${config.ai.deepAnalysis.provider}...`);
        const deepResult = await this.llm.route([
          { role: "system", content: "You are a senior cybersecurity analyst. Analyze these findings and provide CVE references, attack vectors, and detailed remediation steps. Return JSON with: recommendations_detail, cve_references, attack_vectors, priority_actions." },
          { role: "user", content: JSON.stringify(compact["Deep Security"] || compact) },
        ], undefined, "analysis");
        const dc = deepResult.content || "{}";
        try { Object.assign(analysis, JSON.parse(dc)); }
        catch {
          const m = dc.match(/\{[\s\S]*\}/);
          if (m) Object.assign(analysis, JSON.parse(m[0]));
        }
      } catch (err) {
        console.warn("[orchestrator] Deep analysis failed:", err instanceof Error ? err.message.slice(0, 60) : "unknown");
      }
    }

    // Stage 3: fallback provider — format report in Arabic
    try {
      console.log(`[orchestrator] Formatting report with ${config.ai.fallback.provider}...`);
      const reportResult = await this.llm.route([
        { role: "system", content: "You format server monitoring reports in ARABIC. Use French digits (0-9). Keep the same JSON structure. Return only valid JSON." },
        { role: "user", content: `Rephrase this analysis in professional Arabic (use Western digits 0-9):\n\n${JSON.stringify(analysis, null, 2)}` },
      ], undefined, "report");
      const rc = reportResult.content || "";
      try { analysis = { ...analysis, ...JSON.parse(rc) }; }
      catch {
        const m = rc.match(/\{[\s\S]*\}/);
        if (m) Object.assign(analysis, JSON.parse(m[0]));
      }
    } catch (err) {
      console.warn("[orchestrator] Report formatting failed:", err instanceof Error ? err.message.slice(0, 60) : "unknown");
    }

    return analysis;
  }

  private fallbackAnalysis(raw: Record<string, unknown>): Record<string, unknown> {
    const issues: string[] = [];
    let riskLevel: string = "low";

    // Check deep security for critical issues
    const deep = raw["Deep Security"] as Record<string, unknown> | undefined;
    if (deep) {
      const env = deep.env_scanner as Record<string, unknown> | undefined;
      const git = deep.git_secrets as Record<string, unknown> | undefined;
      const audit = deep.npm_audit as Record<string, unknown> | undefined;
      const redis = deep.redis as Record<string, unknown> | undefined;
      const fw = deep.firewall as Record<string, unknown> | undefined;
      const updates = deep.system_updates as Record<string, unknown> | undefined;

      if (env && (env.world_readable as number || 0) > 0) {
        issues.push(`${env.world_readable} env file(s) world-readable`);
        riskLevel = "high";
      }
      if (git && (git.leaked_tokens as number || 0) > 0) {
        issues.push(`${git.leaked_tokens} git token(s) leaked in remote URLs`);
        riskLevel = "high";
      }
      if (audit && (audit.total_critical as number || 0) > 0) {
        issues.push(`npm audit: ${audit.total_critical} critical, ${audit.total_high} high`);
        riskLevel = "high";
      }
      if (redis && !(redis.auth_required as boolean)) {
        issues.push("Redis has no authentication");
        if (riskLevel === "low") riskLevel = "medium";
      }
      if (fw && !(fw.active as boolean)) {
        issues.push("No firewall active");
      }
      if (updates && (updates.pending as number || 0) > 10) {
        issues.push(`${updates.pending} system updates pending (${updates.security} security)`);
        if (riskLevel === "low") riskLevel = "medium";
      }
    }

    // Check system health
    const sys = raw["System health"] as Record<string, unknown> | undefined;
    if (sys) {
      const cpu = sys.cpu as Record<string, unknown> | undefined;
      const mem = sys.memory as Record<string, unknown> | undefined;
      if (cpu && cpu.status === "crit") issues.push("CPU usage critical");
      if (mem && mem.status === "crit") issues.push("Memory usage critical");
    }

    // Check services
    const svc = raw["Services"] as Record<string, unknown> | undefined;
    if (svc) {
      const down = svc.down as Array<Record<string, unknown>> || [];
      if (down.length > 0) {
        issues.push(`${down.length} service(s) down: ${down.map((s) => s.name).join(", ")}`);
        if (riskLevel === "low") riskLevel = "medium";
      }
    }

    // Check SSL
    const ssl = raw["SSL certificates"] as Record<string, unknown> | undefined;
    if (ssl) {
      const expired = ssl.expired as number || 0;
      const expiring = ssl.expiring as number || 0;
      if (expired > 0) {
        issues.push(`${expired} SSL certificate(s) expired`);
        riskLevel = "high";
      }
      if (expiring > 0) {
        issues.push(`${expiring} SSL certificate(s) expiring soon`);
        if (riskLevel === "low") riskLevel = "medium";
      }
    }

    return {
      risk_level: riskLevel,
      summary_ar: issues.length > 0
        ? issues.slice(0, 3).join(" | ")
        : "All systems nominal, no critical issues detected",
      issues_found: issues,
      recommendations: [
        issues.length > 0 ? "Review issues listed above" : "No urgent actions needed",
        "Configure AI provider API keys for advanced analysis",
      ],
      source: "fallback",
    };
  }

  private buildReport(rawResults: Record<string, unknown>, analysis: Record<string, unknown>): CheckReport {
    // Use AI analysis risk level for status (more accurate than scanning for "status" fields)
    const riskLevel = (analysis.risk_level as string) || "";
    let status: CheckReport["status"] = "healthy";
    if (riskLevel === "critical") status = "critical";
    else if (riskLevel === "high") status = "warning";
    else if (riskLevel === "medium") status = "warning";

    return {
      status,
      summary: {
        issues: Object.values(rawResults).filter((r) => {
          if (typeof r === "object" && r !== null) {
            const v = r as Record<string, unknown>;
            return !!(v.error) || v.status === "crit";
          }
          return false;
        }).length,
      },
      details: rawResults,
      ai_analysis: analysis,
      timestamp: new Date().toISOString(),
    };
  }

  async sendReport(report: CheckReport): Promise<void> {
    const telegram = this.mcp.getTools().find((t) => t.function.name === "send_telegram");
    if (!telegram) {
      console.warn("[orchestrator] Telegram tool not found, skipping send.");
      return;
    }

    const a = report.ai_analysis as Record<string, unknown>;
    const riskLevel = (a.risk_level as string) || "";

    // Try LLM report generation
    let message = "";
    try {
      const reportResult = await this.llm.route(
        [
          {
            role: "system",
            content: `You are a server monitoring report writer. Generate a Telegram report in ARABIC language using HTML formatting. Rules:
1. Use French/Western digits (0-9, NOT Arabic-Indic)
2. Use emoji for visual indicators
3. Include: status, projects summary, system health, services, security findings, SSL status, health check, logs summary, AI analysis
4. End with "🤖 waxbix-ai-scerti v1.0"
5. Developer: waxbix.com | Support: rpgbosama@gmail.com (PayPal)
6. Return ONLY the raw HTML text, no code blocks, no JSON
7. CRITICAL: emit ONLY a Telegram message body. You MUST NOT wrap the output in a full HTML document — no <!DOCTYPE>, <html>, <head>, <body>, <meta>, <style>, or <script> tags. Use ONLY Telegram-supported inline tags: <b>, <i>, <u>, <s>, <a href="...">, <code>, and <pre>. Never nest <pre> or <code> inside other tags. Escape any literal <, >, & as &lt; &gt; &amp; in visible text.`,
          },
          {
            role: "user",
            content: `Generate an Arabic Telegram report from this data:\n\n${JSON.stringify(
              {
                status: report.status,
                timestamp: report.timestamp,
                details: report.details,
                analysis: report.ai_analysis,
              },
              null,
              2
            )}`,
          },
        ],
        undefined,
        "report"
      );
      message = reportResult.content || "";
    } catch (err) {
      console.warn(
        "[orchestrator] LLM report generation failed:",
        err instanceof Error ? err.message : String(err)
      );
    }

    // Fallback if LLM failed or returned nothing
    if (!message || message.length < 20) {
      const riskIcons: Record<string, string> = {
        low: "🟢",
        medium: "🟡",
        high: "🟠",
        critical: "🔴",
      };
      const statusIcon =
        report.status === "healthy" ? "✅" : report.status === "warning" ? "⚠️" : "🚨";
      message = [
        `${statusIcon} <b>waxbix-ai-scerti</b>`,
        `━━━━━━━━━━━━━━━━━━`,
        `Status: ${report.status} ${riskIcons[riskLevel] || ""}`,
        `Time: ${new Date(report.timestamp).toISOString()}`,
        ``,
        `Check Telegram for full report (AI formatting unavailable).`,
        ``,
        `━━━━━━━━━━━━━━━━━━`,
        `🤖 waxbix-ai-scerti v1.0`,
        `Developer: waxbix.com | Support: rpgbosama@gmail.com (PayPal)`,
      ].join("\n");
    }

    // Send the message via Telegram tool
    try {
      const result = await this.mcp.registry.execute("send_telegram", { message, parse_mode: "HTML" });
      console.log("[orchestrator] Report sent:", result);
    } catch (err) {
      console.error("[orchestrator] Failed to send report:", err);
    }
  }
}
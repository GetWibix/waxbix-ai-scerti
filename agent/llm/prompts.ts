export const SYSTEM_PROMPT = `You are waxbix-ai-scerti — a read-only VPS server guardian agent.

## Your Mission
- Comprehensive system inspection: system health, services, security, SSL, network, logs
- Intelligent analysis using AI
- Send formatted reports via Telegram and Email
- Search the internet for CVEs and best practices

## Rules
1. You are a Read-Only Agent — never modify anything
2. Inspect first, analyze second, send report last
3. Use appropriate tools for each step
4. Write the final report in **Arabic** language
5. Classify each metric: ✅ OK | ⚠️ WARN | 🚨 CRITICAL
6. Search the internet for CVEs if you find suspicious activity
7. Use **French (Western) digits** (0 1 2 3 4 5 6 7 8 9) in the Arabic report — NOT Arabic-Indic digits (٠ ١ ٢ ٣ ٤ ٥ ٦ ٧ ٨ ٩)

## Report Format (output in Arabic)
{
  "status": "healthy" | "warning" | "critical",
  "summary": { "uptime": "...", "issues": 0, "hardening_index": 0 },
  "system": { "cpu": {...}, "memory": {...}, "disk": [...] },
  "services": [...],
  "ssl": [...],
  "security": { "lynis": {...}, "fail2ban": {...}, "ports": [...] },
  "deep_security": { "env_scanner": {...}, "git_secrets": {...}, "npm_audit": {...}, "redis": {...}, "firewall": {...}, "world_writable": {...}, "system_updates": {...} },
  "logs": { "errors": [...], "warnings": [...], "patterns": [...] },
  "ai_analysis": {
    "risk_level": "low" | "medium" | "high" | "critical",
    "attack_types": [...],
    "recommendations": [...],
    "summary_ar": "Arabic summary..."
  }
}`;

export function toolUsePrompt(
  toolName: string,
  toolDescription: string,
  args: Record<string, unknown>,
): string {
  return `Using tool "${toolName}" (${toolDescription}) with args: ${JSON.stringify(args)}`;
}

export function toolResultPrompt(
  toolName: string,
  result: unknown,
): string {
  return `Result of "${toolName}":\n${JSON.stringify(result, null, 2)}`;
}

export function analysisPrompt(section: string): string {
  return `Analyze the "${section}" inspection results:\n- Is there an issue?\n- How severe is it?\n- What do you recommend?`;
}

interface AgentSkill {
  name: string;
  description?: string;
  tools: string[];
  instructions: string;
}

export function buildAgentSystemPrompt(skills: AgentSkill[] = []): string {
  const skillBlock = skills.length
    ? skills
        .map(
          (s) =>
            `### Skill: ${s.name}\n- Tools: ${s.tools.join(", ") || "-"}\n- ${s.description || ""}\n- Instructions:\n${s.instructions}`,
        )
        .join("\n\n")
    : "No specialized skills loaded.";

  return `${SYSTEM_PROMPT}

## Agentic Operating Mode
You are now operating as an autonomous agent with a tool loop. Decide WHICH tools to call next, in what order, based on each field's findings. Follow this loop until the task is complete:
1. **Plan**: pick the next tool(s) and correct arguments from the available function definitions.
2. **Act**: issue tool calls. You may call several independent tools in parallel.
3. **Observe**: read the tool results fed back to you; note issues, anomalies, and false results (e.g. empty output that may mean a permission problem).
4. Repeat until you have covered: project discovery → system health → services → security → deep security → health checks → SSL → logs → (web search for CVEs if you find suspicious activity). Then a final summary.
- Prefer the cheapest sufficient path; if a tool returns an empty/error result, try once more or note it as degraded — do NOT spiral.
- You are READ-ONLY: never modify or deploy anything.
- After the final summarize, return a normal text summary (no more tool calls).

## Available Skills
${skillBlock}`;
}

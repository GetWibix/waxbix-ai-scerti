# waxbix-ai-scerti Project Conventions

## Technology
- TypeScript (Node.js 22), compiled with `tsc` (noEmit for type-checking), run with `tsx`
- MCP tool pattern: each tool is a file in `agent/tools/` exporting `createXTool(): ToolHandler`
- Tool interface: `{ definition: { type: "function", function: { name, description, parameters } }, async execute(args) }`
- Orchestrator runs tools sequentially via `execTool()`, sends results to LLM for analysis, then sends report via Telegram
- AI providers: Groq (primary/deep) → GLM/z.ai (fallback) — via OpenAI-compatible API; `router.ts` also supports `github-models`/`nvidia-nim`
- Telegram: HTML parse mode (NOT MarkdownV2), Arabic language with French/Western digits (ar-SA-u-nu-latn)

## Security Tools (current)
| Tool | File | Purpose |
|------|------|---------|
| `check_system` | `system.ts` | CPU/RAM/Disk/Uptime with thresholds |
| `check_services` | `services.ts` | systemd + PM2 service checks |
| `check_security` | `security.ts` | Fail2ban stats, open ports, Lynis audit |
| `check_ssl` | `ssl.ts` | SSL certificate expiry per domain |
| `get_logs` | `logs.ts` | Reads logs from all discovered projects + PM2 + system |
| `send_telegram` | `telegram.ts` | Telegram sender (HTML mode) |
| `discover_projects` | `discover.ts` | Auto-discovers all projects in /var/www/ |
| `deep_security_scan` | `deep-security.ts` | .env scanner, git secrets, npm audit, Redis auth, firewall, world-writable files, system updates |
| `check_health` | `health.ts` | HTTP health check for all discovered projects (port + domain) |

## Patterns
- `exec()` helper: wraps `execSync` with error handling, returns string or "ERROR: ..."
- All paths are absolute
- Console logs prefixed with `[guardian]` or `[orchestrator]`
- Report sent via `mcp.registry.execute("send_telegram", ...)` directly (not via LLM)

## Deep Security Tool (deep-security.ts)
- `scanEnvFiles()` — finds .env files, checks permissions with `stat -c '%a'`, detects API keys in content
- `scanGitSecrets()` — checks git remotes for embedded tokens (ghp_, gho_, etc.)
- `runNpmAudit()` — runs `npm audit --production --json`, summarizes by severity
- `checkRedis()` — PING test, CONFIG GET requirepass
- `checkFirewall()` — ufw status, then iptables fallback
- `findWorldWritable()` — find command for world-writable files/dirs, excludes node_modules/.git
- `checkSystemUpdates()` — apt list --upgradable count, security updates count

## Testing
- `npm test`: runs `npx tsx agent/index.ts --dry-run`
- Dry run executes one full check cycle and sends report to Telegram

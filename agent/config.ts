import dotenv from "dotenv";
import path from "node:path";

// Load the app's own .env regardless of the cwd the process was launched from.
dotenv.config({
  path: process.env.GUARDIAN_ENV_FILE || path.resolve(import.meta.dirname, "..", ".env"),
});

export interface ProjectConfig {
  name: string;
  type: "pm2" | "cloudflare" | "system";
  pm2_name?: string;
  port?: number;
  domain?: string;
  service?: string;
}

export interface AIConfig {
  provider: "groq" | "github-models" | "nvidia-nim" | "glm";
  apiKey: string;
  endpoint: string;
  model: string;
}

export interface AppConfig {
  ai: {
    primary: AIConfig;
    deepAnalysis: AIConfig;
    fallback: AIConfig;
  };
  telegram: {
    botToken: string;
    chatId: string;
  };
  email: {
    host: string;
    port: number;
    user: string;
    pass: string;
    to: string;
  };
  search: {
    provider: "brave" | "google" | "searxng";
    apiKey: string;
  };
  cron: {
    quickCheck: string;
    fullCheck: string;
    dailyReport: string;
  };
  thresholds: {
    cpu: { warn: number; crit: number };
    ram: { warn: number; crit: number };
    disk: { warn: number; crit: number };
  };
  projects: ProjectConfig[];
}

function orDefault(value: string | undefined, fallback: string): string {
  return value || fallback;
}

function orInt(value: string | undefined, fallback: number): number {
  const n = value ? parseInt(value, 10) : NaN;
  return isNaN(n) ? fallback : n;
}

function parseAIConfig(
  prefix: string,
  envProvider: string,
  defaultModel: string,
): AIConfig {
  const provider = (process.env[`${prefix}_PROVIDER`] || envProvider) as AIConfig["provider"];
  const endpoints: Record<string, string> = {
    groq: "https://api.groq.com/openai/v1",
    "github-models": "https://models.inference.ai.azure.com",
    "nvidia-nim": "https://integrate.api.nvidia.com/v1",
    glm: "https://api.z.ai/api/paas/v4",
  };
  const keyEnv =
    provider === "groq"
      ? "GROQ_API_KEY"
      : provider === "github-models"
        ? "GITHUB_TOKEN"
        : provider === "nvidia-nim"
          ? "NVIDIA_API_KEY"
          : "ZAI_API_KEY";
  return {
    provider,
    apiKey: process.env[keyEnv] || "",
    endpoint:
      process.env[`${prefix}_ENDPOINT`] || endpoints[provider] || "",
    model: process.env[`${prefix}_MODEL`] || defaultModel,
  };
}

function loadProjects(): ProjectConfig[] {
  const raw = process.env.PROJECTS;
  if (raw) {
    try {
      return JSON.parse(raw);
    } catch {
      console.warn("[config] Invalid PROJECTS JSON, using defaults");
    }
  }
  return [
    { name: "waxbix-tools", type: "pm2", pm2_name: "waxbix-tools", port: 3000, domain: "waxbix-tools.com" },
    { name: "QR", type: "cloudflare", domain: "qr.waxbix.com" },
    { name: "SEO", type: "cloudflare", domain: "seo.waxbix-tools.com" },
    { name: "Link", type: "cloudflare", domain: "link.waxbix-tools.com" },
    { name: "Nginx", type: "system", service: "nginx" },
    { name: "PostgreSQL", type: "system", service: "postgresql" },
    { name: "Redis", type: "system", service: "redis-server" },
  ];
}

export const config: AppConfig = {
  ai: {
    // GLM (z.ai) is the agent's default driver — free tier (glm-4.7-flash).
    primary: parseAIConfig("AI", "glm", "glm-4.7-flash"),
    deepAnalysis: parseAIConfig("DEEP_ANALYSIS", "glm", "glm-4.7-flash"),
    fallback: parseAIConfig("FALLBACK", "glm", "glm-4.7-flash"),
  },
  telegram: {
    botToken: process.env.TELEGRAM_BOT_TOKEN || "",
    chatId: process.env.TELEGRAM_CHAT_ID || "",
  },
  email: {
    host: process.env.SMTP_HOST || "",
    port: orInt(process.env.SMTP_PORT, 587),
    user: process.env.SMTP_USER || "",
    pass: process.env.SMTP_PASS || "",
    to: process.env.EMAIL_TO || "",
  },
  search: {
    provider: (process.env.SEARCH_PROVIDER as "brave" | "google" | "searxng") || "brave",
    apiKey: process.env.BRAVE_API_KEY || "",
  },
  cron: {
    quickCheck: orDefault(process.env.QUICK_CHECK_CRON, "*/5 * * * *"),
    fullCheck: orDefault(process.env.FULL_CHECK_CRON, "0 */6 * * *"),
    dailyReport: orDefault(process.env.DAILY_REPORT_CRON, "0 8 * * *"),
  },
  thresholds: {
    cpu: {
      warn: orInt(process.env.CPU_WARN, 70),
      crit: orInt(process.env.CPU_CRIT, 90),
    },
    ram: {
      warn: orInt(process.env.RAM_WARN, 80),
      crit: orInt(process.env.RAM_CRIT, 93),
    },
    disk: {
      warn: orInt(process.env.DISK_WARN, 80),
      crit: orInt(process.env.DISK_CRIT, 95),
    },
  },
  projects: loadProjects(),
};

export function isConfigured(): string[] {
  const missing: string[] = [];
  const checks: [string, string][] = [
    [`${config.ai.primary.provider.toUpperCase()} (primary AI)`, config.ai.primary.apiKey],
    ["TELEGRAM_BOT_TOKEN", config.telegram.botToken],
    ["TELEGRAM_CHAT_ID", config.telegram.chatId],
  ];
  for (const [name, val] of checks) {
    if (!val) missing.push(name);
  }
  return missing;
}

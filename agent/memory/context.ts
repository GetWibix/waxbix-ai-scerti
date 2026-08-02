import { getRecent, type StoredCheck } from "./store.js";

export function buildContextSummary(): string {
  const recent = getRecent(5);
  if (recent.length === 0) return "لا توجد فحوصات سابقة";

  return recent.map((c, i) =>
    `#${i + 1}: ${c.timestamp} — ${c.status} (${JSON.stringify(c.summary)})`
  ).join("\n");
}

export function getIssueTrend(): "improving" | "stable" | "worsening" {
  const recent = getRecent(5);
  if (recent.length < 3) return "stable";

  const recentCrit = recent.filter((c) => c.status === "critical").length;
  const olderCrit = recent.slice(0, 2).filter((c) => c.status === "critical").length;

  if (recentCrit > olderCrit) return "worsening";
  if (recentCrit < olderCrit) return "improving";
  return "stable";
}

#!/usr/bin/env node
import cron from "node-cron";
import { config, isConfigured } from "./config.js";
import { Orchestrator } from "./orchestrator.js";
import { SkillLoader } from "./skills/loader.js";
import { pushCheck } from "./memory/store.js";

const VERSION = "1.0.1";

async function runFullCheck(orchestrator: Orchestrator): Promise<void> {
  console.log(`[guardian] Full check started at ${new Date().toISOString()}`);
  try {
    const report = await orchestrator.runFullCheck();
    pushCheck({
      timestamp: report.timestamp,
      status: report.status,
      summary: report.summary,
    });
    console.log(`[guardian] Report status: ${report.status}`);
    await orchestrator.sendReport(report);
    console.log("[guardian] Report sent successfully");
  } catch (err) {
    console.error("[guardian] Full check failed:", err);
  }
}

async function runQuickCheck(orchestrator: Orchestrator): Promise<void> {
  console.log(`[guardian] Quick check at ${new Date().toISOString()}`);
  try {
    const report = await orchestrator.runQuickCheck();
    pushCheck({
      timestamp: report.timestamp,
      status: report.status,
      summary: report.summary,
    });
    if (report.status !== "healthy") {
      console.log(
        `[guardian] Issue detected (${report.status}), sending report...`,
      );
      await orchestrator.sendReport(report);
    }
  } catch (err) {
    console.error("[guardian] Quick check failed:", err);
  }
}

async function main(): Promise<void> {
  console.log(`=== waxbix-ai-scerti v${VERSION} ===`);
  console.log(`[guardian] Starting at ${new Date().toISOString()}`);

  const missing = isConfigured();
  if (missing.length > 0) {
    console.warn(`[guardian] Missing config: ${missing.join(", ")}`);
    console.warn(
      "[guardian] Set these in .env file or environment variables",
    );
  }

  const skillLoader = new SkillLoader();
  const skills = skillLoader.loadAll();
  console.log(`[guardian] Loaded ${skills.length} skills:`);
  for (const skill of skills) {
    console.log(`  - ${skill.name}: ${skill.tools.length} tools`);
  }

  const orchestrator = new Orchestrator();

  if (process.argv.includes("--dry-run")) {
    console.log("[guardian] Dry run mode — executing single check...");
    await runFullCheck(orchestrator);
    console.log("[guardian] Dry run complete.");
    process.exit(0);
  }

  const quickCron = config.cron.quickCheck;
  const fullCron = config.cron.fullCheck;
  const dailyCron = config.cron.dailyReport;

  console.log(`[guardian] Quick check cron: ${quickCron}`);
  console.log(`[guardian] Full check cron: ${fullCron}`);
  console.log(`[guardian] Daily report cron: ${dailyCron}`);

  cron.schedule(quickCron, () => runQuickCheck(orchestrator));
  cron.schedule(fullCron, () => runFullCheck(orchestrator));
  cron.schedule(dailyCron, () => runFullCheck(orchestrator));

  console.log("[guardian] Running initial check in 10 seconds...");
  setTimeout(() => runFullCheck(orchestrator), 10000);

  console.log("[guardian] Scheduler running. Press Ctrl+C to stop.");

  const shutdown = () => {
    console.log("\n[guardian] Shutting down...");
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

main().catch((err) => {
  console.error("[guardian] Fatal error:", err);
  process.exit(1);
});

import { config } from "../config.js";
import { LLMProvider, type ChatMessage, type ToolDefinition } from "./provider.js";

export type TaskComplexity = "quick" | "analysis" | "deep" | "report";

export class LLMRouter {
  async route(
    messages: ChatMessage[],
    tools?: ToolDefinition[],
    complexity: TaskComplexity = "quick",
  ) {
    switch (complexity) {
      case "quick": {
        // Primary — fast, for scanning & initial analysis
        const provider = new LLMProvider(config.ai.primary);
        return provider.complete(messages, tools);
      }
      case "analysis": {
        // Deep-analysis provider (higher-quality reasoning); falls back to primary
        if (config.ai.deepAnalysis.apiKey) {
          const provider = new LLMProvider(config.ai.deepAnalysis);
          try {
            return await provider.complete(messages, tools);
          } catch {
            // fall back to the primary provider below
          }
        }
        const fallback = new LLMProvider(config.ai.primary);
        return fallback.complete(messages, tools);
      }
      case "deep": {
        // Last-resort chain: try every configured provider in turn
        const providers = [
          { label: config.ai.primary.provider, cfg: config.ai.primary },
          { label: config.ai.deepAnalysis.provider, cfg: config.ai.deepAnalysis },
          { label: config.ai.fallback.provider, cfg: config.ai.fallback },
        ];
        for (const p of providers) {
          if (!p.cfg.apiKey) continue;
          try {
            const provider = new LLMProvider(p.cfg);
            const result = await provider.complete(messages, tools);
            if (result?.content) return result;
          } catch (err) {
            console.warn(`[router] ${p.label} failed, trying next:`, err instanceof Error ? err.message.slice(0, 80) : String(err));
          }
        }
        throw new Error("All AI providers failed");
      }
      case "report": {
        // Fallback provider for report formatting; falls back to primary
        if (config.ai.fallback.apiKey) {
          const provider = new LLMProvider(config.ai.fallback);
          try {
            return await provider.complete(messages, tools);
          } catch {
            // fall back to the primary provider below
          }
        }
        const fallback = new LLMProvider(config.ai.primary);
        return fallback.complete(messages, tools);
      }
    }
  }

  async structuredJson<T>(
    systemPrompt: string,
    userPrompt: string,
    complexity: TaskComplexity = "quick",
  ): Promise<T> {
    const messages: ChatMessage[] = [
      { role: "system", content: `${systemPrompt}\n\nReturn only valid JSON, no markdown or extra code.` },
      { role: "user", content: userPrompt },
    ];
    const result = await this.route(messages, undefined, complexity);
    const content = result.content || "{}";
    try {
      return JSON.parse(content) as T;
    } catch {
      const jsonMatch = content.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        return JSON.parse(jsonMatch[0]) as T;
      }
      throw new Error(`Failed to parse structured JSON response: ${content.slice(0, 200)}`);
    }
  }
}

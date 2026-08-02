import { config } from "../config.js";
import type { ToolHandler } from "./registry.js";

interface BraveSearchResult {
  title: string;
  url: string;
  snippet: string;
}

interface BraveResponse {
  web?: {
    results: Array<{
      title: string;
      url: string;
      description: string;
    }>;
  };
}

export function createWebSearchTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "web_search",
        description: "Search the internet for up-to-date information: CVEs, best practices, solutions to issues",
        parameters: {
          type: "object",
          properties: {
            query: {
              type: "string",
              description: "Search query",
            },
            count: {
              type: "number",
              description: "Number of results (1-10)",
            },
          },
          required: ["query"],
        },
      },
    },
    async execute(args: Record<string, unknown>) {
      const query = args.query as string;
      const count = Math.min((args.count as number) || 5, 10);

      if (!config.search.apiKey) {
        return { error: "Brave Search API key not configured", results: [] };
      }

      try {
        const response = await fetch(
          `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${count}`,
          {
            headers: {
              "Accept": "application/json",
              "Accept-Encoding": "gzip",
              "X-Subscription-Token": config.search.apiKey,
            },
          },
        );

        if (!response.ok) {
          return { error: `Brave API ${response.status}`, results: [] };
        }

        const data = (await response.json()) as BraveResponse;
        const results: BraveSearchResult[] = (data.web?.results || []).map((r) => ({
          title: r.title,
          url: r.url,
          snippet: r.description,
        }));

        return { results, query, count: results.length };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { error: msg, results: [] };
      }
    },
  };
}

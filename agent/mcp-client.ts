import type { ToolDefinition, ToolCall } from "./llm/provider.js";
import { ToolRegistry } from "./tools/registry.js";
import { createSystemTool } from "./tools/system.js";
import { createServicesTool } from "./tools/services.js";
import { createSecurityTool } from "./tools/security.js";
import { createSSLTool } from "./tools/ssl.js";
import { createLogsTool } from "./tools/logs.js";
import { createTelegramTool } from "./tools/telegram.js";
import { createWebSearchTool } from "./tools/web-search.js";
import { createDiscoverTool } from "./tools/discover.js";
import { createDeepSecurityTool } from "./tools/deep-security.js";
import { createHealthTool } from "./tools/health.js";

export interface MCPResponse {
  results: Array<{
    tool_call_id: string;
    output: unknown;
  }>;
}

export class MCPClient {
  registry: ToolRegistry;

  constructor() {
    this.registry = new ToolRegistry();
    this.registerAll();
  }

  private registerAll(): void {
    this.registry.register(createSystemTool());
    this.registry.register(createServicesTool());
    this.registry.register(createSecurityTool());
    this.registry.register(createSSLTool());
    this.registry.register(createLogsTool());
    this.registry.register(createTelegramTool());
    this.registry.register(createWebSearchTool());
    this.registry.register(createDiscoverTool());
    this.registry.register(createDeepSecurityTool());
    this.registry.register(createHealthTool());
  }

  getTools(): ToolDefinition[] {
    return this.registry.getAllDefinitions();
  }

  async executeToolCalls(toolCalls: ToolCall[]): Promise<MCPResponse> {
    const results = await Promise.all(
      toolCalls.map(async (call) => {
        try {
          const args = JSON.parse(call.function.arguments);
          const output = await this.registry.execute(call.function.name, args);
          return { tool_call_id: call.id, output };
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          return {
            tool_call_id: call.id,
            output: { error: msg },
          };
        }
      }),
    );

    return { results };
  }
}

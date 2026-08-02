import TelegramBot from "node-telegram-bot-api";
import { config } from "../config.js";
import type { ToolHandler } from "./registry.js";

export function createTelegramTool(): ToolHandler {
  return {
    definition: {
      type: "function",
      function: {
        name: "send_telegram",
        description: "Send a Telegram message to the notification channel",
        parameters: {
          type: "object",
          properties: {
            message: {
              type: "string",
              description: "Message text (supports Markdown)",
            },
            parse_mode: {
              type: "string",
              enum: ["MarkdownV2", "HTML"],
              description: "Parse mode (optional)",
            },
          },
          required: ["message"],
        },
      },
    },
    async execute(args: Record<string, unknown>) {
      if (!config.telegram.botToken || !config.telegram.chatId) {
        return { ok: false, error: "Telegram not configured" };
      }

      const bot = new TelegramBot(config.telegram.botToken);
      const raw = args.message as string;
      const parseMode = (args.parse_mode as "MarkdownV2" | "HTML") || "HTML";
      const message = parseMode === "HTML" ? sanitizeHtml(raw) : raw;

      try {
        await bot.sendMessage(config.telegram.chatId, message, {
          parse_mode: parseMode,
          disable_web_page_preview: true,
        });
        return { ok: true };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        return { ok: false, error: msg };
      }
    },
  };
}

// Telegram's HTML parser rejects full documents and non-whitelisted tags.
// Strip anything the model shouldn't leak through so a bad report still sends.
function sanitizeHtml(text: string): string {
  let out = text;
  // Pull the body content out of a wrapped HTML document if the model produced one.
  const bodyMatch = out.match(/<body[^>]*>([\s\S]*)<\/body>/i);
  if (bodyMatch) {
    out = bodyMatch[1];
  }
  // Remove doctype and document/section-level elements entirely.
  out = out.replace(/<!doctype[^>]*>/gi, "");
  out = out.replace(/<\/?(?:html|head|body|meta|link|style|script|iframe|title|![^>]*)[^>]*>/gi, "");
  // Collapse consecutive blank lines.
  out = out.replace(/\n{3,}/g, "\n\n").trim();
  return out;
}

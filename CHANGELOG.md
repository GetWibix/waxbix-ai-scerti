# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.0.1] - 2026-08-03

### Added
- Published to npm as `waxbix-ai-scerti` with global `bin` commands (`waxbix-ai-scerti`, `waxbix-scerti`).
- README quick-start with npm install, direct tarball download, and Docker deploy.

### Fixed
- Skill files (`.skill.md`) are now copied into `dist/` during build so the agent works from an installed npm package.

## [1.0.0] - 2026-08-02

### Added
- Initial public release of the AI-driven VPS guardian agent.
- LLM-driven agentic tool loop (discover, system, services, security, SSL, logs, deep security, health).
- Deterministic baseline fallback when the agent produces no usable results.
- Multi-provider routing via OpenAI-compatible API (Groq primary → GLM/z.ai fallback).
- Smart retry with exponential backoff + jitter for throttling (429/408/5xx).
- Arabic HTML reports delivered to Telegram (normalized/sanitized message body).
- Email (SMTP) reporting channel.
- Structured JSON analysis (`structuredJson`) with resilient parsing.

### Changed
- Lined up provider stack and documentation (`README`, `CLAUDE.md`) to Groq → GLM default.
- Normalized Docker env vars with `agent/config.ts`.
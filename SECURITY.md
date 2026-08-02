# Security Policy

## Reporting a Vulnerability

We take security seriously. Please **do not** open a public GitHub issue for
security vulnerabilities.

Instead, report privately to:

- Email: **info@waxbix.com**
- Please include: affected version, a description of the issue, steps to reproduce, and (if possible) a proof-of-concept.

You can expect:

1. Acknowledgment of receipt within **48 hours**.
2. Written guidance on the severity and next steps.
3. A coordinated disclosure timeline once a fix is available.

## Scope

This project runs as a **guardian agent with system-level access** (reads env files, runs commands, sends reports via Telegram). Please avoid triggering or leaking real credentials when testing. Use isolated/virtualized environments.

## Reporting Guidelines

- Include logs and command outputs, but **scrub any real secrets/API keys** before sending.
- Do not brute-force, DoS, or otherwise abuse any live systems during discovery.
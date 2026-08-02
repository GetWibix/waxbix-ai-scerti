# Security Audit

## Description
Comprehensive security audit: fail2ban attack stats, open ports, Lynis hardening index, failed auth attempts

## Tools
- `check_security()` → { fail2ban, open_ports, lynis }
- `get_logs()` → { auth logs }
- `web_search()` → { CVE lookup }

## Instructions
1. Run check_security to collect fail2ban + open ports + Lynis data
2. Run get_logs to fetch auth logs
3. Analyze results:
   - fail2ban: total banned attempts > 100 in 24h? → 🚨 active attack
   - open ports: unexpected high ports (> 1024 unknown)? → ⚠️
   - Lynis: Hardening Index < 60 → 🚨, < 70 → ⚠️
   - Auth logs: failed password attempts > 10? → 🚨
4. Search the web for CVEs related to open ports and services
5. Provide security recommendations

## Thresholds
- FAIL2BAN: WARN > 50 attempts, CRIT > 100 attempts
- LYNIS: WARN < 70, CRIT < 60
- PORTS: WARN > 10 open ports, CRIT > 20
- AUTH FAILURES: WARN > 5, CRIT > 20

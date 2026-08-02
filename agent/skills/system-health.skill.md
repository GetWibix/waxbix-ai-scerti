# System Health Check

## Description
Comprehensive system health inspection: CPU, RAM, Disk, Uptime, Load Average — compared against configured thresholds

## Tools
- `check_system()` → { cpu: Metric, memory: Metric, disk: Array<DiskMetric>, uptime: UptimeMetric }

## Instructions
1. Collect all system metrics using check_system
2. Compare against thresholds:
   - CPU > 70% → WARN, > 90% → CRIT
   - RAM > 75% → WARN, > 90% → CRIT
   - DISK > 80% → WARN, > 95% → CRIT
3. Classify each metric: ✅ OK | ⚠️ WARN | 🚨 CRITICAL
4. Calculate uptime in days — if < 7 days, flag as recent reboot
5. Check load average — if load > cores × 2 → WARN

## Thresholds
- CPU: WARN > 70%, CRIT > 90%
- RAM: WARN > 75%, CRIT > 90%
- DISK: WARN > 80%, CRIT > 95%
- LOAD: WARN > 2x cores
- UPTIME: WARN < 7 days (recent reboot)

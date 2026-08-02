# SSL Certificate Checker

## Description
Check SSL certificates for all domains — expiry date, remaining days, encryption strength

## Tools
- `check_ssl()` → { certificates: Array<{ domain, days_remaining, status }> }

## Instructions
1. Run check_ssl to collect certificate data for all domains
2. Analyze:
   - Days remaining < 0 → 🚨 expired
   - Days remaining < 14 → ⚠️ expiring soon
   - Days remaining < 30 → ℹ️ needs renewal
3. Identify domains requiring urgent renewal
4. Search the web for SSL best practices

## Thresholds
- EXPIRED: < 0 days
- EXPIRING SOON: < 14 days
- RENEW SOON: < 30 days

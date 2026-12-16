# Threat Model: /explain/snowflake Endpoint

## Overview

The `/explain/snowflake` endpoint provides query execution plan analysis for Snowflake SQL queries. It operates in a sandboxed environment with strict allowlisting and admin authentication.

## Identified Threats & Mitigations

### 1. **Unauthorized Query Execution**

- **Threat**: Malicious actors could attempt to execute arbitrary SQL.
- **Mitigations**:
  - Allowlist-only query names (`explainAllowlist`)
  - Mandatory `X-Admin-Id` header for admin authentication
  - Read-only EXPLAIN ANALYZE in rolled-back transactions

### 2. **Replay Attacks**

- **Threat**: Replayed HMAC-signed requests could bypass authentication.
- **Mitigations**:
  - **10-minute signature TTL** with replay tracking (implemented in `explain_hmac.go`)
  - SHA-256 HMAC verification of request components (timestamp + method + path + body)

### 3. **Timing Attacks**

- **Threat**: Timestamp manipulation to bypass freshness checks.
- **Mitigations**:
  - Server-side timestamp validation against current time
  - 30-second tolerance window (configurable)

### 4. **Denial of Service**

- **Threat**: Long-running queries could exhaust resources.
- **Mitigations**:
  - 30-second statement timeout (`statement_timeout`)
  - Connection pooling with rollback guarantees

### 5. **Data Leakage**

- **Threat**: EXPLAIN plans might expose sensitive metadata.
- **Mitigations**:
  - Redact actual data values in query plans
  - Return only execution statistics (no raw data)

## Security Controls in Place

- HMAC verification middleware with replay protection
- Admin identity validation
- Query allowlisting
- Resource timeouts
- Transaction rollback safety

## Open Risks

- **Key Management**: HMAC key storage requires rotation protocol
- **Logging**: Add audit logs for admin query access

## Approval

> Pending review by Aidan (System Architect)

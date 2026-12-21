# Security & Multi-Tenant Isolation Audit

All findings below are grounded in exact inspected source lines. Severity ratings follow standard risk classification (**CRITICAL**, **HIGH**, **MEDIUM**, **LOW**). No application code was modified in this audit.

---

## 1. Executive Summary

There is a sharp **security divergence** between the two control planes:
- The **active Express control plane (`src/`)** — which handles live preview traffic and holds all newer Enterprise/Phase 11 routes — has **four critical vulnerabilities**, most notably **zero `tenant_users` membership enforcement**, a **hardcoded personal email admin grant**, **first-user auto-admin bootstrap**, and **globally shared `platform_settings` blobs** storing secrets and tenant resources.
- The **parallel Next.js control plane (`apps/web/`)** correctly enforces `tenant_users` scoping and fails closed when `SECRET_ENCRYPTION_KEY` is missing, but still shares the first-user auto-admin risk, global `platform_settings` storage, and `secretRefKey` exposure.

---

## 2. Detailed Findings

### Finding 1 — Hardcoded Personal Email Grants Platform Admin
- **Severity**: **CRITICAL**
- **Location**: `src/server/repositories/platform-repo.ts:79`
- **Evidence**: `params.email.toLowerCase() === 'mosleh.keykhosravi@gmail.com'` unconditionally promotes the matching account to `platform_admin` in the active Express backend.
- **Risk**: Bypasses role provisioning, violates least privilege and auditability, and creates a permanent privilege escalation backdoor if identity verification or email claims are ever misconfigured.
- **Remediation**: Remove the hardcoded email check completely. Replace with explicit environment/CLI-driven bootstrap (see Section 4 below).

### Finding 2 — First-User Auto-Admin Bootstrap
- **Severity**: **CRITICAL**
- **Locations**:
  - `src/server/repositories/platform-repo.ts:78` (`totalUsers === 0`)
  - `apps/web/src/server/modules/users/repository.ts:33` (`const initialRole: UserRole = totalUsers === 0 ? 'platform_admin' : 'data_analyst';`)
- **Risk**: On a fresh database or during race conditions/reset events, the very first user to authenticate automatically receives full `platform_admin` privileges without invitation, token, or operator approval.
- **Remediation**: Default all self-authenticated users to least-privilege (`viewer` or pending approval) and assign the initial `platform_admin` only via an explicit one-time CLI/migration bootstrap script protected by an operator secret.

### Finding 3 — Zero `tenant_users` Enforcement in Active Express API (`src/server/`)
- **Severity**: **CRITICAL**
- **Locations**:
  - `src/db/schema.ts:42-56` defines `tenantUsers`
  - `src/server/` contains **0 imports or queries** referencing `tenantUsers` (verified by `grep -rn "tenantUsers" src/server/` → `NONE FOUND`)
  - Affects `v1-router.ts`, `enterprise-router.ts`, and `phase11-router.ts` (all 99 routes)
- **Reproduction Scenario**: An authenticated user belonging to Tenant A calls `GET /api/v1/connections?tenantId=<TenantB>`, `GET /api/v1/pipelines/:id/graph`, `PATCH /api/v1/connections/:id`, or `GET /api/v1/data-quality/quarantine` with Tenant B's ID and accesses or modifies Tenant B's resources (cross-tenant IDOR).
- **Remediation**: Port the `tenant_users` scope resolver from `apps/web/src/server/modules/users/repository.ts:57-59` into a mandatory Express authorization middleware (`requireTenantScope`). Deny requests lacking explicit membership unless the caller is a verified `platform_admin`. Never trust client-supplied `tenantId` without verifying membership.

### Finding 4 — Global `platform_settings` Blobs Lack Tenant Isolation
- **Severity**: **CRITICAL**
- **Locations**: Both `src/server/repositories/platform-repo.ts` (`platformSettings` table at `src/db/schema.ts:370`) and `apps/web/src/server/modules/governance/store.ts`
- **Affected Keys**: `worker_registry`, `alert_channels`, `alert_channel_secrets`, `data_contracts`, `cdc_streams`, `git_repository_config`, `git_repository_secret`, `promotion_requests`.
- **Risk**: Configurations, webhook URLs, Git tokens, alert secrets, and governance artifacts are stored in a single global key-value table with no `tenantId` column, enabling cross-tenant visibility and overwrite.
- **Remediation**: Migrate tenant-owned governance entities into dedicated tenant-scoped PostgreSQL tables with `tenant_id NOT NULL REFERENCES tenants(id)` and move secrets strictly into `secret_references`. Reserve `platform_settings` solely for genuine platform-wide operator settings restricted to `platform_admin`.

### Finding 5 — Optional `tenantId` Filters & Unscoped Direct Queries
- **Severity**: **HIGH**
- **Locations**:
  - `src/server/repositories/platform-repo.ts` (`listLogs()` takes no `tenantId`; optional `tenantId` across `listConnections`, `listPipelines`, `listExecutions`, `listQualityRules`, `listMetadataAssets`, `listSchemaChanges`, `listAuditLogs`)
  - `src/server/repositories/enterprise-repo.ts` (`getConnectionDependencies`, `listPipelineSchedules`, `listQuarantinedRecords` — loads top 200 across all tenants and filters in JS, `getDataQualityReports`)
  - `src/server/api/phase11-router.ts:163,397,457,469` (direct `db.select()` on `pipelineExecutions`, `benchmarkRuns`, `lineageRecords`, `pluginRegistry` with zero `tenantId` filter)
- **Risk**: Omitting `tenantId` in query params or calling endpoints directly dumps records across every tenant. JS-side filtering after `limit(200)` also causes data starvation for active tenants and hides valid quarantined records.
- **Remediation**: Make `tenantScope: TenantScope` a **required** parameter in every repository method and enforce `inArray(table.tenantId, scope.tenantIds)` in SQL `WHERE` clauses.

### Finding 6 — Missing RBAC Permission Checks on Express GET Routes
- **Severity**: **HIGH**
- **Locations**: `src/server/api/v1-router.ts` and `src/server/api/enterprise-router.ts`
- **Evidence**: Sensitive read endpoints (`/dashboard/summary`, `/tenants`, `/users`, `/connections`, `/metadata`, `/pipelines`, `/pipeline-versions`, `/executions`, `/quality-rules`, `/logs`, `/audit`, `/settings`, `/workers`, `/airflow/dags`, `/alerts/channels`, `/lineage/graph`, `/schema-drift/status`, `/contracts`, `/cdc/streams`, `/git/config`, `/git/export/:pipelineId`, `/promotions`, `/runtime/*`, `/schedules`, `/pipelines/:id/graph`, `/pipelines/:id/schedule`, `/executions/:id/nodes`, `/data-quality/quarantine*`, `/data-quality/reports`) call `requireAuth` without checking `hasPermission(...)`. (`phase11-router.ts` does call `authorize(...)`, though still without tenant scoping.)
- **Risk**: Low-privilege authenticated roles (e.g., viewer/analyst) can read audit logs, platform settings, worker registries, Git configs, and administrative resources.
- **Remediation**: Require explicit permission checks (`requirePermission('connections:read')`, `'audit:read'`, etc.) on every route, with automated route-coverage tests verifying no route is registered without both auth and RBAC middleware.

### Finding 7 — Internal `secretRefKey` Exposed in API Responses
- **Severity**: **HIGH**
- **Locations**:
  - `src/server/repositories/platform-repo.ts:226` (`secretRefKey: row.secretRefKey`)
  - `src/server/repositories/enterprise-repo.ts:190` (`secretRefKey: updated.secretRefKey`)
  - `apps/web/src/server/modules/connections/repository.ts:26`
- **Risk**: Leaks internal vault-style reference identifiers (`vault://tenant/conn/hex`) to browser clients and logs, increasing blast radius if internal key naming or secret store endpoints are queried.
- **Remediation**: Return only `hasSecret: boolean` and `secretUpdatedAt` in all external DTOs; strip `secretRefKey` via explicit column projection.

### Finding 8 — Ephemeral Encryption Key Fallback in Active Express Server
- **Severity**: **HIGH**
- **Location**: `src/server/infrastructure/crypto.ts:7-17`
- **Evidence**: When `SECRET_ENCRYPTION_KEY` is unset, it logs a warning and generates a random in-memory key for the lifetime of the process. By contrast, `apps/web/src/server/security/crypto.ts:19-22` refuses to encrypt or decrypt when unset.
- **Risk**: Any connection secret encrypted without the env var set becomes **permanently unreadable** after a server restart or container redeploy. Additionally, `keyVersion` is hardcoded to `1` with no rotation support.
- **Remediation**: Switch Express `crypto.ts` to fail closed (match `apps/web/src/server/security/crypto.ts`) and add multi-version key rotation (`keyVersion` map + re-encryption command).

### Finding 9 — Orphaned `secret_references` Rows on Delete / Clear
- **Severity**: **MEDIUM**
- **Locations**:
  - `src/server/repositories/platform-repo.ts` (`deleteConnection` does not delete the corresponding `secret_references` row; compare with `apps/web/src/server/modules/connections/repository.ts:141-143`, which does delete it)
  - `src/server/repositories/enterprise-repo.ts:111-127` (`clearPassword: true` leaves stale references)
- **Risk**: Dead encrypted credentials persist indefinitely in PostgreSQL after a user believes they removed a connection or password.
- **Remediation**: Delete orphaned `secret_references` inside the same database transaction as connection deletion or password clearing.

### Finding 10 — SSRF Hardening Gaps on Draft Connection TCP Probe
- **Severity**: **MEDIUM**
- **Locations**: `src/server/infrastructure/connectivity.ts:11-23`, `src/shared/lib/validation.ts:4,20`
- **Evidence**: Checks block `169.254.0.0/16` and private IPv4 regexes, but do not check IPv6 private/link-local ranges (`fc00::/7`, `fe80::/10`, `::ffff:127.0.0.1`) or resolve DNS prior to connecting to defend against DNS rebinding.
- **Remediation**: Resolve hostnames once, validate every resolved IPv4 and IPv6 address against an explicit deny-list (loopback, link-local, RFC1918, ULA, IPv4-mapped IPv6), and connect directly to the validated IP.

### Finding 11 — Worker Bearer Token Omitted When Unconfigured
- **Severity**: **MEDIUM**
- **Location**: `src/server/infrastructure/worker-client.ts`
- **Risk**: If `ETL_WORKER_API_URL` is configured without `ETL_WORKER_API_TOKEN`, requests go out without an `Authorization` header. Relying solely on the worker to reject them leaves misconfigurations silent until runtime failure.
- **Remediation**: Require `ETL_WORKER_API_TOKEN` whenever `ETL_WORKER_API_URL` is set (fail closed on dispatch).

### Finding 12 — Error Sanitization Inconsistency
- **Severity**: **LOW**
- **Location**: `src/server/repositories/enterprise-repo.ts` vs `platform-repo.ts`
- **Risk**: Inconsistent DB error wrapping risks exposing schema/constraint details to API clients if raw driver messages omit the substring `'password'`.
- **Remediation**: Centralize error mapping to return safe error codes and correlation IDs while logging structured diagnostics server-side.

---

## 3. Summary Checklist (15 Requested Security Areas)

| Security Area | Status | Notes |
| :--- | :--- | :--- |
| Token verification | Pass (both backends) | Firebase Admin SDK verifies ID tokens. |
| RBAC on mutations | Partial | Present on most mutations; missing on many Express GET routes. |
| RBAC on reads | Fail (Express) | Missing `hasPermission()` on `v1-router` / `enterprise-router` GETs. |
| Tenant membership (`tenant_users`) | Fail (Express) / Pass (`apps/web`) | Zero `tenantUsers` checks in `src/server/`. |
| Client-supplied `tenantId` trust | Fail (Express) | Express routes trust query/body `tenantId` blindly. |
| IDOR protection (`:id` lookups) | Fail (Express) | Bare numeric `:id` lookups lack tenant ownership checks. |
| Hardcoded admin backdoors | Fail (Express) | Personal email hardcoded at `platform-repo.ts:79`. |
| First-user auto-admin | Fail (both) | `totalUsers === 0` grants `platform_admin` in both backends. |
| Secret encryption at rest | Partial | AES-256-GCM; Express falls back to ephemeral key if env missing. |
| Secret redaction in API | Fail (both) | Passwords redacted, but `secretRefKey` is exposed. |
| Orphaned secret cleanup | Fail (Express) | `apps/web` cleans up on delete; Express does not. |
| Global config secret isolation | Fail (both) | Alert/Git/CDC configs & secrets stored globally in `platform_settings`. |
| SSRF protection on probes | Partial | Blocks `169.254.0.0/16` & IPv4 RFC1918; lacks IPv6 & DNS-rebinding defense. |
| Worker auth enforcement | Partial | Worker enforces token in prod; Express client does not fail closed if unset. |
| Cross-tenant log/quarantine leaks | Fail (Express) | `listLogs()` has no `tenantId`; `listQuarantinedRecords()` filters in JS after global `limit(200)`. |

---

## 4. Recommended Secure Admin Bootstrap Replacement

Replace **both** the hardcoded email (`platform-repo.ts:79`) and `totalUsers === 0` auto-admin with:
1. Default all newly authenticated users to a non-privileged role (`pending` or `viewer`) with **zero tenant access** until explicitly assigned.
2. Provide an idempotent operator CLI script (`scripts/bootstrap-admin.ts`) run manually during deployment with `BOOTSTRAP_ADMIN_EMAIL` (never committed, never evaluated in request handlers) that creates or promotes the initial `platform_admin` and writes an immutable `audit_logs` entry.
3. Require `SECRET_ENCRYPTION_KEY` at process startup in non-preview production mode; refuse to boot rather than generating an ephemeral key.

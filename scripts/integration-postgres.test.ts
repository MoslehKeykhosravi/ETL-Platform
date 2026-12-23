/**
 * Real PostgreSQL 16 integration tests for Meridian's durable queue, competing workers,
 * lease fencing, expiration/dead-lettering, worker provisioning/rotation/revocation,
 * and atomic execution cancellation.
 *
 * Requires a live migrated PostgreSQL 16 database configured via SQL_HOST/SQL_PORT/SQL_DB_NAME/SQL_USER/SQL_PASSWORD.
 * Executed automatically in CI inside the `postgres-migration-integrity` job.
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import { eq, sql } from 'drizzle-orm';
import {
  executionJobs,
  pipelineExecutions,
  pipelines,
  tenants,
  workerIdentities,
} from '../src/db/schema';
import { getAppPool, getDb } from '../apps/web/src/server/database';
import {
  claimNextDurableJob,
  completeDurableJob,
  enqueueDurableJob,
  renewDurableJobLease,
} from '../apps/web/src/server/modules/executions/queue';
import { cancelExecutionRecord } from '../apps/web/src/server/modules/executions/repository';
import {
  provisionWorkerIdentity,
  revokeWorkerIdentity,
  rotateWorkerIdentityToken,
} from '../apps/web/src/server/modules/workers/identities';
import { hashWorkerToken } from '../apps/web/src/server/security/worker-auth';

const HAS_PG = Boolean(process.env['SQL_HOST'] && process.env['SQL_PASSWORD']);

test(
  'PostgreSQL 16 end-to-end: competing workers, lease fencing, dead-letter, worker revocation, and cancellation',
  { skip: !HAS_PG ? 'Set SQL_HOST and SQL_PASSWORD to run live PostgreSQL integration tests.' : false },
  async () => {
    const db = getDb();
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    let tenantId: number | null = null;
    const workerAId = `it-worker-a-${suffix}`;
    const workerBId = `it-worker-b-${suffix}`;

    try {
      // 1. Seed minimal tenant + pipeline + execution.
      const [tenant] = await db
        .insert(tenants)
        .values({
          name: `IT Tenant ${suffix}`,
          code: `IT_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          description: 'Integration test tenant',
          industry: 'testing',
          status: 'active',
        })
        .returning();
      tenantId = tenant.id;

      const [pipeline] = await db
        .insert(pipelines)
        .values({
          tenantId,
          code: `PIPE_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          name: 'IT Pipeline',
          sourceTable: 'dbo.orders',
          destinationTable: 'analytics.orders',
          extractionStrategy: 'full',
          loadStrategy: 'append',
          status: 'published',
        })
        .returning();

      const execCode1 = `exec-it-1-${suffix}`;
      const [exec1] = await db
        .insert(pipelineExecutions)
        .values({
          tenantId,
          pipelineId: pipeline.id,
          executionCode: execCode1,
          status: 'queued',
          currentStage: 'queued',
          triggerUser: 'it-test',
        })
        .returning();

      // 2. Provision two distinct worker identities, rotate A, revoke B later.
      const provA = await provisionWorkerIdentity({
        workerId: workerAId,
        displayName: 'IT Worker A',
        createdBy: 'it-suite',
      });
      const provB = await provisionWorkerIdentity({
        workerId: workerBId,
        displayName: 'IT Worker B',
        createdBy: 'it-suite',
      });
      assert.ok(provA.token.startsWith(`mwrk_${workerAId}_`));
      assert.ok(provB.token.startsWith(`mwrk_${workerBId}_`));

      const rotatedA = await rotateWorkerIdentityToken({ workerId: workerAId });
      assert.notEqual(rotatedA.token, provA.token);
      const [storedA] = await db
        .select()
        .from(workerIdentities)
        .where(eq(workerIdentities.workerId, workerAId))
        .limit(1);
      assert.equal(storedA?.tokenHash, hashWorkerToken(rotatedA.token));
      assert.notEqual(storedA?.tokenHash, hashWorkerToken(provA.token));

      // 3. Competing workers race for a single queued job (FOR UPDATE SKIP LOCKED).
      const job1 = await enqueueDurableJob({
        tenantId,
        executionId: exec1.id,
        executionCode: execCode1,
        payloadJson: { executionCode: execCode1 },
        maxAttempts: 2,
      });
      assert.ok(job1);

      const [claimA, claimB] = await Promise.all([
        claimNextDurableJob(workerAId, 60),
        claimNextDurableJob(workerBId, 60),
      ]);
      const winners = [claimA, claimB].filter(Boolean) as Array<Record<string, unknown>>;
      assert.equal(winners.length, 1, 'Exactly one competing worker may claim the queued job');
      const winner = winners[0];
      const winnerId = String(winner['claimed_by']);
      const loserId = winnerId === workerAId ? workerBId : workerAId;
      const gen1 = Number(winner['lease_generation']);
      const tok1 = String(winner['lease_token']);
      const jobId = Number(winner['id']);
      assert.equal(gen1, 1);

      // 4. Lease fencing: omitted generation & wrong token rejected on heartbeat.
      const hbMissingGen = await renewDurableJobLease({
        jobId,
        workerId: winnerId,
        leaseToken: tok1,
        leaseSeconds: 60,
      });
      assert.equal(hbMissingGen.renewed, false);
      assert.equal(hbMissingGen.reason, 'missing_lease_generation');

      const hbBadTok = await renewDurableJobLease({
        jobId,
        workerId: winnerId,
        leaseToken: 'wrong-token',
        leaseGeneration: gen1,
        leaseSeconds: 60,
      });
      assert.equal(hbBadTok.renewed, false);
      assert.equal(hbBadTok.reason, 'invalid_lease_token');

      const hbOk = await renewDurableJobLease({
        jobId,
        workerId: winnerId,
        leaseToken: tok1,
        leaseGeneration: gen1,
        leaseSeconds: 120,
      });
      assert.equal(hbOk.renewed, true);

      // 5. Force lease expiration -> loser reclaims with gen=2 -> stale winner completion rejected.
      await db.execute(sql`
        UPDATE execution_jobs
        SET lease_expires_at = now() - interval '5 seconds'
        WHERE id = ${jobId}
      `);

      const reclaimed = await claimNextDurableJob(loserId, 60);
      assert.ok(reclaimed);
      assert.equal(Number(reclaimed['id']), jobId);
      assert.equal(String(reclaimed['claimed_by']), loserId);
      assert.equal(Number(reclaimed['lease_generation']), 2);
      assert.equal(Number(reclaimed['attempt_count']), 2);

      const staleComplete = await completeDurableJob({
        jobId,
        workerId: winnerId,
        leaseToken: tok1,
        leaseGeneration: gen1,
        succeeded: true,
      });
      assert.equal(staleComplete.conflict, true);

      // 6. Exhaust retry budget (attempt_count == max_attempts == 2) + expire -> auto dead-letter!
      await db.execute(sql`
        UPDATE execution_jobs
        SET lease_expires_at = now() - interval '5 seconds'
        WHERE id = ${jobId}
      `);
      const nextAfterExhausted = await claimNextDurableJob(winnerId, 60);
      assert.equal(nextAfterExhausted, null);

      const [deadJob] = await db
        .select()
        .from(executionJobs)
        .where(eq(executionJobs.id, jobId))
        .limit(1);
      assert.equal(deadJob?.status, 'dead_letter');
      assert.equal(deadJob?.leaseToken, null);

      const [deadExec] = await db
        .select()
        .from(pipelineExecutions)
        .where(eq(pipelineExecutions.id, exec1.id))
        .limit(1);
      assert.equal(deadExec?.status, 'failed');
      assert.equal(deadExec?.currentStage, 'dead_lettered');

      // 7. Revoke worker B and confirm revoked status persisted.
      const revoked = await revokeWorkerIdentity({ workerId: workerBId });
      assert.equal(revoked.identity.status, 'revoked');

      // 8. Atomic cancellation clears job lease immediately.
      const execCode2 = `exec-it-2-${suffix}`;
      const [exec2] = await db
        .insert(pipelineExecutions)
        .values({
          tenantId,
          pipelineId: pipeline.id,
          executionCode: execCode2,
          status: 'running',
          currentStage: 'loading',
          triggerUser: 'it-test',
        })
        .returning();
      const job2 = await enqueueDurableJob({
        tenantId,
        executionId: exec2.id,
        executionCode: execCode2,
        payloadJson: { executionCode: execCode2 },
      });
      assert.ok(job2);
      const claimed2 = await claimNextDurableJob(workerAId, 120);
      assert.ok(claimed2);

      await cancelExecutionRecord({
        executionId: exec2.id,
        scope: { mode: 'all' },
        actorEmail: 'admin@test.local',
        reason: 'Operator cancelled mid-write',
      });

      const [cancelledJob] = await db
        .select()
        .from(executionJobs)
        .where(eq(executionJobs.id, job2.id))
        .limit(1);
      assert.equal(cancelledJob?.status, 'cancelled');
      assert.equal(cancelledJob?.leaseToken, null);
      assert.equal(cancelledJob?.leaseExpiresAt, null);
    } finally {
      if (tenantId !== null) {
        await db.delete(tenants).where(eq(tenants.id, tenantId));
      }
      await db.delete(workerIdentities).where(eq(workerIdentities.workerId, workerAId));
      await db.delete(workerIdentities).where(eq(workerIdentities.workerId, workerBId));
      await getAppPool().end();
    }
  },
);

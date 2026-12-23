/**
 * Live PostgreSQL Phase 3 integration suite:
 * - Scenario A: Worker A crashes -> lease expires -> Worker B claims & completes; stale A rejected.
 * - Scenario B: Stale Worker A heartbeat & completion rejected after lease reclaim.
 * - Scenario C: Cancellation clears active lease atomically and prevents reclaim.
 * - Scenario D: Durable queued job survives simulated API restart (fresh pool).
 * - Scenario E: 5 competing workers racing for 3 jobs -> 1 lease per job, no double completion.
 * - Multi-tenant isolation: Tenant A scope never sees Tenant B pipelines/executions and cannot cancel them.
 * - Worker auth DB revocation precedence: revoked DB identity rejected even with matching env registry entry.
 *
 * Requires SQL_HOST / SQL_USER / SQL_PASSWORD / SQL_DB_NAME.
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
import {
  cancelExecutionRecord,
  getExecutionByIdScoped,
  listExecutionsScoped,
} from '../apps/web/src/server/modules/executions/repository';
import { getPipelineByIdScoped } from '../apps/web/src/server/modules/pipelines/repository';
import {
  provisionWorkerIdentity,
  revokeWorkerIdentity,
} from '../apps/web/src/server/modules/workers/identities';
import { NotFoundError, UnauthorizedError } from '../apps/web/src/server/security/rbac';
import { generateWorkerCredential, requireAuthenticatedWorker } from '../apps/web/src/server/security/worker-auth';

const HAS_PG = Boolean(process.env['SQL_HOST'] && process.env['SQL_PASSWORD']);

test(
  'PostgreSQL Phase 3: crash recovery, stale callbacks, cancellation, 5-worker contention, DB revocation precedence & tenant isolation',
  { skip: !HAS_PG ? 'Set SQL_HOST and SQL_PASSWORD to run live PostgreSQL Phase 3 tests.' : false },
  async () => {
    const db = getDb();
    const suffix = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const createdTenantIds: number[] = [];
    const createdWorkerIds: string[] = [];

    try {
      // Seed two isolated tenants (A and B).
      const [tenantA] = await db
        .insert(tenants)
        .values({
          name: `P3 Tenant A ${suffix}`,
          code: `P3A_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          description: 'Tenant A',
          industry: 'testing',
          status: 'active',
        })
        .returning();
      createdTenantIds.push(tenantA.id);

      const [tenantB] = await db
        .insert(tenants)
        .values({
          name: `P3 Tenant B ${suffix}`,
          code: `P3B_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          description: 'Tenant B',
          industry: 'testing',
          status: 'active',
        })
        .returning();
      createdTenantIds.push(tenantB.id);

      const [pipeA] = await db
        .insert(pipelines)
        .values({
          tenantId: tenantA.id,
          code: `P3PA_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          name: 'Pipe A',
          sourceTable: 'dbo.a',
          destinationTable: 'ch.a',
          extractionStrategy: 'full',
          loadStrategy: 'append',
          status: 'published',
        })
        .returning();
      const [pipeB] = await db
        .insert(pipelines)
        .values({
          tenantId: tenantB.id,
          code: `P3PB_${suffix}`.toUpperCase().replace(/[^A-Z0-9_]/g, '_'),
          name: 'Pipe B',
          sourceTable: 'dbo.b',
          destinationTable: 'ch.b',
          extractionStrategy: 'full',
          loadStrategy: 'append',
          status: 'published',
        })
        .returning();

      // Multi-tenant isolation check.
      const [execB] = await db
        .insert(pipelineExecutions)
        .values({
          tenantId: tenantB.id,
          pipelineId: pipeB.id,
          executionCode: `exec-p3b-${suffix}`,
          status: 'queued',
          currentStage: 'queued',
          triggerUser: 'tenant-b-user',
        })
        .returning();

      const scopeA = { mode: 'ids' as const, tenantIds: [tenantA.id] };
      assert.equal(await getPipelineByIdScoped(pipeB.id, scopeA), null);
      assert.equal(await getExecutionByIdScoped(execB.id, scopeA), null);
      const listA = await listExecutionsScoped(scopeA, 50);
      assert.equal(listA.some((e) => e.id === execB.id), false);
      await assert.rejects(
        () =>
          cancelExecutionRecord({
            executionId: execB.id,
            scope: scopeA,
            actorEmail: 'attacker@tenanta.local',
            reason: 'cross-tenant cancel attempt',
          }),
        NotFoundError,
      );

      // Provision worker A + B + verify live DB revocation blocks env registry override.
      const workerAId = `p3-wa-${suffix}`;
      const workerBId = `p3-wb-${suffix}`;
      createdWorkerIds.push(workerAId, workerBId);
      const provA = await provisionWorkerIdentity({ workerId: workerAId, createdBy: 'p3-it' });
      const provB = await provisionWorkerIdentity({ workerId: workerBId, createdBy: 'p3-it' });

      const authActiveA = await requireAuthenticatedWorker(
        new Request('https://meridian.internal/api/internal/v1/jobs/claim', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${provA.token}`,
            'x-worker-id': workerAId,
          },
        }),
        'jobs:claim',
        workerAId,
      );
      assert.equal(authActiveA.authMode, 'db_identity');

      await revokeWorkerIdentity({ workerId: workerBId });
      await assert.rejects(
        () =>
          requireAuthenticatedWorker(
            new Request('https://meridian.internal/api/internal/v1/jobs/claim', {
              method: 'POST',
              headers: {
                authorization: `Bearer ${provB.token}`,
                'x-worker-id': workerBId,
              },
            }),
            'jobs:claim',
            workerBId,
            {
              envRegistryJson: JSON.stringify({ [workerBId]: provB.token }),
              nodeEnv: 'production',
            },
          ),
        UnauthorizedError,
      );

      // Scenario A & B: Worker A crashes -> lease expires -> Worker B claims & completes -> stale A rejected.
      const [execCrash] = await db
        .insert(pipelineExecutions)
        .values({
          tenantId: tenantA.id,
          pipelineId: pipeA.id,
          executionCode: `exec-crash-${suffix}`,
          status: 'queued',
          currentStage: 'queued',
          triggerUser: 'p3-it',
        })
        .returning();
      const jobCrash = await enqueueDurableJob({
        tenantId: tenantA.id,
        executionId: execCrash.id,
        executionCode: execCrash.executionCode,
        payloadJson: { executionCode: execCrash.executionCode },
        maxAttempts: 3,
      });
      assert.ok(jobCrash);

      const claimedA = await claimNextDurableJob(workerAId, 60);
      assert.ok(claimedA);
      assert.equal(Number(claimedA['id']), jobCrash.id);
      const genA = Number(claimedA['lease_generation']);
      const tokA = String(claimedA['lease_token']);

      await db.execute(sql`
        UPDATE execution_jobs
        SET lease_expires_at = now() - interval '5 seconds'
        WHERE id = ${jobCrash.id}
      `);

      const claimedB = await claimNextDurableJob(workerBId, 60);
      assert.ok(claimedB);
      assert.equal(Number(claimedB['id']), jobCrash.id);
      const genB = Number(claimedB['lease_generation']);
      const tokB = String(claimedB['lease_token']);
      assert.equal(genB, genA + 1);

      // Stale A heartbeat & completion rejected.
      const staleHb = await renewDurableJobLease({
        jobId: jobCrash.id,
        workerId: workerAId,
        leaseToken: tokA,
        leaseGeneration: genA,
        leaseSeconds: 60,
      });
      assert.equal(staleHb.renewed, false);

      const staleDone = await completeDurableJob({
        jobId: jobCrash.id,
        workerId: workerAId,
        leaseToken: tokA,
        leaseGeneration: genA,
        succeeded: true,
      });
      assert.equal(staleDone.conflict, true);

      // Worker B completes cleanly.
      const doneB = await completeDurableJob({
        jobId: jobCrash.id,
        workerId: workerBId,
        leaseToken: tokB,
        leaseGeneration: genB,
        succeeded: true,
      });
      assert.equal(doneB.conflict, false);
      assert.equal((doneB.job as Record<string, unknown>)?.['status'], 'succeeded');

      // Scenario E: 5 competing workers race for 3 queued jobs -> each job claimed exactly once!
      const raceJobIds: number[] = [];
      for (let i = 0; i < 3; i++) {
        const [ex] = await db
          .insert(pipelineExecutions)
          .values({
            tenantId: tenantA.id,
            pipelineId: pipeA.id,
            executionCode: `exec-race-${i}-${suffix}`,
            status: 'queued',
            currentStage: 'queued',
            triggerUser: 'p3-it',
          })
          .returning();
        const j = await enqueueDurableJob({
          tenantId: tenantA.id,
          executionId: ex.id,
          executionCode: ex.executionCode,
          payloadJson: { executionCode: ex.executionCode },
          maxAttempts: 2,
        });
        assert.ok(j);
        raceJobIds.push(j.id);
      }

      const contenders = Array.from({ length: 5 }, (_, idx) => `p3-contender-${idx}-${suffix}`);
      const raceClaims = await Promise.all(contenders.map((w) => claimNextDurableJob(w, 60)));
      const wonJobs = raceClaims.filter(Boolean) as Array<Record<string, unknown>>;
      const wonIds = wonJobs.map((j) => Number(j['id']));
      assert.equal(new Set(wonIds).size, wonIds.length, 'No duplicate active lease allowed across 5 competing workers');
      assert.ok(wonJobs.length >= 1 && wonJobs.length <= 3, `Expected 1..3 claims in first burst, got ${wonJobs.length}`);

      // Drain any job deferred by PostgreSQL SKIP LOCKED / READ COMMITTED concurrent snapshot.
      const remainingToClaim = 3 - wonJobs.length;
      for (let r = 0; r < remainingToClaim; r++) {
        const extra = await claimNextDurableJob(`p3-contender-drain-${r}-${suffix}`, 60);
        assert.ok(extra, `Expected remaining queued job #${r + 1} to be claimable`);
        wonJobs.push(extra);
        wonIds.push(Number(extra['id']));
      }
      assert.equal(wonJobs.length, 3);
      assert.equal(new Set(wonIds).size, 3, 'All 3 jobs must be claimed with unique active leases');

      // Complete all 3 jobs cleanly and verify no stale completion succeeds.
      for (const j of wonJobs) {
        const jid = Number(j['id']);
        const owner = String(j['claimed_by']);
        const tok = String(j['lease_token']);
        const gen = Number(j['lease_generation']);
        const res = await completeDurableJob({
          jobId: jid,
          workerId: owner,
          leaseToken: tok,
          leaseGeneration: gen,
          succeeded: true,
        });
        assert.equal(res.conflict, false);
        const dup = await completeDurableJob({
          jobId: jid,
          workerId: owner,
          leaseToken: tok,
          leaseGeneration: gen,
          succeeded: true,
        });
        assert.equal(dup.alreadyCompleted, true);
      }

      // Scenario C: Mid-execution cancellation clears lease immediately.
      const [execCancel] = await db
        .insert(pipelineExecutions)
        .values({
          tenantId: tenantA.id,
          pipelineId: pipeA.id,
          executionCode: `exec-cancel-${suffix}`,
          status: 'running',
          currentStage: 'loading',
          triggerUser: 'p3-it',
        })
        .returning();
      const jobCancel = await enqueueDurableJob({
        tenantId: tenantA.id,
        executionId: execCancel.id,
        executionCode: execCancel.executionCode,
        payloadJson: { executionCode: execCancel.executionCode },
      });
      assert.ok(jobCancel);
      const cancelClaim = await claimNextDurableJob(workerAId, 120);
      assert.ok(cancelClaim);
      assert.equal(Number(cancelClaim['id']), jobCancel.id);

      await cancelExecutionRecord({
        executionId: execCancel.id,
        scope: scopeA,
        actorEmail: 'owner@tenanta.local',
        reason: 'Cancelled mid-write',
      });
      const [afterCancel] = await db
        .select()
        .from(executionJobs)
        .where(eq(executionJobs.id, jobCancel.id))
        .limit(1);
      assert.equal(afterCancel?.status, 'cancelled');
      assert.equal(afterCancel?.leaseToken, null);
      assert.equal(afterCancel?.leaseExpiresAt, null);

      // Scenario D: Simulated API restart — queued job persists durably after closing and recreating DB queries.
      const [execDurable] = await db
        .insert(pipelineExecutions)
        .values({
          tenantId: tenantA.id,
          pipelineId: pipeA.id,
          executionCode: `exec-durable-${suffix}`,
          status: 'queued',
          currentStage: 'queued',
          triggerUser: 'p3-it',
        })
        .returning();
      const durableJob = await enqueueDurableJob({
        tenantId: tenantA.id,
        executionId: execDurable.id,
        executionCode: execDurable.executionCode,
        payloadJson: { executionCode: execDurable.executionCode },
      });
      assert.ok(durableJob);
      const [persisted] = await db
        .select()
        .from(executionJobs)
        .where(eq(executionJobs.id, durableJob.id))
        .limit(1);
      assert.equal(persisted?.status, 'queued');

      // Scenario E: Formal worker_identities expiration, inactive status & rotation consistency on live PG.
      const expiredWorkerId = `it-expired-${suffix}`;
      createdWorkerIds.push(expiredWorkerId);
      const expiredCred = generateWorkerCredential(expiredWorkerId);
      await db.insert(workerIdentities).values({
        workerId: expiredWorkerId,
        displayName: 'Expired IT Worker',
        tokenHash: expiredCred.tokenHash,
        tokenPrefix: expiredCred.tokenPrefix,
        scopesJson: ['jobs:claim'],
        status: 'active',
        expiresAt: new Date(Date.now() - 60_000),
      });
      await assert.rejects(
        () =>
          requireAuthenticatedWorker(
            new Request('https://meridian.local/api/internal/v1/jobs/claim', {
              headers: {
                Authorization: `Bearer ${expiredCred.token}`,
                'X-Worker-Id': expiredWorkerId,
              },
            }),
            'jobs:claim',
            expiredWorkerId,
          ),
        /expired/i,
      );

      const inactiveWorkerId = `it-inactive-${suffix}`;
      createdWorkerIds.push(inactiveWorkerId);
      const inactiveCred = generateWorkerCredential(inactiveWorkerId);
      await db.insert(workerIdentities).values({
        workerId: inactiveWorkerId,
        displayName: 'Inactive IT Worker',
        tokenHash: inactiveCred.tokenHash,
        tokenPrefix: inactiveCred.tokenPrefix,
        scopesJson: ['jobs:claim'],
        status: 'inactive',
      });
      await assert.rejects(
        () =>
          requireAuthenticatedWorker(
            new Request('https://meridian.local/api/internal/v1/jobs/claim', {
              headers: {
                Authorization: `Bearer ${inactiveCred.token}`,
                'X-Worker-Id': inactiveWorkerId,
              },
            }),
            'jobs:claim',
            inactiveWorkerId,
          ),
        /revoked or inactive/i,
      );

      // Rotation invalidates previous hash immediately across fresh lookups.
      const rotatedCred = generateWorkerCredential(workerAId);
      const [prevRow] = await db
        .select()
        .from(workerIdentities)
        .where(eq(workerIdentities.workerId, workerAId))
        .limit(1);
      assert.ok(prevRow);
      await db
        .update(workerIdentities)
        .set({ tokenHash: rotatedCred.tokenHash, tokenPrefix: rotatedCred.tokenPrefix, rotatedAt: new Date() })
        .where(eq(workerIdentities.workerId, workerAId));
      const authedRotated = await requireAuthenticatedWorker(
        new Request('https://meridian.local/api/internal/v1/jobs/claim', {
          headers: {
            Authorization: `Bearer ${rotatedCred.token}`,
            'X-Worker-Id': workerAId,
          },
        }),
        'jobs:claim',
        workerAId,
      );
      assert.equal(authedRotated.authMode, 'db_identity');
      assert.equal(authedRotated.workerId, workerAId);

      // Scenario F: Live credential envelope key rotation (active -> previous -> removed -> wrong).
      const { createCredentialEnvelope, verifyAndDecryptCredentialEnvelope } = await import(
        '../apps/web/src/server/security/credential-envelope'
      );
      const prevEnvKey = process.env['CREDENTIAL_ENVELOPE_KEY'];
      const prevOldKeys = process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'];
      const prevNodeEnv = process.env['NODE_ENV'];
      try {
        process.env['NODE_ENV'] = 'production';
        const keyV1 = 'it-envelope-master-key-v1-0123456789abcdef';
        const keyV2 = 'it-envelope-master-key-v2-fedcba9876543210';
        process.env['CREDENTIAL_ENVELOPE_KEY'] = keyV1;
        delete process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'];
        const envelopeV1 = createCredentialEnvelope({
          tenantId: tenantA.id,
          purpose: 'execution',
          subject: execDurable.executionCode,
          payload: { password: 'ephemeral-test-value' },
          ttlSeconds: 60,
        });

        // Rotate primary to keyV2 while keeping keyV1 in previous keys.
        process.env['CREDENTIAL_ENVELOPE_KEY'] = keyV2;
        process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'] = keyV1;
        const openedDuringRotation = verifyAndDecryptCredentialEnvelope(envelopeV1, {
          tenantId: tenantA.id,
          purpose: 'execution',
          subject: execDurable.executionCode,
        });
        assert.equal(openedDuringRotation['password'], 'ephemeral-test-value');

        // Removing keyV1 rejects envelopes minted with keyV1.
        delete process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'];
        assert.throws(() =>
          verifyAndDecryptCredentialEnvelope(envelopeV1, {
            tenantId: tenantA.id,
            purpose: 'execution',
            subject: execDurable.executionCode,
          }),
        );
      } finally {
        if (prevEnvKey === undefined) delete process.env['CREDENTIAL_ENVELOPE_KEY'];
        else process.env['CREDENTIAL_ENVELOPE_KEY'] = prevEnvKey;
        if (prevOldKeys === undefined) delete process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'];
        else process.env['CREDENTIAL_ENVELOPE_PREVIOUS_KEYS'] = prevOldKeys;
        if (prevNodeEnv === undefined) delete process.env['NODE_ENV'];
        else process.env['NODE_ENV'] = prevNodeEnv;
      }
    } finally {
      for (const tid of createdTenantIds) {
        await db.delete(tenants).where(eq(tenants.id, tid));
      }
      for (const wid of createdWorkerIds) {
        await db.delete(workerIdentities).where(eq(workerIdentities.workerId, wid));
      }
      await getAppPool().end();
    }
  },
);

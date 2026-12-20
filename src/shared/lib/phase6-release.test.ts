import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildPipelineGitManifest,
  canApprovePromotion,
  classifyCdcLag,
  compareLsn,
  maskGitToken,
  validateGitRepositoryConfig,
  validatePromotionRequest,
} from './phase6-release.ts';

describe('phase6-release', () => {
  it('compares PostgreSQL and hex LSN values accurately', () => {
    assert.equal(compareLsn('0/16B3748', '0/16B3750'), -1);
    assert.equal(compareLsn('1/00000001', '0/FFFFFFFF'), 1);
    assert.equal(compareLsn('0x000A', '0x000A'), 0);
    assert.throws(() => compareLsn('0/10', '0x10'));
  });

  it('classifies CDC lag health honestly', () => {
    assert.equal(classifyCdcLag(12, true), 'healthy');
    assert.equal(classifyCdcLag(120, true), 'warning');
    assert.equal(classifyCdcLag(600, true), 'critical');
    assert.equal(classifyCdcLag(null, true), 'not_configured');
    assert.equal(classifyCdcLag(5, false), 'not_configured');
  });

  it('validates Git repository config and blocks SSRF, HTTP, embedded creds, and traversal', () => {
    const ok = validateGitRepositoryConfig({
      repoUrl: 'https://github.com/meridian-org/dataops-pipelines/',
      branch: 'main',
      rootPath: '/pipelines/prod/',
    });
    assert.equal(ok.valid, true);
    if (ok.valid) {
      assert.equal(ok.normalized.repoUrl, 'https://github.com/meridian-org/dataops-pipelines');
      assert.equal(ok.normalized.rootPath, 'pipelines/prod');
    }

    assert.equal(
      validateGitRepositoryConfig({ repoUrl: 'http://github.com/a/b', branch: 'main', rootPath: 'pipelines' }).valid,
      false,
    );
    assert.equal(
      validateGitRepositoryConfig({ repoUrl: 'https://127.0.0.1/a/b', branch: 'main', rootPath: 'pipelines' }).valid,
      false,
    );
    assert.equal(
      validateGitRepositoryConfig({ repoUrl: 'https://user:pass@github.com/a/b', branch: 'main', rootPath: 'pipelines' }).valid,
      false,
    );
    assert.equal(
      validateGitRepositoryConfig({ repoUrl: 'https://github.com/a/b', branch: 'main', rootPath: '../secrets' }).valid,
      false,
    );
    assert.equal(
      validateGitRepositoryConfig({ repoUrl: 'https://github.com/a/b', branch: 'bad..branch', rootPath: 'pipelines' }).valid,
      false,
    );
  });

  it('masks Git tokens and strips sensitive keys from exported manifests', () => {
    assert.equal(maskGitToken('ghp_1234567890abcdef'), 'ghp_••••cdef');
    assert.equal(maskGitToken('short'), '••••••••');
    assert.equal(maskGitToken(''), null);

    const exported = buildPipelineGitManifest(
      {
        name: 'Clinical Trial Batches',
        environment: 'staging',
        extractionMode: 'cdc',
        targetTable: 'analytics.clinical_batches',
        configJson: { batchSize: 1000, apiToken: 'super-secret', nested: { dbPassword: 'hidden' } },
      },
      4,
      'etl/specs',
    );
    assert.equal(exported.filePath, 'etl/specs/clinical_trial_batches.v4.json');
    assert.ok(!exported.content.includes('super-secret'));
    assert.ok(!exported.content.includes('hidden'));
    assert.ok(exported.content.includes('[REDACTED_SECRET_REF]'));
    assert.equal(exported.checksum.length, 16);
  });

  it('enforces sequential promotion stages and production separation of duties', () => {
    assert.equal(validatePromotionRequest('development', 'test').valid, true);
    assert.equal(validatePromotionRequest('staging', 'production').valid, true);
    assert.equal(validatePromotionRequest('development', 'production').valid, false);
    assert.equal(validatePromotionRequest('production', 'staging').valid, false);
    assert.equal(validatePromotionRequest('staging', 'staging').valid, false);

    assert.equal(
      canApprovePromotion({
        requesterEmail: 'alice@meridian.io',
        approverEmail: 'alice@meridian.io',
        targetEnv: 'staging',
      }).allowed,
      true,
    );
    assert.equal(
      canApprovePromotion({
        requesterEmail: 'alice@meridian.io',
        approverEmail: 'alice@meridian.io',
        targetEnv: 'production',
      }).allowed,
      false,
    );
    assert.equal(
      canApprovePromotion({
        requesterEmail: 'alice@meridian.io',
        approverEmail: 'bob@meridian.io',
        targetEnv: 'production',
      }).allowed,
      true,
    );
  });
});

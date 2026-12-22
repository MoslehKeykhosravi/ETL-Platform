import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

interface JournalEntry {
  idx: number;
  version: string;
  when: number;
  tag: string;
  breakpoints?: boolean;
}

interface JournalFile {
  version: string;
  dialect: string;
  entries: JournalEntry[];
}

const ROOT = process.cwd();
const DRIZZLE_DIR = path.join(ROOT, 'drizzle');
const SCHEMA_FILE = path.join(ROOT, 'src', 'db', 'schema.ts');
const JOURNAL_FILE = path.join(DRIZZLE_DIR, 'meta', '_journal.json');

function extractSchemaTables(schemaSource: string): string[] {
  const regex = /pgTable\(\s*['"]([a-zA-Z0-9_]+)['"]/g;
  const tables: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(schemaSource)) !== null) {
    if (match[1]) tables.push(match[1]);
  }
  return Array.from(new Set(tables)).sort();
}

function extractMigrationTables(sqlText: string): string[] {
  const regex = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:public\.)?["']?([a-zA-Z0-9_]+)["']?/gi;
  const tables: string[] = [];
  let match: RegExpExecArray | null;
  while ((match = regex.exec(sqlText)) !== null) {
    if (match[1]) tables.push(match[1].toLowerCase());
  }
  return tables;
}

function main() {
  const strictJournal = process.argv.includes('--strict-journal');
  const sqlFiles = fs
    .readdirSync(DRIZZLE_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();

  const errors: string[] = [];
  const warnings: string[] = [];

  if (sqlFiles.length === 0) {
    errors.push('No SQL migration files found in drizzle/.');
  }

  // 1. Validate sequential prefixes (0000, 0001, ...)
  const seenPrefixes = new Set<string>();
  const allMigrationTables = new Set<string>();
  const manifests: Array<{ file: string; sha256: string; tables: number }> = [];

  sqlFiles.forEach((file, idx) => {
    const match = /^(\d{4})_[a-z0-9_]+\.sql$/i.exec(file);
    if (!match) {
      errors.push(`Invalid migration filename format: "${file}" (expected NNNN_description.sql).`);
      return;
    }
    const prefix = match[1]!;
    if (seenPrefixes.has(prefix)) {
      errors.push(`Duplicate migration prefix "${prefix}" found in "${file}".`);
    }
    seenPrefixes.add(prefix);

    const expectedPrefix = String(idx).padStart(4, '0');
    if (prefix !== expectedPrefix) {
      errors.push(`Out-of-sequence migration "${file}" (expected prefix ${expectedPrefix}).`);
    }

    const fullPath = path.join(DRIZZLE_DIR, file);
    const content = fs.readFileSync(fullPath, 'utf8');
    const sha256 = crypto.createHash('sha256').update(content, 'utf8').digest('hex').slice(0, 16);

    // 2. Reject destructive SQL in additive migrations (0001+)
    if (idx > 0) {
      const stripped = content.replace(/--.*$/gm, '');
      if (/\bDROP\s+TABLE\b|\bTRUNCATE\s+(?:TABLE\s+)?/i.test(stripped)) {
        errors.push(`Destructive SQL (DROP TABLE / TRUNCATE) detected in additive migration "${file}".`);
      }
    }

    const tables = extractMigrationTables(content);
    for (const t of tables) allMigrationTables.add(t);
    manifests.push({ file, sha256, tables: tables.length });
  });

  // 3. Verify journal alignment
  if (!fs.existsSync(JOURNAL_FILE)) {
    errors.push('Missing drizzle/meta/_journal.json.');
  } else {
    const journal = JSON.parse(fs.readFileSync(JOURNAL_FILE, 'utf8')) as JournalFile;
    const registeredTags = new Set(journal.entries.map((e) => e.tag));
    const unregistered = sqlFiles
      .map((f) => f.replace(/\.sql$/, ''))
      .filter((tag) => !registeredTags.has(tag));

    if (unregistered.length > 0) {
      const msg =
        `drizzle/meta/_journal.json is missing ${unregistered.length} migration(s): ${unregistered.join(', ')}. ` +
        `Do NOT run 'drizzle-kit migrate' alone expecting these to apply; use 'npx tsx scripts/apply-migrations.ts' ` +
        `or reconcile snapshots per docs/database/MIGRATION_RECOVERY.md.`;
      if (strictJournal) {
        errors.push(msg);
      } else {
        warnings.push(msg);
      }
    }
  }

  // 4. Verify 100% table parity with canonical src/db/schema.ts
  const schemaSource = fs.readFileSync(SCHEMA_FILE, 'utf8');
  const schemaTables = extractSchemaTables(schemaSource);
  const missingInMigrations = schemaTables.filter((t) => !allMigrationTables.has(t.toLowerCase()));
  const extraInMigrations = Array.from(allMigrationTables)
    .filter((t) => !schemaTables.map((s) => s.toLowerCase()).includes(t))
    .sort();

  if (missingInMigrations.length > 0) {
    errors.push(`Tables in src/db/schema.ts missing from drizzle/*.sql: ${missingInMigrations.join(', ')}`);
  }
  if (extraInMigrations.length > 0) {
    warnings.push(`Tables in drizzle/*.sql not present in src/db/schema.ts: ${extraInMigrations.join(', ')}`);
  }

  console.log('=== Meridian Migration Integrity Check ===');
  for (const m of manifests) {
    console.log(`  [sql] ${m.file} (sha256:${m.sha256}..., CREATE TABLE: ${m.tables})`);
  }
  console.log(`  Schema tables: ${schemaTables.length} | Migration tables: ${allMigrationTables.size}`);

  for (const w of warnings) {
    console.warn(`  [WARN] ${w}`);
  }
  if (errors.length > 0) {
    for (const e of errors) {
      console.error(`  [FAIL] ${e}`);
    }
    process.exit(1);
  }
  console.log('  [PASS] Migration sequence, additive safety, and schema table parity verified.');
}

main();

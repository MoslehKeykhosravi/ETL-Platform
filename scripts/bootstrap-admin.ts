import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { auditLogs, users } from '../src/db/schema.ts';

/**
 * Explicit operator-driven initial `platform_admin` bootstrap script.
 * Replaces hardcoded email grants and first-user auto-admin elevation.
 *
 * Usage:
 *   BOOTSTRAP_ADMIN_EMAIL="admin@example.com" npx tsx scripts/bootstrap-admin.ts
 */
async function main() {
  const email = process.env['BOOTSTRAP_ADMIN_EMAIL']?.trim().toLowerCase();
  if (!email || !email.includes('@')) {
    console.error('Error: Set BOOTSTRAP_ADMIN_EMAIL to a valid user email address.');
    process.exit(1);
  }

  const [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);
  if (!existing) {
    console.error(
      `Error: User "${email}" has not signed in yet. Have the user authenticate once via Firebase Auth, then re-run this script.`,
    );
    process.exit(1);
  }

  const [updated] = await db
    .update(users)
    .set({ role: 'platform_admin', status: 'active' })
    .where(eq(users.id, existing.id))
    .returning({ id: users.id, email: users.email, role: users.role });

  await db.insert(auditLogs).values({
    tenantId: null,
    actorEmail: 'cli:bootstrap-admin',
    action: 'user.bootstrap_platform_admin',
    resourceType: 'user',
    resourceId: String(existing.id),
    summary: `Granted initial platform_admin role to ${existing.email} via operator CLI.`,
  });

  console.log(`Promoted user #${updated?.id} (${updated?.email}) to role "${updated?.role}".`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Bootstrap failed:', err instanceof Error ? err.message : 'unknown');
  process.exit(1);
});

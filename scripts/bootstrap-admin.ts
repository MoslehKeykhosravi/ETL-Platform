import 'dotenv/config';
import { eq } from 'drizzle-orm';
import { db } from '../src/db/index.ts';
import { auditLogs, users } from '../src/db/schema.ts';
import { adminAuth } from '../src/lib/firebase-admin.ts';

/**
 * Explicit operator-driven initial `platform_admin` bootstrap script.
 * Safe to execute multiple times. Never auto-promotes first users and never
 * stores plaintext passwords in PostgreSQL.
 *
 * Usage:
 *   BOOTSTRAP_ADMIN_EMAIL="admin@example.com" npx tsx scripts/bootstrap-admin.ts
 *   # Optional initial Auth user creation (when IAM permits Firebase Admin writes):
 *   BOOTSTRAP_ADMIN_EMAIL="admin@example.com" BOOTSTRAP_ADMIN_PASSWORD="..." npx tsx scripts/bootstrap-admin.ts
 */
async function main() {
  const email = process.env['BOOTSTRAP_ADMIN_EMAIL']?.trim().toLowerCase();
  const initialPassword = process.env['BOOTSTRAP_ADMIN_PASSWORD'];

  if (!email || !email.includes('@')) {
    console.error('Error: Set BOOTSTRAP_ADMIN_EMAIL to a valid user email address.');
    process.exit(1);
  }

  let [existing] = await db.select().from(users).where(eq(users.email, email)).limit(1);

  if (!existing && initialPassword) {
    if (initialPassword.length < 12) {
      console.error('Error: BOOTSTRAP_ADMIN_PASSWORD must be at least 12 characters.');
      process.exit(1);
    }
    try {
      let fbUser;
      try {
        fbUser = await adminAuth.getUserByEmail(email);
      } catch {
        fbUser = await adminAuth.createUser({
          email,
          password: initialPassword,
          displayName: 'Platform Administrator',
          emailVerified: true,
        });
      }
      const [created] = await db
        .insert(users)
        .values({
          uid: fbUser.uid,
          email,
          displayName: fbUser.displayName ?? 'Platform Administrator',
          role: 'platform_admin',
          status: 'active',
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: { email, role: 'platform_admin', status: 'active' },
        })
        .returning();
      existing = created;
    } catch (err) {
      console.error(
        'Error: Could not provision Firebase Auth account via Admin SDK:',
        err instanceof Error ? err.message : 'unknown',
      );
      console.error(
        'Create the user in Firebase Authentication Console, sign in once, then re-run with BOOTSTRAP_ADMIN_EMAIL only.',
      );
      process.exit(1);
    }
  }

  if (!existing) {
    console.error(
      `Error: User "${email}" has not signed in yet. Have the user authenticate once via Firebase Auth (or pass BOOTSTRAP_ADMIN_PASSWORD where IAM allows), then re-run this script.`,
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
    summary: `Granted/verified platform_admin role for ${existing.email} via operator CLI.`,
  });

  console.log(`User #${updated?.id} (${updated?.email}) has role "${updated?.role}" and status "active".`);
  process.exit(0);
}

main().catch((err) => {
  console.error('Bootstrap failed:', err instanceof Error ? err.message : 'unknown');
  process.exit(1);
});

import { OverviewContent } from '@/widgets/overview/OverviewContent';
import { AppShell } from '@/widgets/shell/AppShell';

export const dynamic = 'force-dynamic';

/**
 * Serves HTTP 200 directly at `/` with the foundational App Router shell
 * and live Phase 1B readiness overview (no 307 redirect required).
 */
export default function HomePage() {
  return (
    <AppShell>
      <OverviewContent />
    </AppShell>
  );
}

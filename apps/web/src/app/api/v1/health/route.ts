import { NextResponse } from 'next/server';
import { buildHealthReport } from '@/server/infrastructure/health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public non-sensitive health endpoint matching the legacy Express `/api/v1/health` contract.
 * Business logic resides in `@/server/infrastructure/health`.
 */
export async function GET() {
  const report = buildHealthReport();
  return NextResponse.json(report, { status: 200 });
}

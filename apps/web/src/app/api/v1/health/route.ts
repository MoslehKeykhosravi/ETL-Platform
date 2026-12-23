import { NextResponse } from 'next/server';
import { buildLiveHealthReport } from '@/server/infrastructure/health';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * Public non-sensitive health endpoint matching the legacy Express `/api/v1/health` contract.
 * Business logic resides in `@/server/infrastructure/health`.
 */
export async function GET() {
  const { report, httpStatus } = await buildLiveHealthReport();
  return NextResponse.json(report, { status: httpStatus });
}

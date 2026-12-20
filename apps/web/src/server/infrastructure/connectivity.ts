import net from 'node:net';
import { isAllowedConnectionHost } from '@legacy/shared/lib/validation';

export interface ConnectivityResult {
  reachable: boolean;
  status: 'healthy' | 'warning' | 'error';
  latencyMs: number | null;
  message: string;
}

const PRIVATE_IP_PATTERNS = [
  /^127\./,
  /^10\./,
  /^192\.168\./,
  /^172\.(1[6-9]|2\d|3[0-1])\./,
  /^169\.254\./,
  /^0\./,
  /^::1$/,
  /^fe80:/i,
  /^fc00:/i,
  /^fd[0-9a-f]{2}:/i,
];

export function isBlockedOutboundAddress(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (lower === 'localhost' || lower === 'metadata.google.internal') {
    return true;
  }
  return PRIVATE_IP_PATTERNS.some((pattern) => pattern.test(lower));
}

export async function probeTcpConnection(
  host: string,
  port: number,
  timeoutMs = 3500,
): Promise<ConnectivityResult> {
  const hostCheck = isAllowedConnectionHost(host);
  if (!hostCheck.valid) {
    return {
      reachable: false,
      status: 'error',
      latencyMs: null,
      message: hostCheck.reason ?? 'Invalid target host.',
    };
  }
  if (isBlockedOutboundAddress(host)) {
    return {
      reachable: false,
      status: 'warning',
      latencyMs: null,
      message:
        'Private/loopback hosts cannot be probed directly from the control plane container. Use a deployed Python Data Plane worker inside your private VPC.',
    };
  }

  const startedAt = Date.now();
  return new Promise<ConnectivityResult>((resolve) => {
    const socket = new net.Socket();
    let settled = false;

    const finalize = (result: ConnectivityResult) => {
      if (settled) return;
      settled = true;
      socket.destroy();
      resolve(result);
    };

    socket.setTimeout(timeoutMs);

    socket.on('connect', () => {
      const latencyMs = Date.now() - startedAt;
      finalize({
        reachable: true,
        status: 'healthy',
        latencyMs,
        message: `TCP handshake succeeded in ${latencyMs}ms (driver auth verified by Python worker).`,
      });
    });

    socket.on('timeout', () => {
      finalize({
        reachable: false,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        message: `Connection timed out after ${timeoutMs}ms.`,
      });
    });

    socket.on('error', (err) => {
      finalize({
        reachable: false,
        status: 'error',
        latencyMs: Date.now() - startedAt,
        message: `TCP probe failed: ${err.message}`,
      });
    });

    socket.connect(port, host.trim());
  });
}

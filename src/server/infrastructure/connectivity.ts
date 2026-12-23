import dns from 'node:dns/promises';
import net from 'node:net';
import { isAllowedConnectionHost } from '../../shared/lib/validation.ts';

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
  /^::$/,
  /^fe80:/i,
  /^fc00:/i,
  /^fd[0-9a-f]{2}:/i,
  /^::ffff:(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.|169\.254\.|0\.)/i,
];

export function isBlockedOutboundAddress(host: string): boolean {
  const lower = host.trim().toLowerCase();
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata.goog' ||
    lower === 'metadata'
  ) {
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
  const trimmedHost = host.trim();
  const instanceIdx = trimmedHost.indexOf('\\');
  const probeHost = instanceIdx >= 0 ? trimmedHost.slice(0, instanceIdx).trim() : trimmedHost;
  const isNamedInstance = instanceIdx >= 0;
  if (!probeHost) {
    return {
      reachable: false,
      status: 'error',
      latencyMs: null,
      message: 'Hostname before SQL Server instance separator (\\) is empty.',
    };
  }
  if (isBlockedOutboundAddress(probeHost)) {
    return {
      reachable: false,
      status: 'warning',
      latencyMs: null,
      message:
        'Private/loopback hosts cannot be probed directly from the control plane container. Use a deployed Python Data Plane worker inside your private VPC.',
    };
  }

  // Resolve once prior to connecting to defend against DNS rebinding onto private/metadata IPs.
  let connectTarget = probeHost;
  if (net.isIP(probeHost) === 0) {
    try {
      const resolved = await dns.lookup(probeHost, { all: true });
      if (resolved.length === 0) {
        return {
          reachable: false,
          status: 'error',
          latencyMs: null,
          message: 'Host DNS lookup returned no addresses.',
        };
      }
      for (const entry of resolved) {
        if (isBlockedOutboundAddress(entry.address)) {
          return {
            reachable: false,
            status: 'warning',
            latencyMs: null,
            message:
              'Hostname resolves to a private, loopback, or link-local address and cannot be probed directly from the control plane.',
          };
        }
      }
      connectTarget = resolved[0]!.address;
    } catch (err) {
      return {
        reachable: false,
        status: 'error',
        latencyMs: null,
        message: isNamedInstance
          ? `DNS resolution failed for host "${probeHost}" (from named instance "${trimmedHost}"). Internal/private SQL Server instances must be probed via a Python Data Plane worker inside your network.`
          : `DNS resolution failed: ${err instanceof Error ? err.message : 'unknown error'}`,
      };
    }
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

    socket.connect(port, connectTarget);
  });
}

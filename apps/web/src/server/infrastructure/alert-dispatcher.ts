import {
  formatAlertPayload,
  validateAlertTarget,
  type AlertChannelType,
  type AlertEventType,
} from '@legacy/shared/lib/phase4-ops';

export interface AlertDispatchResult {
  status: 'delivered' | 'failed' | 'not_configured';
  message: string;
}

export async function dispatchAlertNotification(params: {
  channelType: AlertChannelType;
  target: string;
  event: AlertEventType | 'test_notification';
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  title: string;
  message: string;
  resource?: string;
}): Promise<AlertDispatchResult> {
  const check = validateAlertTarget(params.channelType, params.target);
  if (!check.valid) {
    return { status: 'failed', message: check.reason ?? 'Invalid alert destination.' };
  }

  if (params.channelType === 'email') {
    const emailRelayUrl = process.env['SMTP_WEBHOOK_URL']?.trim();
    if (!emailRelayUrl) {
      return {
        status: 'not_configured',
        message: 'Email relay is not configured (set SMTP_WEBHOOK_URL in deployment environment to send real emails).',
      };
    }
    const relayCheck = validateAlertTarget('webhook', emailRelayUrl);
    if (!relayCheck.valid) {
      return { status: 'failed', message: 'SMTP_WEBHOOK_URL failed HTTPS/outbound validation.' };
    }
    try {
      const res = await fetch(emailRelayUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          to: params.target,
          subject: `[Meridian DataOps] ${params.severity}: ${params.title}`,
          ...formatAlertPayload('email', params),
        }),
        signal: AbortSignal.timeout(5000),
      });
      if (!res.ok) {
        return { status: 'failed', message: `Email relay rejected request with HTTP ${res.status}.` };
      }
      return { status: 'delivered', message: `Email alert dispatched via relay (HTTP ${res.status}).` };
    } catch (err) {
      return {
        status: 'failed',
        message: `Email relay error: ${err instanceof Error ? err.message : 'network error'}`,
      };
    }
  }

  const payload = formatAlertPayload(params.channelType, params);
  try {
    const res = await fetch(params.target, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      return {
        status: 'failed',
        message: `${params.channelType.toUpperCase()} webhook returned HTTP ${res.status}.`,
      };
    }
    return {
      status: 'delivered',
      message: `${params.channelType.toUpperCase()} alert delivered (HTTP ${res.status}).`,
    };
  } catch (err) {
    return {
      status: 'failed',
      message: `Webhook delivery failed: ${err instanceof Error ? err.message : 'network error'}`,
    };
  }
}

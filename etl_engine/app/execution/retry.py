from __future__ import annotations

import random
import time
from typing import Callable, TypeVar

from ..exceptions import EtlError

T = TypeVar("T")


def is_retryable_error(exc: Exception) -> bool:
    if isinstance(exc, EtlError):
        return bool(exc.retryable)
    return isinstance(exc, (TimeoutError, ConnectionError))


def compute_backoff_ms(
    attempt: int,
    *,
    base_delay_ms: int = 500,
    max_delay_ms: int = 30000,
    jitter_ratio: float = 0.2,
    rng: random.Random | None = None,
) -> int:
    """Compute bounded exponential backoff with symmetric jitter."""
    if attempt <= 0:
        return 0
    raw = min(max_delay_ms, base_delay_ms * (2 ** (attempt - 1)))
    if jitter_ratio <= 0:
        return int(raw)
    generator = rng or random
    spread = raw * jitter_ratio
    jittered = raw + generator.uniform(-spread, spread)
    return max(0, min(max_delay_ms, int(jittered)))


def run_with_retry(
    fn: Callable[[], T],
    *,
    max_retries: int = 3,
    base_delay_ms: int = 500,
    max_delay_ms: int = 30000,
    sleep_fn: Callable[[float], None] = time.sleep,
    on_retry: Callable[[int, Exception, int], None] | None = None,
) -> T:
    """Execute a callable retrying only categorized transient errors."""
    attempt = 0
    while True:
        try:
            return fn()
        except Exception as exc:
            attempt += 1
            if not is_retryable_error(exc) or attempt > max_retries:
                raise
            delay_ms = compute_backoff_ms(
                attempt,
                base_delay_ms=base_delay_ms,
                max_delay_ms=max_delay_ms,
            )
            if on_retry is not None:
                on_retry(attempt, exc, delay_ms)
            if delay_ms > 0:
                sleep_fn(delay_ms / 1000.0)

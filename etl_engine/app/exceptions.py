from __future__ import annotations


class EtlError(Exception):
    """Base categorized error for the ETL data plane."""

    error_code: str = "ETL_ERROR"
    retryable: bool = False

    def __init__(self, message: str, *, retryable: bool | None = None, details: dict | None = None):
        super().__init__(message)
        if retryable is not None:
            self.retryable = retryable
        self.details = details or {}


class TransientConnectorError(EtlError):
    error_code = "TRANSIENT_CONNECTOR_ERROR"
    retryable = True


class PermanentConfigurationError(EtlError):
    error_code = "PERMANENT_CONFIG_ERROR"
    retryable = False


class SchemaDriftError(EtlError):
    error_code = "SCHEMA_DRIFT_BLOCKED"
    retryable = False


class ExecutionLockError(EtlError):
    error_code = "EXECUTION_LOCK_CONFLICT"
    retryable = True


class ReconciliationError(EtlError):
    error_code = "RECONCILIATION_FAILED"
    retryable = False


class ExecutionCancelledError(EtlError):
    error_code = "EXECUTION_CANCELLED"
    retryable = False


class DependencyUnavailableError(EtlError):
    error_code = "DEPENDENCY_UNAVAILABLE"
    retryable = False

from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass, field
from datetime import date, datetime
from decimal import Decimal, InvalidOperation
from typing import Any, Literal

RejectionPolicy = Literal[
    "fail_immediately",
    "skip_and_log",
    "quarantine_and_continue",
    "quarantine_and_fail_threshold",
    "quarantine_and_complete_partial",
]

_INT_RE = re.compile(r"^-?\d+$")
_DATE_RE = re.compile(r"^(\d{4})-(\d{2})-(\d{2})$")


@dataclass(frozen=True)
class FieldExpectation:
    field: str
    expected_type: str  # BIGINT | DECIMAL | DATE | DATETIME | VARCHAR | BOOLEAN
    nullable: bool = False
    min_value: float | None = None
    max_value: float | None = None


@dataclass(frozen=True)
class RowValidationIssue:
    field: str
    raw_value: Any
    expected_type: str
    error_code: str
    classification: str
    message: str
    failed_rule: str


@dataclass
class QuarantinedRow:
    business_key: str
    original_payload: dict[str, Any]
    errors: list[RowValidationIssue] = field(default_factory=list)
    corrected_payload: dict[str, Any] | None = None
    status: str = "quarantined"


def validate_field_value(value: Any, spec: FieldExpectation) -> RowValidationIssue | None:
    if value is None or (isinstance(value, str) and value.strip() == ""):
        if spec.nullable:
            return None
        return RowValidationIssue(
            field=spec.field,
            raw_value=value,
            expected_type=spec.expected_type,
            error_code="ERR_NULL_NOT_ALLOWED",
            classification="data_quality_violation",
            message=f'Column "{spec.field}" cannot be null or empty.',
            failed_rule="not_null",
        )

    expected = spec.expected_type.upper()
    text = str(value).strip()

    if expected.startswith("BIGINT") or expected.startswith("INT"):
        if not _INT_RE.match(text):
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_TYPE_CAST_BIGINT",
                classification="type_mismatch",
                message=f'Value "{text}" cannot be converted to BIGINT.',
                failed_rule="schema_type_bigint",
            )
        num = int(text)
        if spec.min_value is not None and num < spec.min_value:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_RANGE_BELOW_MIN",
                classification="data_quality_violation",
                message=f"Value {num} is below minimum {spec.min_value}.",
                failed_rule="numeric_range",
            )
        if spec.max_value is not None and num > spec.max_value:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_RANGE_ABOVE_MAX",
                classification="data_quality_violation",
                message=f"Value {num} exceeds maximum {spec.max_value}.",
                failed_rule="numeric_range",
            )
        return None

    if expected.startswith("DECIMAL") or expected.startswith("FLOAT") or expected.startswith("NUMERIC"):
        try:
            num_dec = Decimal(text)
            if num_dec.is_nan() or num_dec.is_infinite():
                raise InvalidOperation()
        except InvalidOperation:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_TYPE_CAST_DECIMAL",
                classification="type_mismatch",
                message=f'Value "{text}" cannot be converted to {spec.expected_type}.',
                failed_rule="schema_type_decimal",
            )
        if spec.min_value is not None and float(num_dec) < spec.min_value:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_RANGE_BELOW_MIN",
                classification="data_quality_violation",
                message=f"Value {num_dec} is below minimum {spec.min_value}.",
                failed_rule="numeric_range",
            )
        if spec.max_value is not None and float(num_dec) > spec.max_value:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_RANGE_ABOVE_MAX",
                classification="data_quality_violation",
                message=f"Value {num_dec} exceeds maximum {spec.max_value}.",
                failed_rule="numeric_range",
            )
        return None

    if expected == "DATE":
        m = _DATE_RE.match(text)
        if not m:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type="DATE",
                error_code="ERR_INVALID_DATE",
                classification="data_quality_violation",
                message=f'Date "{text}" must use ISO YYYY-MM-DD format.',
                failed_rule="valid_calendar_date",
            )
        try:
            date(int(m.group(1)), int(m.group(2)), int(m.group(3)))
        except ValueError:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type="DATE",
                error_code="ERR_INVALID_DATE",
                classification="data_quality_violation",
                message=f'Date "{text}" is not a valid calendar date.',
                failed_rule="valid_calendar_date",
            )
        return None

    if expected == "DATETIME" or expected == "TIMESTAMP":
        try:
            datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return RowValidationIssue(
                field=spec.field,
                raw_value=value,
                expected_type=spec.expected_type,
                error_code="ERR_INVALID_DATETIME",
                classification="data_quality_violation",
                message=f'Timestamp "{text}" is not a valid ISO datetime.',
                failed_rule="valid_datetime",
            )
        return None

    return None


def validate_batch_with_quarantine(
    rows: list[dict[str, Any]],
    schema: list[FieldExpectation],
    *,
    business_key_field: str,
    policy: RejectionPolicy = "quarantine_and_continue",
    max_error_percent: float = 1.0,
) -> dict[str, Any]:
    valid_rows: list[dict[str, Any]] = []
    quarantined: list[QuarantinedRow] = []

    for idx, row in enumerate(rows):
        issues: list[RowValidationIssue] = []
        for spec in schema:
            err = validate_field_value(row.get(spec.field), spec)
            if err is not None:
                issues.append(err)

        if not issues:
            valid_rows.append(row)
            continue

        if policy == "fail_immediately":
            return {
                "status": "failed",
                "valid_rows": [],
                "quarantined": [QuarantinedRow(str(row.get(business_key_field, idx)), dict(row), issues)],
                "error_rate_percent": 100.0,
                "reason": f"Aborted on first invalid row ({issues[0].error_code}).",
            }

        if policy == "skip_and_log":
            continue

        quarantined.append(
            QuarantinedRow(
                business_key=str(row.get(business_key_field, f"ROW-{idx}")),
                original_payload=dict(row),
                errors=issues,
            )
        )

    total = len(rows)
    err_rate = round((len(quarantined) / total) * 100.0, 4) if total > 0 else 0.0

    if policy == "quarantine_and_fail_threshold" and err_rate > max_error_percent:
        return {
            "status": "failed",
            "valid_rows": valid_rows,
            "quarantined": quarantined,
            "error_rate_percent": err_rate,
            "reason": f"Rejected error rate {err_rate}% exceeded threshold {max_error_percent}%.",
        }

    status = "partially_succeeded" if quarantined else "succeeded"
    return {
        "status": status,
        "valid_rows": valid_rows,
        "quarantined": quarantined,
        "error_rate_percent": err_rate,
        "reason": None,
    }


def compute_idempotency_key(business_key: str, corrected_payload: dict[str, Any]) -> str:
    canonical = repr(sorted(corrected_payload.items()))
    digest = hashlib.sha256(f"{business_key}|{canonical}".encode("utf-8")).hexdigest()[:16]
    return f"reproc:{business_key}:{digest}"


def plan_targeted_reprocessing(
    record: QuarantinedRow,
    schema: list[FieldExpectation],
    existing_keys: set[str],
) -> dict[str, Any]:
    payload = record.corrected_payload if record.corrected_payload is not None else record.original_payload
    issues = [err for spec in schema if (err := validate_field_value(payload.get(spec.field), spec)) is not None]
    if issues:
        return {
            "allowed": False,
            "idempotency_key": None,
            "validation_errors": issues,
            "reason": f"Corrected record still fails {len(issues)} validation rule(s).",
        }
    key = compute_idempotency_key(record.business_key, payload)
    if key in existing_keys:
        return {
            "allowed": False,
            "idempotency_key": key,
            "validation_errors": [],
            "reason": "Idempotency check blocked duplicate reprocessing of this exact payload.",
        }
    return {
        "allowed": True,
        "idempotency_key": key,
        "validation_errors": [],
        "payload": payload,
        "reason": None,
    }

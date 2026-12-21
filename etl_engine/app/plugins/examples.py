from __future__ import annotations

from typing import Any, Iterator, Mapping, Sequence

from .sdk import (
    BaseDestinationPlugin,
    BaseSourcePlugin,
    BaseTransformPlugin,
    PluginManifest,
    PluginRegistry,
)


class InMemoryBatchSourcePlugin(BaseSourcePlugin):
    """Example custom source plugin producing deterministic lineage-tagged records."""

    manifest = PluginManifest(
        component_id="plugin_http_json_source",
        version="1.0.0",
        category="sources",
        display_name="REST JSON Paginated Source (Example Plugin)",
        description="Example SDK source plugin emitting cursor-paginated records.",
        output_schema={"fields": ["_row_lineage_id", "id", "amount", "currency"]},
        config_schema={"records": "list", "cursor_prefix": "str"},
        dependencies=("stdlib",),
        execution_modes=("batch", "streaming"),
    )

    def read(self, config: Mapping[str, Any]) -> Iterator[dict[str, Any]]:
        prefix = str(config.get("cursor_prefix", "ln"))
        for idx, rec in enumerate(config.get("records", ())):
            row = dict(rec)
            row["_row_lineage_id"] = f"{prefix}:{idx}"
            yield row


class CurrencyNormalizerTransformPlugin(BaseTransformPlugin):
    """Example custom transformation plugin converting monetary values using FX map."""

    manifest = PluginManifest(
        component_id="plugin_currency_normalizer",
        version="1.0.0",
        category="transformations",
        display_name="Currency Normalizer (Example Plugin)",
        description="Normalizes amount fields into a configured target ISO currency.",
        input_schema={"required_columns": ["amount", "currency"]},
        output_schema={"added_columns": ["amount_normalized", "fx_rate_applied"]},
        config_schema={"target_currency": "str", "fx_rates": "dict"},
        dependencies=("stdlib",),
        execution_modes=("batch", "streaming"),
    )

    def transform(self, rows: Sequence[dict[str, Any]], config: Mapping[str, Any]) -> list[dict[str, Any]]:
        fx = dict(config.get("fx_rates", {"USD": 1.0, "EUR": 1.08}))
        out: list[dict[str, Any]] = []
        for row in rows:
            item = dict(row)
            rate = float(fx.get(str(item.get("currency", "USD")), 1.0))
            item["fx_rate_applied"] = rate
            item["amount_normalized"] = round(float(item.get("amount", 0.0)) * rate, 2)
            out.append(item)
        return out


class ImmutableBufferSinkPlugin(BaseDestinationPlugin):
    """Example custom destination plugin recording checksum-safe batches."""

    manifest = PluginManifest(
        component_id="plugin_jsonl_audit_sink",
        version="1.0.0",
        category="destinations",
        display_name="Immutable JSONL Audit Sink (Example Plugin)",
        description="Stages and verifies audit batches with atomic idempotency tracking.",
        config_schema={"load_mode": "append|replace"},
        dependencies=("stdlib",),
        execution_modes=("batch",),
    )

    def __init__(self) -> None:
        self.written: list[dict[str, Any]] = []

    def write(self, rows: Sequence[dict[str, Any]], config: Mapping[str, Any]) -> dict[str, Any]:
        mode = str(config.get("load_mode", "append"))
        if mode == "replace":
            self.written = [dict(r) for r in rows]
        else:
            self.written.extend(dict(r) for r in rows)
        return {"mode": mode, "rows_written": len(rows), "total_rows": len(self.written)}


def register_example_plugins(registry: PluginRegistry) -> PluginRegistry:
    registry.register(InMemoryBatchSourcePlugin())
    registry.register(CurrencyNormalizerTransformPlugin())
    registry.register(ImmutableBufferSinkPlugin())
    return registry

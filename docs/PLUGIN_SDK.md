# Plugin SDK & Custom Component Development

Developers can add new Source, Transformation, Data Quality, Destination, and Utility components without modifying the core execution engine.

## Interfaces (`etl_engine/app/plugins/sdk.py`)
- `BaseSourcePlugin.read(config) -> Iterator[dict]`
- `BaseTransformPlugin.transform(rows, config) -> list[dict]`
- `BaseQualityPlugin.evaluate(rows, config) -> dict`
- `BaseDestinationPlugin.write(rows, config) -> dict`
- `BaseUtilityPlugin.run(context, config) -> dict`

Each plugin declares a `PluginManifest`: `component_id`, `version`, `category`, `display_name`, `description`, `input_schema`, `output_schema`, `config_schema`, `dependencies`, `execution_modes`, `resource_hints`, `min_engine_version`, `deprecated`, and `deprecation_message`.

## Example Plugins (`etl_engine/app/plugins/examples.py`)
1. `InMemoryBatchSourcePlugin` (`plugin_http_json_source@1.0.0`)
2. `CurrencyNormalizerTransformPlugin` (`plugin_currency_normalizer@1.0.0`)
3. `ImmutableBufferSinkPlugin` (`plugin_jsonl_audit_sink@1.0.0`)

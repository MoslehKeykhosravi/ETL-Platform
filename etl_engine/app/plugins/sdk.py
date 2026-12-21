from __future__ import annotations

from abc import ABC, abstractmethod
from dataclasses import dataclass, field
from typing import Any, Iterator, Mapping, Sequence


def _parse_semver(version: str) -> tuple[int, int, int]:
    parts = [int(p) for p in version.split(".")[:3] if p.isdigit()]
    while len(parts) < 3:
        parts.append(0)
    return (parts[0], parts[1], parts[2])


@dataclass(frozen=True)
class PluginManifest:
    component_id: str
    version: str
    category: str  # sources | transformations | data_quality | destinations | utilities
    display_name: str
    description: str = ""
    input_schema: dict[str, Any] = field(default_factory=dict)
    output_schema: dict[str, Any] = field(default_factory=dict)
    config_schema: dict[str, Any] = field(default_factory=dict)
    dependencies: tuple[str, ...] = ()
    execution_modes: tuple[str, ...] = ("batch",)
    resource_hints: dict[str, Any] = field(default_factory=lambda: {"memory_mb": 256, "cpu_cores": 1})
    min_engine_version: str = "1.0.0"
    deprecated: bool = False
    deprecation_message: str = ""


class BasePlugin(ABC):
    manifest: PluginManifest

    def validate_config(self, config: Mapping[str, Any]) -> list[str]:
        return []


class BaseSourcePlugin(BasePlugin, ABC):
    @abstractmethod
    def read(self, config: Mapping[str, Any]) -> Iterator[dict[str, Any]]:
        ...


class BaseTransformPlugin(BasePlugin, ABC):
    @abstractmethod
    def transform(self, rows: Sequence[dict[str, Any]], config: Mapping[str, Any]) -> list[dict[str, Any]]:
        ...


class BaseQualityPlugin(BasePlugin, ABC):
    @abstractmethod
    def evaluate(self, rows: Sequence[dict[str, Any]], config: Mapping[str, Any]) -> dict[str, Any]:
        ...


class BaseDestinationPlugin(BasePlugin, ABC):
    @abstractmethod
    def write(self, rows: Sequence[dict[str, Any]], config: Mapping[str, Any]) -> dict[str, Any]:
        ...


class BaseUtilityPlugin(BasePlugin, ABC):
    @abstractmethod
    def run(self, context: Mapping[str, Any], config: Mapping[str, Any]) -> dict[str, Any]:
        ...


class PluginRegistry:
    """Extensible component registry with version compatibility & deprecation checks."""

    def __init__(self, engine_version: str = "1.2.0") -> None:
        self.engine_version = engine_version
        self._plugins: dict[str, BasePlugin] = {}

    def register(self, plugin: BasePlugin) -> None:
        m = plugin.manifest
        if not m.component_id or not m.version:
            raise ValueError("Plugin manifest must declare component_id and version.")
        self._plugins[f"{m.component_id}@{m.version}"] = plugin

    def get(self, component_id: str, version: str | None = None) -> BasePlugin | None:
        if version is not None:
            return self._plugins.get(f"{component_id}@{version}")
        matches = [p for k, p in self._plugins.items() if k.startswith(f"{component_id}@")]
        if not matches:
            return None
        matches.sort(key=lambda p: _parse_semver(p.manifest.version), reverse=True)
        return matches[0]

    def validate_compatibility(self, component_id: str, version: str | None = None) -> dict[str, Any]:
        plugin = self.get(component_id, version)
        if plugin is None:
            return {"compatible": False, "errors": [f"Plugin '{component_id}' not found."], "warnings": []}
        m = plugin.manifest
        errors: list[str] = []
        warnings: list[str] = []
        if _parse_semver(self.engine_version) < _parse_semver(m.min_engine_version):
            errors.append(
                f"{m.component_id}@{m.version} requires engine >= {m.min_engine_version} (running {self.engine_version})."
            )
        if m.deprecated:
            warnings.append(m.deprecation_message or f"{m.component_id}@{m.version} is deprecated.")
        return {"compatible": len(errors) == 0, "errors": errors, "warnings": warnings}

    def list_manifests(self) -> list[PluginManifest]:
        return [p.manifest for p in self._plugins.values()]

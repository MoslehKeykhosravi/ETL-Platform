# Visual Pipeline Designer

The Visual Pipeline Designer (`src/features/designer/PipelineDesignerPage.tsx`) provides an interactive node-based ETL graph editor powered by `@xyflow/react`.

## Layout
- **Top Toolbar**: Pipeline selector, status indicator, Undo/Redo, Topological Auto-Layout, Validate, Compiled Plan Preview, Version History, Schedule modal, Save, and Run.
- **Left Component Palette**: Searchable catalog generated directly from the central component registry (`src/server/domain/component-registry.ts`) across 6 categories (`Sources`, `Transformations`, `Data Quality`, `Custom Code`, `Destinations`, `Utilities`). Supports drag-and-drop and click-to-add.
- **Main Canvas**: Interactive graph with zoom/pan, fit-to-view, minimap, controls, copy/paste (`Ctrl+C`/`Ctrl+V`), duplicate, delete (`Delete`/`Backspace`), undo (`Ctrl+Z`), redo (`Ctrl+Shift+Z`), and save (`Ctrl+S`). Canvas runs `dir="ltr"` for consistent left-to-right data flow.
- **Right Configuration Panel** (`NodeConfigPanel.tsx`): 6 tabs (`General`, `Config`, `I/O`, `Advanced`, `Validate`, `Preview`). Database, schema, table, SQL query, Parquet compression/partitioning, and output strategy (`file_parquet` vs `direct_warehouse`) are configured per node rather than at connection registration time.

## Node States
Each node renders distinct visual cues for: `not_configured`, `configured`, `running`, `succeeded`, `failed`, `warning`, and `disabled`.

## Backend Compilation Independence
`validatePipelineGraph` and `compileExecutionPlan` (`src/server/domain/dag-engine.ts`) and `compile_dag_stages` (`etl_engine/app/execution/dag_executor.py`) derive execution stages strictly via Kahn's topological sort over DAG edges and ignore UI coordinates.

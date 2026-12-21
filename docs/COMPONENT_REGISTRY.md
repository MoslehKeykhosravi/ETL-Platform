# Component Registry

The central component registry (`src/server/domain/component-registry.ts`) drives the Pipeline Designer palette, node validation rules, configuration forms, and PostgreSQL `etl_components` catalog.

## Categories
1. **Sources**: SQL Server (ADBC/PyODBC), PostgreSQL, MySQL, ClickHouse, DuckDB, Parquet, CSV, JSON, Excel.
2. **Transformations**: Polars, DuckDB SQL, PyArrow, Pandas, Python Transformation, plus declarative columnar transforms (Select, Rename, Filter, Sort, Drop Duplicates, Cast, Calculated Column, Join, Union, Aggregate, Group By, Pivot, Unpivot, Fill Nulls, String Ops, Date Ops, Conditionals, Window Functions).
3. **Data Quality**: Schema, Type, Not Null, Unique, Primary Key, Foreign Key, Accepted Values, Numeric Range, String Length, Regex, Date, Duplicate Detection, Referential Integrity, Custom SQL, Custom Python, and Row-Level Error Classification.
4. **Custom Code**: Python Code (isolated AST-validated subprocess), SQL Code, Polars Expression, Custom Python Package Integration.
5. **Destinations**: Parquet, CSV, ClickHouse, SQL Server, PostgreSQL, MySQL, DuckDB.
6. **Utilities**: Quarantine Sink, Checkpoint & Reconciliation, Execution Alert.

## No Hardcoded Package Versions
Component definitions reference PyPI package identifiers (`pypiPackage`) and runtime keys (`adbc`, `pyodbc`, `polars`, `duckdb`, `pyarrow`, `pandas`), never hardcoded version strings.

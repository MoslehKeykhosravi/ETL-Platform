# Orchestration & Scheduling

Meridian DataOps extends the existing **Schedules** page (`src/features/schedules/SchedulesPage.tsx`) and Apache Airflow reconciliation adapter without introducing a competing scheduler.

## Supported Modes (`pipeline_schedules`)
- `manual`
- `one_time` (ISO timestamp)
- `interval` (minutes)
- `daily` (time + timezone)
- `weekly` (day of week + time + timezone)
- `monthly` (day of month 1–28 + time + timezone)
- `cron` (5-field expression)

## Operational Options
Each schedule persists timezone, start/end dates, enabled toggle, retry count, retry delay, max concurrent runs, execution timeout, catchup, and backfill flags. Saving updates `pipelines.schedule_cron` for backward compatibility and computes the target Airflow DAG ID (`meridian_t<tenant>_<code>`).

## Access Points
- Per-pipeline **Schedule** button inside the Visual Pipeline Designer toolbar and Pipelines table rows.
- Centralized **Operations → Schedules** page showing both Airflow DAG Reconciliation and Pipeline Schedule Policies.

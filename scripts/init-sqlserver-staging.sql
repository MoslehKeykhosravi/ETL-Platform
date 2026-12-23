-- Idempotent staging source schema and representative ETL dataset for SQL Server 2022.
-- Covers integers, decimals, floats, dates, datetime2, Unicode, Persian/RTL text,
-- NULLs, empty strings, long text, bit flags, primary keys, and duplicate business values.

IF DB_ID('meridian_staging') IS NULL
BEGIN
    CREATE DATABASE meridian_staging;
END
GO

USE meridian_staging;
GO

IF OBJECT_ID('dbo.staging_orders', 'U') IS NULL
BEGIN
    CREATE TABLE dbo.staging_orders (
        id INT NOT NULL PRIMARY KEY,
        order_ref NVARCHAR(64) NOT NULL,
        customer_name NVARCHAR(256) NULL,
        region NVARCHAR(64) NULL,
        amount DECIMAL(18, 4) NULL,
        discount_ratio FLOAT NULL,
        is_active BIT NOT NULL DEFAULT 1,
        order_date DATE NOT NULL,
        updated_at DATETIME2(3) NOT NULL,
        notes NVARCHAR(MAX) NULL
    );
END
GO

-- Seed 1,000 representative rows idempotently (includes Persian Unicode, NULLs, empty strings & duplicate order_ref).
IF (SELECT COUNT(*) FROM dbo.staging_orders) = 0
BEGIN
    WITH nums AS (
        SELECT TOP (1000) ROW_NUMBER() OVER (ORDER BY (SELECT NULL)) AS n
        FROM sys.all_objects a
        CROSS JOIN sys.all_objects b
    )
    INSERT INTO dbo.staging_orders (
        id, order_ref, customer_name, region, amount, discount_ratio, is_active, order_date, updated_at, notes
    )
    SELECT
        n AS id,
        CONCAT('ORD-', FORMAT(n % 250, '0000')) AS order_ref,
        CASE
            WHEN n % 11 = 0 THEN NULL
            WHEN n % 7 = 0 THEN N''
            WHEN n % 3 = 0 THEN CONCAT(N'مشتری فارسی ', n)
            ELSE CONCAT(N'Customer-', n)
        END AS customer_name,
        CASE (n % 4)
            WHEN 0 THEN N'tehran'
            WHEN 1 THEN N'london'
            WHEN 2 THEN N'frankfurt'
            ELSE NULL
        END AS region,
        CASE WHEN n % 13 = 0 THEN NULL ELSE CAST(n * 19.75 AS DECIMAL(18, 4)) END AS amount,
        CASE WHEN n % 5 = 0 THEN NULL ELSE CAST((n % 30) / 100.0 AS FLOAT) END AS discount_ratio,
        CASE WHEN n % 2 = 0 THEN 1 ELSE 0 END AS is_active,
        DATEADD(DAY, -(n % 365), CAST('2026-12-23' AS DATE)) AS order_date,
        DATEADD(SECOND, n, CAST('2026-01-01T00:00:00' AS DATETIME2(3))) AS updated_at,
        CASE WHEN n % 17 = 0 THEN REPLICATE(N'متن طولانی آزمایشی مریدین ', 25) ELSE N'ok' END AS notes
    FROM nums;
END
GO

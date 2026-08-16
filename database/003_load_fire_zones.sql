-- ============================================================================
-- BC HISTORICAL WILDFIRE EXPLORER
-- 003_load_fire_zones.sql
--
-- Purpose:
--   Populate app.fire_zones from raw.fire_zones.
--
-- Expected source:
--   raw.fire_zones
--
-- Source characteristics verified during development:
--   Records:   32
--   Geometry:  MULTIPOLYGON
--   CRS:       EPSG:3005
--
-- Attribute completeness verified during development:
--   Missing fire centre:   0
--   Missing fire zone:     0
--   Missing headquarters:  0
--
-- Expected application output:
--   Records:   32
--   Geometry:  MULTIPOLYGON
--   CRS:       EPSG:3005
--
-- Prerequisite:
--   001_create_app_schema.sql must already have been run.
--
-- Important:
--   The source geometry is already in EPSG:3005, so no reprojection is needed.
-- ============================================================================


BEGIN;


-- ============================================================================
-- 1. LOAD FIRE ZONES
-- ============================================================================
--
-- Source field mapping:
--
--   raw.fire_zones.gid
--       -> source_gid
--
--   raw.fire_zones.mffrznd
--       -> zone_id
--
--   raw.fire_zones.mffrcntrnm
--       -> fire_centre
--
--   raw.fire_zones.mffrznnm
--       -> fire_zone
--
--   raw.fire_zones.hdqrtrsctn
--       -> headquarters
--
--   raw.fire_zones.geom
--       -> geom
--
-- The raw layer stores mffrznd as a numeric field.
-- It was verified to contain whole-number zone IDs, so it is converted to
-- integer for the application table.
-- ============================================================================

INSERT INTO app.fire_zones (
    source_gid,
    zone_id,
    fire_centre,
    fire_zone,
    headquarters,
    geom
)
SELECT
    gid AS source_gid,

    mffrznd::integer AS zone_id,

    mffrcntrnm AS fire_centre,

    mffrznnm AS fire_zone,

    hdqrtrsctn AS headquarters,

    geom

FROM raw.fire_zones;


COMMIT;


-- ============================================================================
-- 2. VERIFICATION
-- ============================================================================
--
-- Expected result:
--
--   total_records          32
--   geometry_types         {MULTIPOLYGON}
--   srids                  {3005}
--   missing_fire_centre    0
--   missing_fire_zone      0
--   missing_headquarters   0
--
-- This query is read-only and is included so a clean rebuild can immediately
-- confirm that the expected fire-zone data was loaded correctly.
-- ============================================================================

SELECT
    COUNT(*) AS total_records,

    ARRAY_AGG(
        DISTINCT GeometryType(geom)
    ) AS geometry_types,

    ARRAY_AGG(
        DISTINCT ST_SRID(geom)
    ) AS srids,

    COUNT(*) FILTER (
        WHERE fire_centre IS NULL
    ) AS missing_fire_centre,

    COUNT(*) FILTER (
        WHERE fire_zone IS NULL
    ) AS missing_fire_zone,

    COUNT(*) FILTER (
        WHERE headquarters IS NULL
    ) AS missing_headquarters

FROM app.fire_zones;


-- ============================================================================
-- 3. OPTIONAL ATTRIBUTE REVIEW
-- ============================================================================
--
-- This query provides a clean application-facing list of all fire zones and
-- their associated fire centres and headquarters.
--
-- It is informational only and does not modify data.
-- ============================================================================

SELECT
    zone_id,
    fire_centre,
    fire_zone,
    headquarters
FROM app.fire_zones
ORDER BY
    fire_centre,
    fire_zone;


-- ============================================================================
-- END OF 003_load_fire_zones.sql
-- ============================================================================
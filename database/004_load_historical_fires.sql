-- ============================================================================
-- BC HISTORICAL WILDFIRE EXPLORER
-- 004_load_historical_fires.sql
--
-- Purpose:
--   Populate app.historical_fires from the raw historical wildfire perimeter
--   dataset and reproduce the cleaning decisions established during
--   development.
--
-- Expected source:
--   raw.h_fire_ply_polygon
--
-- Source characteristics verified during development:
--   Records:       23,306
--   Geometry:      MULTIPOLYGON
--   CRS:           EPSG:3005
--   Minimum year:  1917
--   Maximum year:  2022
--
-- Important source-quality findings:
--
--   Missing fire year:     0
--   Missing fire cause:    0
--   Missing fire label:    0
--   Missing size_ha:       1
--   Missing fire_date:     2
--
-- Fire cause categories:
--
--   Person       15,179
--   Lightning     8,069
--   Unknown          58
--
-- Expected application output:
--
--   Total records:         23,306
--   Geometry:              MULTIPOLYGON
--   CRS:                   EPSG:3005
--   Invalid geometries:         0
--   Missing fire dates:         2
--   within_bc = TRUE:      23,296
--   within_bc = FALSE:         10
--
-- Prerequisites:
--
--   001_create_app_schema.sql
--   003_load_fire_zones.sql
--
-- The fire-zone layer is required because V1 BC inclusion is determined
-- using positive-area overlap with mapped BC fire-zone coverage.
--
-- IMPORTANT DATA-PRESERVATION PRINCIPLE:
--
--   The raw source table is NEVER modified.
--
--   Any normalization or geometry repair occurs only while records are copied
--   into the application-facing app.historical_fires table.
-- ============================================================================


BEGIN;


-- ============================================================================
-- 1. LOAD AND CLEAN HISTORICAL FIRE RECORDS
-- ============================================================================
--
-- Source field mapping:
--
--   raw.h_fire_ply_polygon.gid
--       -> source_gid
--
--   raw.h_fire_ply_polygon.fire_no
--       -> fire_number
--
--   raw.h_fire_ply_polygon.firelabel
--       -> fire_label
--
--   raw.h_fire_ply_polygon.fire_year
--       -> fire_year
--
--   raw.h_fire_ply_polygon.fire_date
--       -> fire_date
--
--   raw.h_fire_ply_polygon.fire_cause
--       -> fire_cause
--
--   raw.h_fire_ply_polygon.size_ha
--       -> size_ha
--
--   raw.h_fire_ply_polygon.source
--       -> source
--
--   raw.h_fire_ply_polygon.method
--       -> method
--
--   raw.h_fire_ply_polygon.geom
--       -> geom
--
--
-- YEAR NORMALIZATION
-- ------------------
--
-- fire_year is stored in the raw shapefile import as double precision.
-- All verified values represent whole years, so the application converts the
-- field to integer.
--
--
-- DATE NORMALIZATION
-- ------------------
--
-- The source fire_date field is text.
--
-- Valid non-null source values occur in exactly two formats:
--
--   YYYYMMDD
--   YYYYMMDDHHMMSS
--
-- During development:
--
--   22,369 records used the 8-character YYYYMMDD form.
--      935 records used the 14-character YYYYMMDDHHMMSS form.
--        2 records were NULL.
--
-- The first eight characters therefore contain the calendar date for every
-- non-null value.
--
-- TO_DATE(LEFT(fire_date, 8), 'YYYYMMDD') converts that portion to a real
-- PostgreSQL DATE.
--
--
-- GEOMETRY REPAIR
-- ---------------
--
-- 23,304 source polygons were already valid.
--
-- Two source polygons contained ring self-intersections:
--
--   gid 16749
--   fire label 1999-G90312
--
--   gid 16907
--   fire label 1998-N70302
--
-- Only these two geometries are repaired.
--
-- ST_MakeValid() resolves the invalid topology.
--
-- ST_CollectionExtract(..., 3) retains only polygonal components if
-- ST_MakeValid() produces a geometry collection.
--
-- ST_Multi() ensures the final application geometry conforms to the
-- geometry(MultiPolygon, 3005) column definition.
--
-- Development validation showed only negligible mapped-area changes:
--
--   1999-G90312
--       approximately 293.90 ha -> 293.92 ha
--
--   1998-N70302
--       approximately 225.90 ha -> 225.96 ha
--
-- The raw geometries remain unchanged.
-- ============================================================================

INSERT INTO app.historical_fires (
    source_gid,
    fire_number,
    fire_label,
    fire_year,
    fire_date,
    fire_cause,
    size_ha,
    source,
    method,
    geom
)
SELECT
    gid AS source_gid,

    -- Keep fire numbers as text because alphabetic characters occur in
    -- legitimate source identifiers.
    fire_no AS fire_number,

    firelabel AS fire_label,

    -- Source values are whole years despite being stored as double precision.
    fire_year::integer AS fire_year,

    -- Preserve the two missing source dates as NULL.
    -- All other records safely use their first eight characters as YYYYMMDD.
    CASE
        WHEN fire_date IS NULL
            THEN NULL

        ELSE TO_DATE(
            LEFT(fire_date, 8),
            'YYYYMMDD'
        )
    END AS fire_date,

    fire_cause,

    size_ha,

    source,

    method,

    -- Repair only the two source geometries known to be invalid.
    CASE
        WHEN gid IN (16749, 16907)
            THEN ST_Multi(
                ST_CollectionExtract(
                    ST_MakeValid(geom),
                    3
                )
            )

        ELSE geom
    END AS geom

FROM raw.h_fire_ply_polygon;


COMMIT;


-- ============================================================================
-- 2. VERIFY THE CLEANED FIRE TABLE BEFORE BC-SCOPE CLASSIFICATION
-- ============================================================================
--
-- Expected result:
--
--   total_records       23,306
--   min_year             1,917
--   max_year             2,022
--   missing_fire_date        2
--   invalid_geometry         0
--   geometry_types      {MULTIPOLYGON}
--   srids               {3005}
--
-- This query is read-only.
-- ============================================================================

SELECT
    COUNT(*) AS total_records,

    MIN(fire_year) AS min_year,

    MAX(fire_year) AS max_year,

    COUNT(*) FILTER (
        WHERE fire_date IS NULL
    ) AS missing_fire_date,

    COUNT(*) FILTER (
        WHERE NOT ST_IsValid(geom)
    ) AS invalid_geometry,

    ARRAY_AGG(
        DISTINCT GeometryType(geom)
    ) AS geometry_types,

    ARRAY_AGG(
        DISTINCT ST_SRID(geom)
    ) AS srids

FROM app.historical_fires;


-- ============================================================================
-- 3. CLASSIFY RECORDS FOR THE V1 BC APPLICATION SCOPE
-- ============================================================================
--
-- During development, an initial attempt used the imported terrestrial BC
-- boundary as the sole inclusion test.
--
-- That approach was rejected.
--
-- Seven legitimate coastal/island wildfire records fell just outside that
-- particular terrestrial boundary geometry while still overlapping official
-- BC fire-zone polygons.
--
-- Examples were only metres from that boundary and included records in:
--
--   North Island Mid Coast Fire Zone
--   South Island Fire Zone
--   Sunshine Coast Fire Zone
--   Fraser Fire Zone
--   Mid Island Fire Zone
--
-- The application therefore uses positive-area overlap with BC FIRE-ZONE
-- COVERAGE as the practical V1 inclusion rule.
--
-- This classification produced:
--
--   within_bc = TRUE     23,296
--   within_bc = FALSE        10
--
-- The ten FALSE records were separately inspected during development.
-- They do not overlap any mapped fire zone and lie outside the application's
-- BC spatial scope.
--
--
-- WHY ST_RELATE?
-- --------------
--
-- An earlier implementation used:
--
--   ST_Area(ST_Intersection(...)) > 0
--
-- across the full dataset.
--
-- That was unnecessarily expensive.
--
-- The DE-9IM pattern:
--
--   'T********'
--
-- asks whether the INTERIORS of the two polygon geometries intersect.
--
-- For polygon-to-polygon data, this provides the positive-area relationship
-- required here without constructing every intersection geometry.
--
-- The bounding-box condition:
--
--   f.geom && z.geom
--
-- allows PostGIS to use the spatial indexes to eliminate obvious
-- non-candidates before performing the more precise topological test.
-- ============================================================================


-- --------------------------------------------------------------------------
-- 3A. Mark fires covered by at least one BC fire-zone polygon as TRUE.
-- --------------------------------------------------------------------------

UPDATE app.historical_fires AS f

SET within_bc = TRUE

WHERE EXISTS (
    SELECT 1

    FROM app.fire_zones AS z

    WHERE f.geom && z.geom

      AND ST_Relate(
          f.geom,
          z.geom,
          'T********'
      )
);


-- --------------------------------------------------------------------------
-- 3B. Any remaining source records did not positively overlap BC fire-zone
--     coverage and are retained for traceability but excluded from normal V1
--     application queries.
-- --------------------------------------------------------------------------

UPDATE app.historical_fires

SET within_bc = FALSE

WHERE within_bc IS NULL;


-- ============================================================================
-- 4. VERIFY BC-SCOPE CLASSIFICATION
-- ============================================================================
--
-- Expected result:
--
--   total_records   23,306
--   within_bc       23,296
--   outside_bc          10
--   unclassified         0
--
-- Normal V1 application queries should use:
--
--   WHERE within_bc IS TRUE
-- ============================================================================

SELECT
    COUNT(*) AS total_records,

    COUNT(*) FILTER (
        WHERE within_bc IS TRUE
    ) AS within_bc,

    COUNT(*) FILTER (
        WHERE within_bc IS FALSE
    ) AS outside_bc,

    COUNT(*) FILTER (
        WHERE within_bc IS NULL
    ) AS unclassified

FROM app.historical_fires;


-- ============================================================================
-- 5. VERIFY FIRE-CAUSE DISTRIBUTION
-- ============================================================================
--
-- Expected source/application distribution:
--
--   Person       15,179
--   Lightning     8,069
--   Unknown          58
--
-- These values currently support the V1 cause filter.
-- ============================================================================

SELECT
    fire_cause,
    COUNT(*) AS records

FROM app.historical_fires

GROUP BY fire_cause

ORDER BY
    records DESC,
    fire_cause;


-- ============================================================================
-- 6. OPTIONAL REVIEW OF OUTSIDE-SCOPE SOURCE RECORDS
-- ============================================================================
--
-- These records are deliberately retained rather than deleted.
--
-- Keeping them preserves a direct relationship between the raw source count
-- and the cleaned application table while making the V1 exclusion explicit
-- through within_bc = FALSE.
-- ============================================================================

SELECT
    id,
    source_gid,
    fire_label,
    fire_year,
    fire_cause,
    size_ha

FROM app.historical_fires

WHERE within_bc IS FALSE

ORDER BY
    fire_year,
    fire_label,
    id;


-- ============================================================================
-- 7. OPTIONAL REVIEW OF THE TWO REPAIRED GEOMETRIES
-- ============================================================================
--
-- Expected:
--
--   valid_geometry = TRUE
--   geometry_type  = MULTIPOLYGON
--
-- No modification occurs here.
-- ============================================================================

SELECT
    id,
    source_gid,
    fire_label,
    fire_year,
    ST_IsValid(geom) AS valid_geometry,
    GeometryType(geom) AS geometry_type,
    ROUND(
        (ST_Area(geom) / 10000.0)::numeric,
        2
    ) AS mapped_area_ha

FROM app.historical_fires

WHERE source_gid IN (
    16749,
    16907
)

ORDER BY source_gid;


-- ============================================================================
-- END OF 004_load_historical_fires.sql
-- ============================================================================
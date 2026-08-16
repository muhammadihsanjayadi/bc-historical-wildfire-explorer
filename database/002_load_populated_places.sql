-- ============================================================================
-- BC HISTORICAL WILDFIRE EXPLORER
-- 002_load_populated_places.sql
--
-- Purpose:
--   Populate app.populated_places from the official BC Gazetteer imported
--   into raw.bc_gazetteer.
--
-- Expected source:
--   raw.bc_gazetteer
--
-- Source characteristics verified during development:
--   Records:   41,061
--   Geometry:  POINT
--   CRS:       EPSG:4326
--
-- Expected application output:
--   Total records:   1,057
--   Municipalities:    160
--   Communities:       897
--   Geometry:        POINT
--   CRS:             EPSG:3005
--
-- Prerequisite:
--   001_create_app_schema.sql must already have been run.
--
-- Important design decision:
--   The source Gazetteer contains many different feature types. V1 does not
--   treat every named feature as a populated place.
--
--   Instead, the application deliberately uses two simple place classes:
--
--     Municipality
--       - City
--       - District Municipality (1)
--       - Town
--       - Village (1)
--       - Mountain Resort Municipality
--       - Resort Municipality
--
--     Community
--       - Community
--
--   "Community" should NOT be described in the application as necessarily
--   "unincorporated". During validation, Gazetteer Community records included
--   neighbourhood/local community names within incorporated municipalities
--   such as Mount Pleasant, Fairview and Shaughnessy in Vancouver.
--
--   Therefore, V1 terminology is simply:
--
--       Nearest municipality
--       Nearest community
--
--   These features are representative Gazetteer POINTS. They are not
--   municipality/community boundary polygons.
-- ============================================================================


BEGIN;


-- ============================================================================
-- 1. LOAD SELECTED GAZETTEER RECORDS
-- ============================================================================
--
-- Source field mapping:
--
--   raw.bc_gazetteer.gid
--       -> source_gid
--
--   raw.bc_gazetteer.officlname
--       -> place_name
--
--   raw.bc_gazetteer.feattype
--       -> feature_type
--
--   raw.bc_gazetteer.feattypecd
--       -> feature_type_code
--
--   raw.bc_gazetteer.geom
--       -> geom
--
-- Source geometry is EPSG:4326.
-- Application geometry is transformed to EPSG:3005 (BC Albers).
--
-- EPSG:3005 is used because the application performs metric spatial
-- operations such as nearest-place distance calculations.
-- ============================================================================

INSERT INTO app.populated_places (
    source_gid,
    place_name,
    place_class,
    feature_type,
    feature_type_code,
    geom
)
SELECT
    gid AS source_gid,

    officlname AS place_name,

    -- Collapse the detailed Gazetteer feature types into the two
    -- application-facing place classes used by V1.
    CASE
        WHEN feattype IN (
            'City',
            'District Municipality (1)',
            'Town',
            'Village (1)',
            'Mountain Resort Municipality',
            'Resort Municipality'
        )
            THEN 'Municipality'

        WHEN feattype = 'Community'
            THEN 'Community'
    END AS place_class,

    -- Preserve the original detailed feature type.
    feattype AS feature_type,

    -- Preserve the Gazetteer feature-type code for traceability.
    feattypecd AS feature_type_code,

    -- Convert WGS 84 geographic coordinates to BC Albers.
    ST_Transform(geom, 3005) AS geom

FROM raw.bc_gazetteer

WHERE feattype IN (
    'City',
    'District Municipality (1)',
    'Town',
    'Village (1)',
    'Mountain Resort Municipality',
    'Resort Municipality',
    'Community'
);


COMMIT;


-- ============================================================================
-- 2. VERIFICATION
-- ============================================================================
--
-- Expected result:
--
--   total_records   municipalities   communities   geometry_types   srids
--   -------------   --------------   -----------   --------------   -----
--   1057            160              897           {POINT}          {3005}
--
-- This SELECT does not modify data. It is included so a clean database rebuild
-- can immediately confirm that the expected Gazetteer subset was loaded.
-- ============================================================================

SELECT
    COUNT(*) AS total_records,

    COUNT(*) FILTER (
        WHERE place_class = 'Municipality'
    ) AS municipalities,

    COUNT(*) FILTER (
        WHERE place_class = 'Community'
    ) AS communities,

    ARRAY_AGG(
        DISTINCT GeometryType(geom)
    ) AS geometry_types,

    ARRAY_AGG(
        DISTINCT ST_SRID(geom)
    ) AS srids

FROM app.populated_places;


-- ============================================================================
-- 3. OPTIONAL SANITY CHECK FOR MAJOR MUNICIPALITIES
-- ============================================================================
--
-- During development, an older populated-places dataset was rejected because
-- it omitted several major BC municipalities.
--
-- The Gazetteer replacement was checked for major places including:
--   Abbotsford
--   Burnaby
--   Coquitlam
--   Kamloops
--   Kelowna
--   Prince George
--   Richmond
--   Surrey
--   Vancouver
--   Victoria
--
-- Some names may occur more than once in the Gazetteer because the same name
-- can legitimately belong to different feature types. For example, a place
-- may have both a municipality record and another Gazetteer feature record.
--
-- This query is informational only.
-- ============================================================================

SELECT
    place_name,
    place_class,
    feature_type,
    feature_type_code
FROM app.populated_places
WHERE LOWER(place_name) IN (
    'abbotsford',
    'burnaby',
    'coquitlam',
    'kamloops',
    'kelowna',
    'prince george',
    'richmond',
    'surrey',
    'vancouver',
    'victoria'
)
ORDER BY
    place_name,
    place_class,
    feature_type;


-- ============================================================================
-- END OF 002_load_populated_places.sql
-- ============================================================================
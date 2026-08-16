-- ============================================================================
-- BC HISTORICAL WILDFIRE EXPLORER
-- 005_build_zone_membership.sql
--
-- Purpose:
--   Precompute the many-to-many spatial relationship between historical
--   wildfire polygons and BC fire-zone polygons.
--
-- Expected application inputs:
--
--   app.historical_fires
--       Total records:       23,306
--       within_bc = TRUE:    23,296
--       within_bc = FALSE:       10
--
--   app.fire_zones
--       Total records:           32
--
-- Expected output:
--
--   app.fire_zone_membership
--       Total memberships:   23,797
--       Fires represented:   23,296
--       Zones represented:       32
--
-- Fire-zone overlap distribution established during development:
--
--   Fires overlapping exactly 1 zone:   22,802
--   Fires overlapping exactly 2 zones:     488
--   Fires overlapping exactly 3 zones:       5
--   Fires overlapping exactly 4 zones:       1
--
-- Therefore:
--
--   Fires overlapping multiple zones:
--       488 + 5 + 1 = 494
--
-- Important design decision:
--
--   The application does NOT assign a wildfire exclusively to a single
--   fire zone.
--
--   If a wildfire genuinely overlaps multiple fire zones, every positive-area
--   overlap is preserved in this relationship table.
--
--   One membership is additionally marked as the PRIMARY fire zone.
--
--   Primary fire zone:
--       the zone containing the largest mapped area of that wildfire polygon.
--
-- This supports two complementary application behaviours:
--
--   Fire information panel:
--       Display the primary fire zone.
--
--   Fire-zone filter:
--       Include every fire that genuinely overlaps the selected zone,
--       even when that zone is not the fire's primary zone.
--
-- Prerequisites:
--
--   001_create_app_schema.sql
--   003_load_fire_zones.sql
--   004_load_historical_fires.sql
--
-- Important:
--
--   The spatial intersection calculation is intentionally performed here,
--   during preprocessing, rather than during interactive web requests.
--
--   During development this operation took approximately 7.5 minutes on the
--   development machine.
--
--   Once precomputed, ordinary fire-zone filtering completed in tens of
--   milliseconds.
-- ============================================================================


BEGIN;


-- ============================================================================
-- 1. BUILD ALL POSITIVE-AREA FIRE-ZONE MEMBERSHIPS
-- ============================================================================
--
-- Only fires included in the V1 BC application scope are processed:
--
--   f.within_bc IS TRUE
--
-- Candidate fire-zone pairs are first reduced using:
--
--   f.geom && z.geom
--
-- This is the PostGIS bounding-box overlap operator and allows the GiST
-- geometry indexes to eliminate clearly unrelated geometries efficiently.
--
-- ST_Relate(..., 'T********') then verifies that the interiors of the two
-- polygon geometries intersect.
--
-- For polygon-to-polygon relationships, this identifies genuine area overlap
-- rather than cases where geometries merely touch along an edge or point.
--
-- ST_Intersection() is then required because this table stores the actual
-- amount of overlap.
--
--
-- overlap_ha
-- ----------
--
-- Area of the wildfire polygon lying inside the fire zone:
--
--   intersection area in square metres / 10,000
--
--
-- overlap_pct
-- -----------
--
-- Percentage of the MAPPED wildfire polygon lying within the fire zone:
--
--   intersection area
--   -----------------  x 100
--   wildfire geom area
--
-- The source size_ha field is deliberately NOT used as the denominator.
--
-- Using ST_Area(f.geom) keeps numerator and denominator derived from the same
-- spatial geometry and therefore makes the percentage internally consistent.
-- ============================================================================

INSERT INTO app.fire_zone_membership (
    fire_id,
    fire_zone_id,
    overlap_ha,
    overlap_pct
)
SELECT
    f.id AS fire_id,

    z.id AS fire_zone_id,

    -- Convert square metres to hectares.
    overlap.overlap_m2 / 10000.0 AS overlap_ha,

    -- Calculate the percentage of the mapped wildfire polygon lying within
    -- this fire zone.
    (
        overlap.overlap_m2
        / NULLIF(ST_Area(f.geom), 0)
        * 100.0
    ) AS overlap_pct

FROM app.historical_fires AS f

JOIN app.fire_zones AS z

    -- Fast bounding-box candidate test.
    ON f.geom && z.geom

    -- Require positive-area interior overlap.
    AND ST_Relate(
        f.geom,
        z.geom,
        'T********'
    )

-- Calculate the intersection area once for each valid candidate pair.
CROSS JOIN LATERAL (
    SELECT
        ST_Area(
            ST_Intersection(
                f.geom,
                z.geom
            )
        ) AS overlap_m2
) AS overlap

WHERE f.within_bc IS TRUE

  -- Defensive check against any zero-area result.
  AND overlap.overlap_m2 > 0;


COMMIT;


-- ============================================================================
-- 2. VERIFY THE MEMBERSHIP BUILD
-- ============================================================================
--
-- Expected:
--
--   total_memberships       23,797
--   fires_with_membership   23,296
--   zones_used                   32
--   primary_memberships           0
--
-- primary_memberships is expected to be zero at this stage because primary
-- zones have not yet been assigned.
-- ============================================================================

SELECT
    COUNT(*) AS total_memberships,

    COUNT(
        DISTINCT fire_id
    ) AS fires_with_membership,

    COUNT(
        DISTINCT fire_zone_id
    ) AS zones_used,

    COUNT(*) FILTER (
        WHERE is_primary IS TRUE
    ) AS primary_memberships

FROM app.fire_zone_membership;


-- ============================================================================
-- 3. VERIFY NUMBER OF FIRE ZONES OVERLAPPED BY EACH FIRE
-- ============================================================================
--
-- Expected distribution:
--
--   zones_with_area_overlap    fires
--   -----------------------    -----
--   1                          22,802
--   2                             488
--   3                               5
--   4                               1
--
-- Total fires:
--
--   23,296
--
-- This verification confirms that multi-zone fires have been preserved rather
-- than arbitrarily collapsed into a single zone.
-- ============================================================================

WITH membership_counts AS (
    SELECT
        fire_id,
        COUNT(*) AS zones_with_area_overlap

    FROM app.fire_zone_membership

    GROUP BY fire_id
)

SELECT
    zones_with_area_overlap,
    COUNT(*) AS fires

FROM membership_counts

GROUP BY zones_with_area_overlap

ORDER BY zones_with_area_overlap;


-- ============================================================================
-- 4. ASSIGN EXACTLY ONE PRIMARY FIRE ZONE
-- ============================================================================
--
-- The primary zone is the zone containing the greatest overlap area.
--
-- ROW_NUMBER() ranks every membership belonging to the same fire:
--
--   rank 1 = largest overlap
--   rank 2 = second-largest overlap
--   etc.
--
-- fire_zone_id is included as a deterministic tie-breaker.
--
-- An exact area tie is extremely unlikely, but the additional ordering ensures
-- that PostgreSQL will still choose exactly one primary zone if one occurs.
--
-- The unique partial index defined in 001_create_app_schema.sql additionally
-- prevents the database from ever storing more than one TRUE is_primary row
-- for the same fire.
-- ============================================================================

WITH ranked AS (
    SELECT
        fire_id,
        fire_zone_id,

        ROW_NUMBER() OVER (
            PARTITION BY fire_id

            ORDER BY
                overlap_ha DESC,
                fire_zone_id
        ) AS overlap_rank

    FROM app.fire_zone_membership
)

UPDATE app.fire_zone_membership AS membership

SET is_primary = TRUE

FROM ranked

WHERE membership.fire_id = ranked.fire_id

  AND membership.fire_zone_id = ranked.fire_zone_id

  AND ranked.overlap_rank = 1;


-- ============================================================================
-- 5. VERIFY PRIMARY-ZONE ASSIGNMENT
-- ============================================================================
--
-- Expected:
--
--   fires_with_membership             23,296
--   total_primary_memberships         23,296
--   fires_with_one_primary            23,296
--   fires_with_no_primary                  0
--   fires_with_multiple_primaries          0
-- ============================================================================

WITH primary_counts AS (
    SELECT
        fire_id,

        COUNT(*) FILTER (
            WHERE is_primary IS TRUE
        ) AS primary_count

    FROM app.fire_zone_membership

    GROUP BY fire_id
)

SELECT
    COUNT(*) AS fires_with_membership,

    SUM(primary_count) AS total_primary_memberships,

    COUNT(*) FILTER (
        WHERE primary_count = 1
    ) AS fires_with_one_primary,

    COUNT(*) FILTER (
        WHERE primary_count = 0
    ) AS fires_with_no_primary,

    COUNT(*) FILTER (
        WHERE primary_count > 1
    ) AS fires_with_multiple_primaries

FROM primary_counts;


-- ============================================================================
-- 6. OPTIONAL REVIEW OF MULTI-ZONE FIRES
-- ============================================================================
--
-- This query displays fires that overlap more than one fire zone.
--
-- It is useful for visually reviewing:
--
--   - every overlapping zone
--   - overlap area
--   - overlap percentage
--   - which zone was selected as primary
--
-- Percentages are rounded only for readability in this diagnostic query.
-- The underlying stored double-precision values remain unchanged.
-- ============================================================================

WITH multi_zone_fires AS (
    SELECT
        fire_id

    FROM app.fire_zone_membership

    GROUP BY fire_id

    HAVING COUNT(*) > 1
)

SELECT
    f.id AS fire_id,
    f.fire_label,
    f.fire_year,

    z.fire_centre,
    z.fire_zone,

    ROUND(
        m.overlap_ha::numeric,
        2
    ) AS overlap_ha,

    ROUND(
        m.overlap_pct::numeric,
        2
    ) AS overlap_pct,

    m.is_primary

FROM multi_zone_fires AS multi

JOIN app.historical_fires AS f
    ON multi.fire_id = f.id

JOIN app.fire_zone_membership AS m
    ON f.id = m.fire_id

JOIN app.fire_zones AS z
    ON m.fire_zone_id = z.id

ORDER BY
    f.fire_id,
    m.is_primary DESC,
    m.overlap_ha DESC;


-- ============================================================================
-- 7. OPTIONAL APPLICATION-BEHAVIOUR TEST
-- ============================================================================
--
-- This reproduces one of the tests performed during development.
--
-- It demonstrates that filtering for a fire zone returns every wildfire that
-- genuinely overlaps that zone, including fires for which the selected zone
-- is NOT the primary zone.
--
-- Example:
--
--   Boundary Fire Zone
--
-- Sort:
--
--   largest fires first
-- ============================================================================

SELECT
    f.fire_label,
    f.fire_year,
    f.fire_cause,
    f.size_ha,

    z.fire_zone,

    ROUND(
        m.overlap_pct::numeric,
        2
    ) AS overlap_pct,

    m.is_primary

FROM app.historical_fires AS f

JOIN app.fire_zone_membership AS m
    ON f.id = m.fire_id

JOIN app.fire_zones AS z
    ON m.fire_zone_id = z.id

WHERE z.fire_zone = 'Boundary Fire Zone'

  AND f.within_bc IS TRUE

ORDER BY
    f.size_ha DESC NULLS LAST

LIMIT 10;


-- ============================================================================
-- 8. OPTIONAL COMBINED-FILTER TEST
-- ============================================================================
--
-- This demonstrates that the precomputed membership structure can be combined
-- with the ordinary historical-fire filters planned for V1.
--
-- Example filters:
--
--   Fire zone:       Boundary Fire Zone
--   Years:           1920 through 2022
--   Cause:           Lightning
--   Minimum size:    5,000 ha
--   Sort:            largest first
--
-- During development this returned 16 matching fires in approximately 70 ms.
-- ============================================================================

SELECT
    f.fire_label,
    f.fire_year,
    f.fire_cause,
    f.size_ha,

    z.fire_centre,
    z.fire_zone,

    ROUND(
        m.overlap_pct::numeric,
        2
    ) AS overlap_pct,

    m.is_primary

FROM app.historical_fires AS f

JOIN app.fire_zone_membership AS m
    ON f.id = m.fire_id

JOIN app.fire_zones AS z
    ON m.fire_zone_id = z.id

WHERE z.fire_zone = 'Boundary Fire Zone'

  AND f.within_bc IS TRUE

  AND f.fire_year BETWEEN 1920 AND 2022

  AND f.fire_cause = 'Lightning'

  AND f.size_ha >= 5000

ORDER BY
    f.size_ha DESC NULLS LAST;


-- ============================================================================
-- END OF 005_build_zone_membership.sql
-- ============================================================================
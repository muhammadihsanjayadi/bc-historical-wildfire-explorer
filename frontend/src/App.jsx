import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  GeoJSON,
  MapContainer,
  TileLayer,
  useMapEvents,
} from 'react-leaflet';

import L from 'leaflet';

import 'leaflet/dist/leaflet.css';


// ============================================================================
// CONSTANTS
// ============================================================================

const INITIAL_MAP_ZOOM = 5;

const MIN_FIRE_YEAR = 1917;
const MAX_FIRE_YEAR = 2022;

const MIN_POINT_SIZE = 0.01;
const MAX_POINT_SIZE = 10;
const DEFAULT_POINT_SIZE = 0.2;

const MODE_OVERVIEW = 'overview';
const MODE_ANNUAL = 'annual';


// ============================================================================
// INTERFACE STYLES
// ============================================================================

const styles = {
  app: {
    display: 'flex',
    width: '100vw',
    height: '100vh',
    overflow: 'hidden',
    fontFamily: 'Arial, sans-serif',
  },

  sidebar: {
    flex: '0 0 290px',
    width: '290px',
    height: '100%',
    boxSizing: 'border-box',
    overflowY: 'auto',
    background: 'white',
    borderRight: '1px solid #d0d0d0',
    padding: '16px',
    boxShadow: '2px 0 5px rgba(0, 0, 0, 0.08)',
  },

  mapWrapper: {
    flex: '1 1 auto',
    minWidth: 0,
    height: '100%',
  },

  section: {
    marginBottom: '16px',
  },

  sectionTitle: {
    fontSize: '12px',
    fontWeight: 'bold',
    textTransform: 'uppercase',
    letterSpacing: '0.4px',
    color: '#555',
    marginBottom: '8px',
  },

  label: {
    display: 'block',
    fontSize: '13px',
    fontWeight: 'bold',
    marginBottom: '5px',
  },

  subLabel: {
    display: 'block',
    fontSize: '12px',
    marginBottom: '4px',
  },

  field: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '7px',
    fontSize: '14px',
  },

  description: {
    marginTop: '4px',
    fontSize: '10px',
    color: '#777',
    lineHeight: 1.35,
  },

  divider: {
    border: 0,
    borderTop: '1px solid #e2e2e2',
    margin: '16px 0',
  },

  summaryBox: {
    border: '1px solid #dddddd',
    borderRadius: '5px',
    padding: '10px',
    marginBottom: '10px',
    background: '#fafafa',
  },

  summaryTitle: {
    fontSize: '13px',
    fontWeight: 'bold',
    marginBottom: '7px',
  },

  summaryRow: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '10px',
    fontSize: '11px',
    marginBottom: '4px',
  },

  error: {
    fontSize: '11px',
    color: '#b91c1c',
    lineHeight: 1.35,
  },
};


// ============================================================================
// GENERAL HELPERS
// ============================================================================

function clamp(value, minimum, maximum) {
  return Math.max(
    minimum,
    Math.min(maximum, value)
  );
}


function normalizePointSize(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return null;
  }


  return (
    Math.round(
      clamp(
        numericValue,
        MIN_POINT_SIZE,
        MAX_POINT_SIZE
      ) * 100
    ) / 100
  );
}


function isValidYear(value) {
  const text = String(value);

  if (!/^\d{4}$/.test(text)) {
    return false;
  }


  const year = Number(text);

  return (
    year >= MIN_FIRE_YEAR &&
    year <= MAX_FIRE_YEAR
  );
}


function formatNumber(
  value,
  maximumFractionDigits = 0
) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return 'Not available';
  }


  return numericValue.toLocaleString(
    undefined,
    {
      maximumFractionDigits,
    }
  );
}


// ============================================================================
// POPUP HELPERS
// ============================================================================

function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}


function displayValue(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return 'Not available';
  }


  return escapeHtml(value);
}


function formatFireDate(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return 'Not available';
  }


  const text = String(value);

  if (/^\d{4}-\d{2}-\d{2}/.test(text)) {
    return escapeHtml(
      text.slice(0, 10)
    );
  }


  return escapeHtml(text);
}


function formatFireSize(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return 'Not available';
  }


  return `${numericValue.toLocaleString()} ha`;
}


function buildWildfirePopup(properties) {
  return `
    <div
      style="
        min-width: 220px;
        font-family: Arial, sans-serif;
        line-height: 1.35;
      "
    >
      <div
        style="
          font-size: 15px;
          font-weight: bold;
          margin-bottom: 9px;
        "
      >
        ${displayValue(properties.fire_label)}
      </div>

      <div style="margin-bottom: 4px;">
        <strong>Fire number:</strong>
        ${displayValue(properties.fire_number)}
      </div>

      <div style="margin-bottom: 4px;">
        <strong>Fire year:</strong>
        ${displayValue(properties.fire_year)}
      </div>

      <div style="margin-bottom: 4px;">
        <strong>Fire date:</strong>
        ${formatFireDate(properties.fire_date)}
      </div>

      <div style="margin-bottom: 4px;">
        <strong>Cause:</strong>
        ${displayValue(properties.fire_cause)}
      </div>

      <div style="margin-bottom: 4px;">
        <strong>Size:</strong>
        ${formatFireSize(properties.size_ha)}
      </div>

      <div style="margin-bottom: 4px;">
        <strong>Fire centre:</strong>
        ${displayValue(properties.fire_centre)}
      </div>

      <div>
        <strong>Fire zone:</strong>
        ${displayValue(properties.primary_fire_zone)}
      </div>
    </div>
  `;
}


function bindWildfirePopup(feature, layer) {
  layer.bindPopup(
    buildWildfirePopup(
      feature.properties || {}
    ),
    {
      maxWidth: 320,
    }
  );
}


// ============================================================================
// HISTORICAL OVERVIEW POINT SYMBOLS
// ============================================================================

function getBasePointRadius(zoom) {
  if (zoom <= 3) {
    return 0.45;
  }


  if (zoom === 4) {
    return 0.6;
  }


  if (zoom === 5) {
    return 0.9;
  }


  if (zoom === 6) {
    return 1.25;
  }


  if (zoom === 7) {
    return 1.75;
  }


  if (zoom === 8) {
    return 2.25;
  }


  if (zoom === 9) {
    return 2.75;
  }


  if (zoom === 10) {
    return 3.25;
  }


  if (zoom === 11) {
    return 3.75;
  }


  return 4;
}


function getPointStyle(zoom, pointSize) {
  const radius =
    getBasePointRadius(zoom) *
    pointSize;


  return {
    radius,

    weight:
      radius < 0.4
        ? 0
        : Math.min(
            1,
            radius * 0.18
          ),
  };
}


function createWildfirePoint(
  feature,
  latlng,
  zoom,
  pointSize
) {
  const pointStyle =
    getPointStyle(
      zoom,
      pointSize
    );


  return L.circleMarker(
    latlng,
    {
      radius: pointStyle.radius,

      color: '#b91c1c',

      weight: pointStyle.weight,

      opacity: 0.9,

      fillColor: '#ef4444',

      fillOpacity: 0.72,
    }
  );
}


// ============================================================================
// MAP ZOOM WATCHER
// ============================================================================

function MapZoomWatcher({
  onZoomChange,
}) {
  useMapEvents({
    zoomend(event) {
      onZoomChange(
        event.target.getZoom()
      );
    },
  });


  return null;
}


// ============================================================================
// ANNUAL SUMMARY
// ============================================================================

function SummaryBox({
  title,
  summary,
}) {
  if (!summary) {
    return null;
  }


  return (
    <div
      style={
        styles.summaryBox
      }
    >
      <div
        style={
          styles.summaryTitle
        }
      >
        {title}
      </div>

      <div
        style={
          styles.summaryRow
        }
      >
        <span>
          Fires
        </span>

        <strong>
          {formatNumber(
            summary.fireCount
          )}
        </strong>
      </div>

      <div
        style={
          styles.summaryRow
        }
      >
        <span>
          Area burned
        </span>

        <strong>
          {formatNumber(
            summary.totalAreaHa,
            1
          )} ha
        </strong>
      </div>

      <div
        style={{
          ...styles.summaryRow,
          marginBottom: 0,
        }}
      >
        <span>
          Total perimeter
        </span>

        <strong>
          {formatNumber(
            summary.totalPerimeterKm,
            1
          )} km
        </strong>
      </div>
    </div>
  );
}


// ============================================================================
// APPLICATION
// ============================================================================

function App() {
  // Display mode.
  const [
    displayMode,
    setDisplayMode,
  ] = useState(
    MODE_OVERVIEW
  );


  // Wildfire features.
  const [
    wildfireData,
    setWildfireData,
  ] = useState(null);

  const [
    wildfireVersion,
    setWildfireVersion,
  ] = useState(0);

  const [
    isLoading,
    setIsLoading,
  ] = useState(false);

  const [
    wildfireError,
    setWildfireError,
  ] = useState(null);


  // Annual statistics.
  const [
    annualSummary,
    setAnnualSummary,
  ] = useState(null);


  // Geographic boundaries.
  const [
    boundaries,
    setBoundaries,
  ] = useState(null);

  const [
    boundaryError,
    setBoundaryError,
  ] = useState(null);


  // Fire-zone lookup table.
  const [
    fireZones,
    setFireZones,
  ] = useState([]);

  const [
    fireZonesError,
    setFireZonesError,
  ] = useState(null);


  // Shared wildfire filters.
  const [
    cause,
    setCause,
  ] = useState('');

  const [
    minSize,
    setMinSize,
  ] = useState('');

  const [
    maxSize,
    setMaxSize,
  ] = useState('');

  const [
    fireCentre,
    setFireCentre,
  ] = useState('');

  const [
    fireZone,
    setFireZone,
  ] = useState('');


  // Historical Overview year range.
  const [
    minYear,
    setMinYear,
  ] = useState('');

  const [
    maxYear,
    setMaxYear,
  ] = useState('');


  // Annual Perimeters year.
  const [
    annualYear,
    setAnnualYear,
  ] = useState('2022');


  // Historical Overview point display.
  const [
    mapZoom,
    setMapZoom,
  ] = useState(
    INITIAL_MAP_ZOOM
  );

  const [
    pointSize,
    setPointSize,
  ] = useState(
    DEFAULT_POINT_SIZE
  );

  const [
    pointSizeInput,
    setPointSizeInput,
  ] = useState(
    String(DEFAULT_POINT_SIZE)
  );


  // Leaflet and request references.
  const wildfireLayerRef =
    useRef(null);

  const wildfireRequestRef =
    useRef(null);

  const wildfireGenerationRef =
    useRef(0);

  const boundaryRequestRef =
    useRef(null);

  const boundaryGenerationRef =
    useRef(0);


  // ==========================================================================
  // FIRE-CENTRE AND FIRE-ZONE OPTIONS
  // ==========================================================================

  const fireCentres =
    useMemo(
      () => [
        ...new Set(
          fireZones
            .map(
              (zone) =>
                zone.fire_centre
            )
            .filter(Boolean)
        ),
      ].sort(),
      [
        fireZones,
      ]
    );


  const availableFireZones =
    useMemo(
      () => {
        if (!fireCentre) {
          return [];
        }


        return fireZones
          .filter(
            (zone) =>
              zone.fire_centre ===
              fireCentre
          )
          .sort(
            (a, b) =>
              a.fire_zone.localeCompare(
                b.fire_zone
              )
          );
      },
      [
        fireZones,
        fireCentre,
      ]
    );


  // ==========================================================================
  // LOAD FIRE-ZONE REFERENCE DATA
  // ==========================================================================

  useEffect(() => {
    const controller =
      new AbortController();


    async function loadFireZones() {
      try {
        setFireZonesError(null);


        const response =
          await fetch(
            '/api/fire-zones',
            {
              signal:
                controller.signal,
            }
          );


        if (!response.ok) {
          throw new Error(
            `Fire-zone request failed with status ${response.status}.`
          );
        }


        const data =
          await response.json();


        if (
          !controller.signal.aborted
        ) {
          setFireZones(
            Array.isArray(
              data.fireZones
            )
              ? data.fireZones
              : []
          );
        }
      } catch (error) {
        if (
          error.name ===
          'AbortError'
        ) {
          return;
        }


        console.error(
          'Failed to load fire zones:',
          error
        );


        setFireZonesError(
          error.message
        );
      }
    }


    loadFireZones();


    return () => {
      controller.abort();
    };
  }, []);


  // ==========================================================================
  // LOAD GEOGRAPHIC EXTENT BOUNDARIES
  // ==========================================================================
  //
  // Every request receives a monotonically increasing generation number.
  //
  // Even if an older network request somehow completes after it has been
  // aborted, it is forbidden from updating state unless its generation still
  // matches the most recent request.
  //
  // The old geometry is cleared immediately so a previous selection is never
  // displayed as though it belongs to the new dropdown selection.
  // ==========================================================================

  useEffect(() => {
    if (
      boundaryRequestRef.current
    ) {
      boundaryRequestRef.current.abort();
    }


    const controller =
      new AbortController();

    boundaryRequestRef.current =
      controller;


    const generation =
      boundaryGenerationRef.current + 1;

    boundaryGenerationRef.current =
      generation;


    // Remove the previous geographic extent immediately.
    setBoundaries(null);

    setBoundaryError(null);


    async function loadBoundaries() {
      const parameters =
        new URLSearchParams();


      if (fireCentre) {
        parameters.set(
          'fireCentre',
          fireCentre
        );
      }


      if (
        fireCentre &&
        fireZone
      ) {
        parameters.set(
          'fireZone',
          fireZone
        );
      }


      const queryString =
        parameters.toString();


      const requestUrl =
        queryString
          ? `/api/fire-boundaries?${queryString}`
          : '/api/fire-boundaries';


      try {
        const response =
          await fetch(
            requestUrl,
            {
              signal:
                controller.signal,
            }
          );


        if (!response.ok) {
          throw new Error(
            `Boundary request failed with status ${response.status}.`
          );
        }


        const data =
          await response.json();


        // Ignore stale responses.
        if (
          controller.signal.aborted ||
          generation !==
            boundaryGenerationRef.current
        ) {
          return;
        }


        setBoundaries(data);
      } catch (error) {
        if (
          error.name ===
            'AbortError' ||
          generation !==
            boundaryGenerationRef.current
        ) {
          return;
        }


        console.error(
          'Failed to load fire boundaries:',
          error
        );


        setBoundaryError(
          error.message
        );
      }
    }


    loadBoundaries();


    return () => {
      controller.abort();
    };
  }, [
    fireCentre,
    fireZone,
  ]);


  // ==========================================================================
  // LOAD WILDFIRE DATA
  // ==========================================================================

  const loadWildfireData =
    useCallback(
      async () => {
        // Historical Overview may use blank years, but a partially typed
        // year should not trigger an API request.
        if (
          displayMode ===
          MODE_OVERVIEW
        ) {
          if (
            minYear !== '' &&
            !isValidYear(minYear)
          ) {
            return;
          }


          if (
            maxYear !== '' &&
            !isValidYear(maxYear)
          ) {
            return;
          }
        }


        if (
          displayMode ===
            MODE_ANNUAL &&
          !isValidYear(
            annualYear
          )
        ) {
          return;
        }


        if (
          wildfireRequestRef.current
        ) {
          wildfireRequestRef.current.abort();
        }


        const controller =
          new AbortController();

        wildfireRequestRef.current =
          controller;


        const generation =
          wildfireGenerationRef.current + 1;

        wildfireGenerationRef.current =
          generation;


        const parameters =
          new URLSearchParams();


        if (cause) {
          parameters.set(
            'cause',
            cause
          );
        }


        if (
          minSize !== ''
        ) {
          parameters.set(
            'minSize',
            minSize
          );
        }


        if (
          maxSize !== ''
        ) {
          parameters.set(
            'maxSize',
            maxSize
          );
        }


        if (fireCentre) {
          parameters.set(
            'fireCentre',
            fireCentre
          );
        }


        if (
          fireCentre &&
          fireZone
        ) {
          parameters.set(
            'fireZone',
            fireZone
          );
        }


        let requestUrl;


        if (
          displayMode ===
          MODE_OVERVIEW
        ) {
          if (minYear) {
            parameters.set(
              'minYear',
              minYear
            );
          }


          if (maxYear) {
            parameters.set(
              'maxYear',
              maxYear
            );
          }


          const queryString =
            parameters.toString();


          requestUrl =
            queryString
              ? `/api/fire-points?${queryString}`
              : '/api/fire-points';
        } else {
          parameters.set(
            'year',
            annualYear
          );


          requestUrl =
            `/api/fire-year-map?${parameters.toString()}`;
        }


        try {
          setWildfireError(null);
          setIsLoading(true);


          const response =
            await fetch(
              requestUrl,
              {
                signal:
                  controller.signal,
              }
            );


          if (!response.ok) {
            throw new Error(
              `Wildfire request failed with status ${response.status}.`
            );
          }


          const data =
            await response.json();


          // Never allow an older request to overwrite a newer filter state.
          if (
            controller.signal.aborted ||
            generation !==
              wildfireGenerationRef.current
          ) {
            return;
          }


          setWildfireData(data);


          setWildfireVersion(
            (version) =>
              version + 1
          );


          if (
            displayMode ===
            MODE_ANNUAL
          ) {
            setAnnualSummary(
              data.summary || null
            );
          } else {
            setAnnualSummary(null);
          }


          console.log(
            'Wildfire response:',
            {
              mode:
                displayMode,

              matched:
                data.matched,

              returned:
                data.returned,

              truncated:
                data.truncated,

              filters:
                data.filters,
            }
          );
        } catch (error) {
          if (
            error.name ===
              'AbortError' ||
            generation !==
              wildfireGenerationRef.current
          ) {
            return;
          }


          console.error(
            'Failed to load wildfire data:',
            error
          );


          setWildfireError(
            error.message
          );

          setWildfireData(null);

          setAnnualSummary(null);
        } finally {
          if (
            generation ===
              wildfireGenerationRef.current &&
            !controller.signal.aborted
          ) {
            setIsLoading(false);
          }
        }
      },
      [
        displayMode,
        minYear,
        maxYear,
        annualYear,
        cause,
        minSize,
        maxSize,
        fireCentre,
        fireZone,
      ]
    );


  useEffect(() => {
    loadWildfireData();


    return () => {
      if (
        wildfireRequestRef.current
      ) {
        wildfireRequestRef.current.abort();
      }
    };
  }, [
    loadWildfireData,
  ]);


  // ==========================================================================
  // POINT SIZE
  // ==========================================================================

  const updatePointStyles =
    useCallback(
      (zoom, multiplier) => {
        const geoJsonLayer =
          wildfireLayerRef.current;


        if (!geoJsonLayer) {
          return;
        }


        geoJsonLayer.eachLayer(
          (layer) => {
            if (
              typeof layer.setRadius !==
              'function'
            ) {
              return;
            }


            const pointStyle =
              getPointStyle(
                zoom,
                multiplier
              );


            layer.setRadius(
              pointStyle.radius
            );


            layer.setStyle({
              weight:
                pointStyle.weight,
            });
          }
        );
      },
      []
    );


  const applyPointSize =
    useCallback(
      (rawValue) => {
        const normalizedValue =
          normalizePointSize(
            rawValue
          );


        if (
          normalizedValue ===
          null
        ) {
          setPointSizeInput(
            String(pointSize)
          );

          return;
        }


        setPointSize(
          normalizedValue
        );


        setPointSizeInput(
          String(
            normalizedValue
          )
        );


        updatePointStyles(
          mapZoom,
          normalizedValue
        );
      },
      [
        mapZoom,
        pointSize,
        updatePointStyles,
      ]
    );


  const handlePointSizeChange =
    useCallback(
      (event) => {
        const rawValue =
          event.target.value;


        setPointSizeInput(
          rawValue
        );


        if (
          rawValue === ''
        ) {
          return;
        }


        const numericValue =
          Number(rawValue);


        if (
          Number.isFinite(
            numericValue
          ) &&
          numericValue >=
            MIN_POINT_SIZE &&
          numericValue <=
            MAX_POINT_SIZE
        ) {
          setPointSize(
            numericValue
          );


          updatePointStyles(
            mapZoom,
            numericValue
          );
        }
      },
      [
        mapZoom,
        updatePointStyles,
      ]
    );


  // ==========================================================================
  // MAP ZOOM
  // ==========================================================================

  const handleZoomChange =
    useCallback(
      (zoom) => {
        setMapZoom(zoom);


        if (
          displayMode ===
          MODE_OVERVIEW
        ) {
          updatePointStyles(
            zoom,
            pointSize
          );
        }
      },
      [
        displayMode,
        pointSize,
        updatePointStyles,
      ]
    );


  // ==========================================================================
  // GEOGRAPHIC SELECTION
  // ==========================================================================

  const handleFireCentreChange =
    useCallback(
      (event) => {
        setFireCentre(
          event.target.value
        );

        // A zone cannot remain selected when its parent centre changes.
        setFireZone('');
      },
      []
    );


  // ==========================================================================
  // DISPLAY VALUES
  // ==========================================================================

  const displayedFireCount =
    wildfireData &&
    Number.isFinite(
      Number(
        wildfireData.returned
      )
    )
      ? Number(
          wildfireData.returned
        ).toLocaleString()
      : null;


  // The Leaflet key is derived from the response that actually arrived,
  // rather than the dropdown value that initiated the request.
  const boundaryScopeKey =
    boundaries
      ? [
          boundaries.scope?.level ||
            'unknown',

          boundaries.scope?.fireCentre ||
            'province',

          boundaries.scope?.fireZone ||
            'all',
        ].join('-')
      : 'none';


  // ==========================================================================
  // BLACK REFERENCE BOUNDARY STYLES
  // ==========================================================================

  const centreBoundaryStyle =
    boundaries?.scope?.level ===
    'fireCentre'
      ? {
          color: '#111111',
          weight: 3.5,
          opacity: 0.95,
          fillOpacity: 0,
        }
      : {
          color: '#111111',
          weight: 2,
          opacity: 0.85,
          fillOpacity: 0,
        };


  const zoneBoundaryStyle =
    boundaries?.scope?.level ===
    'fireZone'
      ? {
          color: '#111111',
          weight: 3.5,
          opacity: 1,
          fillOpacity: 0,
        }
      : {
          color: '#111111',
          weight: 1.5,
          opacity: 0.8,
          fillOpacity: 0,
          dashArray: '5 4',
        };


  // ==========================================================================
  // INTERFACE
  // ==========================================================================

  return (
    <div
      style={
        styles.app
      }
    >
      {/* LEFT SIDEBAR */}

      <aside
        style={
          styles.sidebar
        }
      >
        <div
          style={{
            fontSize: '17px',
            fontWeight: 'bold',
            marginBottom: '5px',
          }}
        >
          Wildfire Explorer
        </div>


        <div
          style={{
            fontSize: '11px',
            color: '#555',
            marginBottom: '16px',
          }}
        >
          {
            isLoading
              ? 'Loading wildfire data...'
              : displayedFireCount
                ? `${displayedFireCount} fires displayed`
                : 'Historical wildfire data for British Columbia'
          }
        </div>


        {/* DISPLAY MODE */}

        <div
          style={
            styles.section
          }
        >
          <div
            style={
              styles.sectionTitle
            }
          >
            Display
          </div>


          <label
            htmlFor="display-mode"
            style={
              styles.label
            }
          >
            Display mode
          </label>


          <select
            id="display-mode"
            value={
              displayMode
            }
            onChange={(event) => {
              // Prevent geometry from the previous mode appearing under
              // the newly selected mode while its request is loading.
              setWildfireData(null);
              setAnnualSummary(null);

              setDisplayMode(
                event.target.value
              );
            }}
            style={
              styles.field
            }
          >
            <option
              value={
                MODE_OVERVIEW
              }
            >
              Historical Overview
            </option>

            <option
              value={
                MODE_ANNUAL
              }
            >
              Annual Perimeters
            </option>
          </select>


          <div
            style={
              styles.description
            }
          >
            {
              displayMode ===
              MODE_OVERVIEW
                ? 'Shows the complete matching historical record as points.'
                : 'Shows every matching wildfire perimeter for one selected year.'
            }
          </div>
        </div>


        {/* HISTORICAL OVERVIEW CONTROLS */}

        {displayMode ===
          MODE_OVERVIEW && (
          <>
            <div
              style={
                styles.section
              }
            >
              <label
                htmlFor="point-size-input"
                style={
                  styles.label
                }
              >
                Point size
              </label>


              <input
                id="point-size-input"
                type="number"
                min={
                  MIN_POINT_SIZE
                }
                max={
                  MAX_POINT_SIZE
                }
                step="0.01"
                value={
                  pointSizeInput
                }
                onChange={
                  handlePointSizeChange
                }
                onBlur={(event) => {
                  applyPointSize(
                    event.currentTarget.value
                  );
                }}
                onKeyDown={(event) => {
                  if (
                    event.key ===
                    'Enter'
                  ) {
                    applyPointSize(
                      event.currentTarget.value
                    );

                    event.currentTarget.blur();
                  }
                }}
                style={
                  styles.field
                }
              />


              <div
                style={
                  styles.description
                }
              >
                Enter a value from 0.01 to 10. Values are rounded to the nearest hundredth.
              </div>
            </div>


            <div
              style={
                styles.section
              }
            >
              <div
                style={
                  styles.label
                }
              >
                Fire year
              </div>


              <div
                style={{
                  display: 'flex',
                  gap: '8px',
                }}
              >
                <div
                  style={{
                    flex: 1,
                  }}
                >
                  <label
                    htmlFor="min-year"
                    style={
                      styles.subLabel
                    }
                  >
                    From
                  </label>


                  <input
                    id="min-year"
                    type="number"
                    min={
                      MIN_FIRE_YEAR
                    }
                    max={
                      MAX_FIRE_YEAR
                    }
                    placeholder={
                      String(
                        MIN_FIRE_YEAR
                      )
                    }
                    value={
                      minYear
                    }
                    onChange={(event) => {
                      setMinYear(
                        event.target.value
                      );
                    }}
                    style={
                      styles.field
                    }
                  />
                </div>


                <div
                  style={{
                    flex: 1,
                  }}
                >
                  <label
                    htmlFor="max-year"
                    style={
                      styles.subLabel
                    }
                  >
                    To
                  </label>


                  <input
                    id="max-year"
                    type="number"
                    min={
                      MIN_FIRE_YEAR
                    }
                    max={
                      MAX_FIRE_YEAR
                    }
                    placeholder={
                      String(
                        MAX_FIRE_YEAR
                      )
                    }
                    value={
                      maxYear
                    }
                    onChange={(event) => {
                      setMaxYear(
                        event.target.value
                      );
                    }}
                    style={
                      styles.field
                    }
                  />
                </div>
              </div>
            </div>
          </>
        )}


        {/* ANNUAL PERIMETERS YEAR */}

        {displayMode ===
          MODE_ANNUAL && (
          <div
            style={
              styles.section
            }
          >
            <label
              htmlFor="annual-year"
              style={
                styles.label
              }
            >
              Fire year
            </label>


            <input
              id="annual-year"
              type="number"
              min={
                MIN_FIRE_YEAR
              }
              max={
                MAX_FIRE_YEAR
              }
              step="1"
              value={
                annualYear
              }
              onChange={(event) => {
                setAnnualYear(
                  event.target.value
                );
              }}
              style={
                styles.field
              }
            />


            <div
              style={
                styles.description
              }
            >
              Select one year from {MIN_FIRE_YEAR} to {MAX_FIRE_YEAR}.
            </div>
          </div>
        )}


        <hr
          style={
            styles.divider
          }
        />


        {/* WILDFIRE FILTERS */}

        <div
          style={
            styles.sectionTitle
          }
        >
          Wildfire filters
        </div>


        <div
          style={
            styles.section
          }
        >
          <label
            htmlFor="cause-filter"
            style={
              styles.label
            }
          >
            Cause
          </label>


          <select
            id="cause-filter"
            value={
              cause
            }
            onChange={(event) => {
              setCause(
                event.target.value
              );
            }}
            style={
              styles.field
            }
          >
            <option value="">
              All causes
            </option>

            <option value="Person">
              Person
            </option>

            <option value="Lightning">
              Lightning
            </option>

            <option value="Unknown">
              Unknown
            </option>
          </select>
        </div>


        <div
          style={
            styles.section
          }
        >
          <label
            htmlFor="min-size-filter"
            style={
              styles.label
            }
          >
            Minimum size (ha)
          </label>


          <input
            id="min-size-filter"
            type="number"
            min="0"
            step="any"
            placeholder="No minimum"
            value={
              minSize
            }
            onChange={(event) => {
              setMinSize(
                event.target.value
              );
            }}
            style={
              styles.field
            }
          />
        </div>


        <div
          style={
            styles.section
          }
        >
          <label
            htmlFor="max-size-filter"
            style={
              styles.label
            }
          >
            Maximum size (ha)
          </label>


          <input
            id="max-size-filter"
            type="number"
            min="0"
            step="any"
            placeholder="No maximum"
            value={
              maxSize
            }
            onChange={(event) => {
              setMaxSize(
                event.target.value
              );
            }}
            style={
              styles.field
            }
          />
        </div>


        <hr
          style={
            styles.divider
          }
        />


        {/* GEOGRAPHIC EXTENT */}

        <div
          style={
            styles.sectionTitle
          }
        >
          Geographic extent
        </div>


        <div
          style={
            styles.section
          }
        >
          <label
            htmlFor="fire-centre-filter"
            style={
              styles.label
            }
          >
            Fire centre
          </label>


          <select
            id="fire-centre-filter"
            value={
              fireCentre
            }
            onChange={
              handleFireCentreChange
            }
            style={
              styles.field
            }
          >
            <option value="">
              All
            </option>


            {fireCentres.map(
              (centre) => (
                <option
                  key={
                    centre
                  }
                  value={
                    centre
                  }
                >
                  {centre}
                </option>
              )
            )}
          </select>
        </div>


        <div
          style={
            styles.section
          }
        >
          <label
            htmlFor="fire-zone-filter"
            style={
              styles.label
            }
          >
            Fire zone
          </label>


          <select
            id="fire-zone-filter"
            value={
              fireZone
            }
            disabled={
              !fireCentre
            }
            onChange={(event) => {
              setFireZone(
                event.target.value
              );
            }}
            style={{
              ...styles.field,

              cursor:
                fireCentre
                  ? 'pointer'
                  : 'not-allowed',

              opacity:
                fireCentre
                  ? 1
                  : 0.6,
            }}
          >
            {!fireCentre ? (
              <option value="">
                Select a fire centre first
              </option>
            ) : (
              <>
                <option value="">
                  All
                </option>


                {availableFireZones.map(
                  (zone) => (
                    <option
                      key={
                        zone.id
                      }
                      value={
                        zone.fire_zone
                      }
                    >
                      {zone.fire_zone}
                    </option>
                  )
                )}
              </>
            )}
          </select>
        </div>


        {fireZonesError && (
          <div
            style={{
              ...styles.error,
              marginBottom: '10px',
            }}
          >
            Unable to load fire-zone reference data.
          </div>
        )}


        {boundaryError && (
          <div
            style={{
              ...styles.error,
              marginBottom: '10px',
            }}
          >
            Unable to load geographic boundaries.
          </div>
        )}


        {/* ANNUAL SUMMARY */}

        {displayMode ===
          MODE_ANNUAL &&
          annualSummary && (
          <>
            <hr
              style={
                styles.divider
              }
            />


            <div
              style={
                styles.sectionTitle
              }
            >
              Annual summary
            </div>


            <SummaryBox
              title={
                `${annualYear} BC total`
              }
              summary={
                annualSummary.province
              }
            />


            {/* A selected-extent box is only useful after geography has
                actually been narrowed. Otherwise it duplicates BC total. */}

            {(fireCentre || fireZone) && (
              <SummaryBox
                title={
                  fireZone
                    ? fireZone
                    : fireCentre
                }
                summary={
                  annualSummary.displayed
                }
              />
            )}


            <div
              style={{
                fontSize: '12px',
                fontWeight: 'bold',
                marginTop: '14px',
                marginBottom: '8px',
              }}
            >
              By fire centre
            </div>


            {annualSummary.byFireCentre
              ?.filter(
                (summary) =>
                  summary.fireCentre
              )
              .map(
                (summary) => (
                  <SummaryBox
                    key={
                      summary.fireCentre
                    }
                    title={
                      summary.fireCentre
                    }
                    summary={
                      summary
                    }
                  />
                )
              )}
          </>
        )}


        {wildfireError && (
          <>
            <hr
              style={
                styles.divider
              }
            />


            <div
              style={
                styles.error
              }
            >
              Failed to load wildfire data: {wildfireError}
            </div>
          </>
        )}
      </aside>


      {/* MAP */}

      <div
        style={
          styles.mapWrapper
        }
      >
        <MapContainer
          center={[
            53.7,
            -127.6,
          ]}
          zoom={
            INITIAL_MAP_ZOOM
          }
          preferCanvas={
            true
          }
          style={{
            width: '100%',
            height: '100%',
          }}
        >
          <TileLayer
            attribution="&copy; OpenStreetMap contributors"
            url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
          />


          <MapZoomWatcher
            onZoomChange={
              handleZoomChange
            }
          />


          {/* HISTORICAL OVERVIEW POINTS */}

          {displayMode ===
            MODE_OVERVIEW &&
            wildfireData && (
            <GeoJSON
              ref={
                wildfireLayerRef
              }
              key={
                `overview-${wildfireVersion}`
              }
              data={
                wildfireData
              }
              pointToLayer={(
                feature,
                latlng
              ) =>
                createWildfirePoint(
                  feature,
                  latlng,
                  mapZoom,
                  pointSize
                )
              }
              onEachFeature={
                bindWildfirePopup
              }
            />
          )}


          {/* ANNUAL WILDFIRE PERIMETERS */}

          {displayMode ===
            MODE_ANNUAL &&
            wildfireData && (
            <GeoJSON
              key={
                `annual-${wildfireVersion}`
              }
              data={
                wildfireData
              }
              style={{
                color: '#b91c1c',
                weight: 1.5,
                opacity: 0.9,
                fillColor: '#ef4444',
                fillOpacity: 0.28,
              }}
              onEachFeature={
                bindWildfirePopup
              }
            />
          )}


          {/* FIRE-CENTRE REFERENCE OUTLINES
              These are deliberately rendered after wildfire data so the
              black extent lines remain visible above the thematic layer. */}

          {boundaries?.centreBoundaries
            ?.features?.length > 0 && (
            <GeoJSON
              key={
                `centre-${boundaryScopeKey}`
              }
              data={
                boundaries.centreBoundaries
              }
              interactive={
                false
              }
              style={
                centreBoundaryStyle
              }
            />
          )}


          {/* FIRE-ZONE REFERENCE OUTLINES */}

          {boundaries?.zoneBoundaries
            ?.features?.length > 0 && (
            <GeoJSON
              key={
                `zone-${boundaryScopeKey}`
              }
              data={
                boundaries.zoneBoundaries
              }
              interactive={
                false
              }
              style={
                zoneBoundaryStyle
              }
            />
          )}
        </MapContainer>
      </div>
    </div>
  );
}


export default App;
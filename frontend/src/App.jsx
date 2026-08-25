// Main React interface for the BC Historical Wildfire Explorer.
//
// Data flow in this file:
//   1. React state stores the active filters and display mode.
//   2. fetch() requests matching spatial data from the Express API.
//   3. React-Leaflet converts the returned GeoJSON into Leaflet layers.
//   4. User interactions update state, which triggers new API requests or restyles existing map features.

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

const MIN_POINT_SIZE = 0.1;
const MAX_POINT_SIZE = 10;
const DEFAULT_POINT_SIZE = 0.1;

const MODE_OVERVIEW = 'overview';
const MODE_ANNUAL = 'annual';


// ============================================================================
// INTERFACE STYLES
// ============================================================================

// Most interface styling is kept here as React inline-style objects.
// This lets the component reuse the same visual rules without a separate class for each control.
// Global page sizing is handled in index.css.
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

  topSummary: {
    border: '1px solid #dddddd',
    borderRadius: '5px',
    padding: '10px',
    marginBottom: '16px',
    background: '#fafafa',
  },

  topSummaryTitle: {
    fontSize: '13px',
    fontWeight: 'bold',
    color: '#222',
    marginBottom: '7px',
  },

  topSummaryRow: {
    display: 'flex',
    justifyContent: 'space-between',
    gap: '10px',
    fontSize: '11px',
    marginBottom: '4px',
  },

  topSummaryStatus: {
    fontSize: '11px',
    color: '#555',
    lineHeight: 1.35,
  },

  legendYearControl: {
    marginTop: '9px',
    paddingTop: '8px',
    borderTop: '1px solid #e4e4e4',
  },

  legendOption: {
    width: '100%',
    boxSizing: 'border-box',
    border: '1px solid #d7d7d7',
    borderRadius: '5px',
    padding: '9px',
    background: 'white',
    textAlign: 'left',
    fontFamily: 'inherit',
    cursor: 'pointer',
  },

  legendOptionActive: {
    border: '1px solid #777',
    background: '#f6f6f6',
  },

  legendOptionRow: {
    display: 'flex',
    alignItems: 'center',
    gap: '9px',
  },

  legendPointSymbol: {
    flex: '0 0 auto',
    width: '11px',
    height: '11px',
    borderRadius: '50%',
    border: '1px solid #b91c1c',
    background: '#ef4444',
  },

  legendPolygonSymbol: {
    flex: '0 0 auto',
    width: '15px',
    height: '12px',
    border: '1.5px solid #b91c1c',
    background: 'rgba(239, 68, 68, 0.28)',
  },

  legendOptionTitle: {
    fontSize: '13px',
    fontWeight: 'bold',
    color: '#222',
  },

  legendOptionDescription: {
    marginTop: '2px',
    fontSize: '10px',
    color: '#666',
    lineHeight: 1.3,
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

// Restrict a numeric value to a fixed interval.
// Point-size normalization uses this so typed values cannot exceed the supported symbol-size range.
function clamp(value, minimum, maximum) {
  return Math.max(
    minimum,
    Math.min(maximum, value)
  );
}


// Convert a user-entered point-size value to a finite number, clamp it to the allowed range, and round it to one decimal place.
// Invalid text returns null.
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
      ) * 10
    ) / 10
  );
}


// Validate years before they are sent to the API.
// The backend validates them again, but checking here avoids unnecessary requests while a user is typing.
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


// Format numeric summary values for display while gracefully handling missing or non-numeric values returned by the API.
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

// Escape values before inserting them into the HTML string used by Leaflet popups.
// This prevents attribute/data text from being interpreted as markup.
function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}


// Standardize popup display values so null, undefined, and blank attributes appear as a readable fallback rather than as empty fields.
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


function formatFireSize(value) {
  const numericValue = Number(value);

  if (!Number.isFinite(numericValue)) {
    return 'Not available';
  }


  return `${numericValue.toLocaleString()} ha`;
}


// Build the HTML shown when a wildfire feature is clicked.
// The same popup structure is reused for both point and polygon representations.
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


// React-Leaflet calls this once for each GeoJSON feature.
// It attaches the wildfire information popup to the underlying Leaflet layer.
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

// Use progressively larger point symbols as the map is zoomed in.
// This keeps province-wide points visible without making them overwhelming at small scales.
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


// Combine zoom-dependent sizing with the user-controlled point-size multiplier.
// The outline is hidden for extremely small symbols to avoid visual clutter.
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


// Convert a GeoJSON point into a Leaflet circle marker using the current zoom and user-selected point-size multiplier.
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

// Small helper component that listens to Leaflet's zoomend event.
// It renders nothing itself; its only job is to report the new zoom level back to App.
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
// APPLICATION
// ============================================================================

// App coordinates the complete interface: filters, API requests, derived summary values, and the Leaflet layers displayed on the map.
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
  //
  // useRef is used for values that must persist across renders without causing a render themselves.
  // The layer ref supports direct Leaflet restyling, while request/generation refs prevent older network responses from overwriting a newer filter selection.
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

  // Derive the unique list of fire centres from the fire-zone reference table.
  // useMemo avoids rebuilding the list on renders where fireZones has not changed.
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


  // A fire zone belongs to a fire centre, so only zones inside the selected centre are offered in the second geographic dropdown.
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


  // The specific-year selector always remains visible in the legend.
  // Its available values follow the year range selected in the Filters section.
  const availableSpecificYears =
    useMemo(
      () => {
        const lowerYear =
          minYear === ''
            ? MIN_FIRE_YEAR
            : isValidYear(minYear)
              ? Number(minYear)
              : MIN_FIRE_YEAR;

        const upperYear =
          maxYear === ''
            ? MAX_FIRE_YEAR
            : isValidYear(maxYear)
              ? Number(maxYear)
              : MAX_FIRE_YEAR;

        if (lowerYear > upperYear) {
          return [];
        }

        return Array.from(
          {
            length:
              upperYear -
              lowerYear +
              1,
          },
          (_, index) =>
            upperYear - index
        );
      },
      [
        minYear,
        maxYear,
      ]
    );


  // Keep the selected specific year inside the currently filtered year range.
  useEffect(() => {
    if (
      availableSpecificYears.length === 0
    ) {
      return;
    }

    const numericAnnualYear =
      Number(annualYear);

    if (
      availableSpecificYears.includes(
        numericAnnualYear
      )
    ) {
      return;
    }

    setAnnualYear(
      String(
        availableSpecificYears[0]
      )
    );
  }, [
    annualYear,
    availableSpecificYears,
  ]);


  // ==========================================================================
  // LOAD FIRE-ZONE REFERENCE DATA
  // ==========================================================================

  // Load the small fire-zone reference table once when the application starts.
  // AbortController cancels the request if the component unmounts before it ends.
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
  // Even if an older network request somehow completes after it has been aborted, it is forbidden from updating state unless its generation still matches the most recent request.
  //
  // The old geometry is cleared immediately so a previous selection is never displayed as though it belongs to the new dropdown selection.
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
      // Translate the current geographic selection into query parameters that the Express boundary endpoint understands.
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

  // Central data-loading function for both map modes.
  // It validates the active inputs, builds the appropriate API URL, cancels any previous fire request, and accepts only the newest response.
  const loadWildfireData =
    useCallback(
      async () => {
        // Historical Overview may use blank years, but a partially typed year should not trigger an API request.
        // Annual mode always requires one complete four-digit year.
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


        // Shared filters are encoded once here, then the mode-specific year settings below determine which API endpoint receives them.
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


        // Historical Overview requests representative points for a year range;
        // Annual mode requests complete mapped perimeters for one specific year.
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
              `Fire-data request failed with status ${response.status}.`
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


          // Store the returned GeoJSON. wildfireVersion deliberately changes the React key so the GeoJSON layer is recreated for each completed request.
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
            'Fire response:',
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
            'Failed to load fire data:',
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


  // Re-run the fire-data request whenever loadWildfireData is recreated because one of its filter or mode dependencies changed.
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

  // Restyle existing Leaflet point layers directly when zoom or point size changes.
  // This is cheaper than re-fetching the same wildfire records.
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


  // Finalize the point-size input (for example on blur/commit), normalize the value, synchronize the text field, and immediately restyle map points.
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


  // While the user is typing, preserve the raw text in the input.
  // Valid numeric values are applied immediately; blank/partial values are allowed temporarily.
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

  // Track the current Leaflet zoom.
  // Only point mode needs symbol resizing;
  // polygon geometry is unaffected by this value.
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
  // LEGEND SELECTION
  // ==========================================================================

  // Switch between the historical point overview and annual perimeter view.
  // Existing geometry is cleared first so old data is not shown under a new mode.
  const handleDisplayModeChange =
    useCallback(
      (nextMode) => {
        if (
          nextMode ===
          displayMode
        ) {
          return;
        }


        // Prevent geometry and summary values from the previous representation appearing under the newly selected legend option while loading.
        setWildfireData(null);
        setAnnualSummary(null);

        setDisplayMode(
          nextMode
        );
      },
      [
        displayMode,
      ]
    );


  // ==========================================================================
  // GEOGRAPHIC SELECTION
  // ==========================================================================

  // Updating the parent fire centre also clears any previously selected zone, because that zone may not belong to the newly selected centre.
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

  // Convert API summary/feature values into the strings displayed in the sidebar.
  // These calculations do not change the underlying spatial data.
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


  const activeAnnualSummary =
    displayMode ===
      MODE_ANNUAL &&
    annualSummary
      ? (
          annualSummary.displayed ||
          annualSummary.province ||
          null
        )
      : null;


  // In Historical Overview mode, sum the size attribute of the returned point features to produce the displayed area-burned total for the active filters.
  const overviewAreaBurnedHa =
    useMemo(
      () => {
        if (
          displayMode !== MODE_OVERVIEW ||
          !Array.isArray(
            wildfireData?.features
          )
        ) {
          return null;
        }

        return wildfireData.features.reduce(
          (total, feature) => {
            const sizeHa =
              Number(
                feature?.properties?.size_ha
              );

            return Number.isFinite(sizeHa)
              ? total + sizeHa
              : total;
          },
          0
        );
      },
      [
        displayMode,
        wildfireData,
      ]
    );


  const displayedAreaBurned =
    displayMode === MODE_ANNUAL
      ? (
          activeAnnualSummary &&
          Number.isFinite(
            Number(
              activeAnnualSummary.totalAreaHa
            )
          )
            ? formatNumber(
                activeAnnualSummary.totalAreaHa,
                1
              )
            : null
        )
      : (
          Number.isFinite(
            overviewAreaBurnedHa
          )
            ? formatNumber(
                overviewAreaBurnedHa,
                1
              )
            : null
        );


  // The Leaflet key is derived from the response that actually arrived, rather than the dropdown value that initiated the request.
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
      {/* LEFT SIDEBAR: summary, legend controls, and all user filters. */}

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
          BC Historical Wildfire Explorer
        </div>


        <div
          style={
            styles.topSummary
          }
        >
          <div
            style={
              styles.topSummaryTitle
            }
          >
            Summary
          </div>


          {isLoading ? (
            <div
              style={
                styles.topSummaryStatus
              }
            >
              <div
                style={{
                  fontWeight: 'bold',
                  marginBottom: '3px',
                }}
              >
                Loading historical fire data...
              </div>

              <div
                style={{
                  fontSize: '10px',
                  color: '#777',
                }}
              >
                The data service may take about a minute to start after a period of inactivity.
              </div>
            </div>
          ) : (
            <>
              <div
                style={
                  styles.topSummaryRow
                }
              >
                <span>Fires</span>
                <strong>
                  {displayedFireCount ??
                    'Not available'}
                </strong>
              </div>


              <div
                style={{
                  ...styles.topSummaryRow,
                  marginBottom: 0,
                }}
              >
                <span>Area burned</span>
                <strong>
                  {displayedAreaBurned
                    ? `${displayedAreaBurned} ha`
                    : 'Not available'}
                </strong>
              </div>
            </>
          )}
        </div>


        {/* SELECTABLE LEGEND: also switches between point and perimeter modes. */}

        <div
          style={
            styles.sectionTitle
          }
        >
          Legend
        </div>


        <div
          style={
            styles.section
          }
        >
          <button
            type="button"
            aria-pressed={
              displayMode ===
              MODE_OVERVIEW
            }
            onClick={() => {
              handleDisplayModeChange(
                MODE_OVERVIEW
              );
            }}
            style={{
              ...styles.legendOption,
              ...(displayMode ===
                MODE_OVERVIEW
                ? styles.legendOptionActive
                : {}),
              marginBottom: '7px',
            }}
          >
            <div
              style={
                styles.legendOptionRow
              }
            >
              <span
                aria-hidden="true"
                style={
                  styles.legendPointSymbol
                }
              />

              <div>
                <div
                  style={
                    styles.legendOptionTitle
                  }
                >
                  Fire point
                </div>

                <div
                  style={
                    styles.legendOptionDescription
                  }
                >
                  Representative point derived from each recorded fire polygon
                </div>
              </div>
            </div>
          </button>


          <div
            role="button"
            tabIndex={0}
            aria-pressed={
              displayMode ===
              MODE_ANNUAL
            }
            onClick={() => {
              handleDisplayModeChange(
                MODE_ANNUAL
              );
            }}
            onKeyDown={(event) => {
              if (
                event.key === 'Enter' ||
                event.key === ' '
              ) {
                event.preventDefault();
                handleDisplayModeChange(
                  MODE_ANNUAL
                );
              }
            }}
            style={{
              ...styles.legendOption,
              ...(displayMode ===
                MODE_ANNUAL
                ? styles.legendOptionActive
                : {}),
            }}
          >
            <div
              style={
                styles.legendOptionRow
              }
            >
              <span
                aria-hidden="true"
                style={
                  styles.legendPolygonSymbol
                }
              />

              <div>
                <div
                  style={
                    styles.legendOptionTitle
                  }
                >
                  Fire polygon
                </div>

                <div
                  style={
                    styles.legendOptionDescription
                  }
                >
                  Mapped fire perimeters for the selected year
                </div>
              </div>
            </div>


            <div
              style={
                styles.legendYearControl
              }
              onClick={(event) => {
                event.stopPropagation();
              }}
              onKeyDown={(event) => {
                event.stopPropagation();
              }}
            >
              <label
                htmlFor="annual-year"
                style={
                  styles.subLabel
                }
              >
                Year
              </label>


              <select
                id="annual-year"
                value={
                  annualYear
                }
                disabled={
                  availableSpecificYears.length === 0
                }
                onChange={(event) => {
                  setAnnualYear(
                    event.target.value
                  );

                  handleDisplayModeChange(
                    MODE_ANNUAL
                  );
                }}
                style={
                  styles.field
                }
              >
                {availableSpecificYears.map(
                  (year) => (
                    <option
                      key={year}
                      value={year}
                    >
                      {year}
                    </option>
                  )
                )}
              </select>
            </div>
          </div>


          <div
            style={{
              marginTop: '13px',
            }}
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
              step="0.1"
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
              Adjusts point symbols from 0.1 to 10 in increments of 0.1.
            </div>
          </div>
        </div>


        <hr
          style={
            styles.divider
          }
        />


        {/* FILTERS */}

        <div
          style={
            styles.sectionTitle
          }
        >
          Filters
        </div>


        {/* FIRE YEAR RANGE */}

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

        {/* CAUSE */}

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


        {/* SIZE */}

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
            Size (ha)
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
                htmlFor="min-size-filter"
                style={
                  styles.subLabel
                }
              >
                Minimum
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
              style={{
                flex: 1,
              }}
            >
              <label
                htmlFor="max-size-filter"
                style={
                  styles.subLabel
                }
              >
                Maximum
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
          </div>
        </div>


        {/* FIRE CENTRE */}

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


        {/* FIRE ZONE */}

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


        {wildfireError && (
          <div
            style={
              styles.error
            }
          >
            Failed to load fire data: {wildfireError}
          </div>
        )}
      </aside>


      {/* MAP: React-Leaflet renders the base map, wildfire data, and reference boundaries. */}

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


          {/* HISTORICAL OVERVIEW POINTS: representative point for every matched fire record. */}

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


          {/* ANNUAL WILDFIRE PERIMETERS: full polygon geometry for the selected year. */}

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

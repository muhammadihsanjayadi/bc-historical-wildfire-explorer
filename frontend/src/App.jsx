import {
  useCallback,
  useEffect,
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

const MIN_POINT_SIZE = 0.01;
const MAX_POINT_SIZE = 10;
const DEFAULT_POINT_SIZE = 0.2;


// ============================================================================
// REUSABLE INTERFACE STYLES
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
    flex: '0 0 270px',
    width: '270px',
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
    marginBottom: '14px',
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
};


// ============================================================================
// NUMBER HELPERS
// ============================================================================

function clamp(
  value,
  minimum,
  maximum
) {
  return Math.max(
    minimum,
    Math.min(
      maximum,
      value
    )
  );
}


function normalizePointSize(value) {
  const numericValue =
    Number(value);

  if (
    !Number.isFinite(
      numericValue
    )
  ) {
    return null;
  }

  return (
    Math.round(
      clamp(
        numericValue,
        MIN_POINT_SIZE,
        MAX_POINT_SIZE
      ) *
      100
    ) /
    100
  );
}


function formatPointSize(value) {
  const normalized =
    normalizePointSize(value);

  if (
    normalized === null
  ) {
    return String(
      DEFAULT_POINT_SIZE
    );
  }

  return String(
    normalized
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

  const text =
    String(value);

  if (
    /^\d{4}-\d{2}-\d{2}/.test(
      text
    )
  ) {
    return escapeHtml(
      text.slice(
        0,
        10
      )
    );
  }

  return escapeHtml(text);
}


function formatFireSize(value) {
  if (
    value === null ||
    value === undefined ||
    value === ''
  ) {
    return 'Not available';
  }

  const numericValue =
    Number(value);

  if (
    !Number.isFinite(
      numericValue
    )
  ) {
    return displayValue(value);
  }

  return `${numericValue.toLocaleString()} ha`;
}


// ============================================================================
// POINT STYLING
// ============================================================================
//
// Every matching wildfire remains loaded at every zoom level.
//
// Zoom controls the automatic base radius.
//
// Point size is a user-controlled multiplier applied to that radius.
//
// Point size never changes which wildfire records are loaded.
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


function getPointStyle(
  zoom,
  sizeHa,
  pointSize
) {
  let radius =
    getBasePointRadius(
      zoom
    ) *
    pointSize;


  // Give exceptionally large fires a small visual emphasis at closer zooms.

  const numericSize =
    Number(sizeHa);

  if (
    zoom >= 7 &&
    Number.isFinite(
      numericSize
    ) &&
    numericSize >= 10000
  ) {
    radius *= 1.1;
  }


  // Extremely small points do not need an outline.

  const weight =
    radius < 0.4
      ? 0
      : Math.min(
          1,
          radius * 0.18
        );


  return {
    radius,
    weight,
  };
}


function createWildfirePoint(
  feature,
  latlng,
  zoom,
  pointSize
) {
  const properties =
    feature.properties || {};

  const pointStyle =
    getPointStyle(
      zoom,
      properties.size_ha,
      pointSize
    );

  return L.circleMarker(
    latlng,
    {
      radius:
        pointStyle.radius,

      color:
        '#b91c1c',

      weight:
        pointStyle.weight,

      opacity:
        0.9,

      fillColor:
        '#ef4444',

      fillOpacity:
        0.72,

      interactive:
        true,
    }
  );
}


// ============================================================================
// WILDFIRE POPUP
// ============================================================================

function bindWildfirePopup(
  feature,
  layer
) {
  const properties =
    feature.properties || {};

  const popupContent = `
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

  layer.bindPopup(
    popupContent,
    {
      maxWidth: 320,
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
// APPLICATION
// ============================================================================

function App() {
  // --------------------------------------------------------------------------
  // WILDFIRE DATA
  // --------------------------------------------------------------------------

  const [
    wildfires,
    setWildfires,
  ] = useState(null);

  const [
    geoJsonVersion,
    setGeoJsonVersion,
  ] = useState(0);

  const [
    isLoading,
    setIsLoading,
  ] = useState(false);

  const [
    error,
    setError,
  ] = useState(null);


  // --------------------------------------------------------------------------
  // MAP DISPLAY
  // --------------------------------------------------------------------------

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
    String(
      DEFAULT_POINT_SIZE
    )
  );

  const wildfireLayerRef =
    useRef(null);


  // --------------------------------------------------------------------------
  // FILTERS
  // --------------------------------------------------------------------------

  const [
    cause,
    setCause,
  ] = useState('');

  const [
    minYear,
    setMinYear,
  ] = useState('');

  const [
    maxYear,
    setMaxYear,
  ] = useState('');

  const [
    minSize,
    setMinSize,
  ] = useState('');

  const [
    fireZone,
    setFireZone,
  ] = useState('');


  // --------------------------------------------------------------------------
  // FIRE-ZONE REFERENCE DATA
  // --------------------------------------------------------------------------

  const [
    fireZones,
    setFireZones,
  ] = useState([]);

  const [
    fireZonesError,
    setFireZonesError,
  ] = useState(null);


  // --------------------------------------------------------------------------
  // ACTIVE WILDFIRE REQUEST
  // --------------------------------------------------------------------------

  const requestControllerRef =
    useRef(null);


  // ==========================================================================
  // LOAD FIRE ZONES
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
      } catch (requestError) {
        if (
          requestError.name ===
          'AbortError'
        ) {
          return;
        }

        console.error(
          'Failed to load fire zones:',
          requestError
        );

        setFireZonesError(
          requestError.message
        );
      }
    }


    loadFireZones();


    return () => {
      controller.abort();
    };
  }, []);


  // ==========================================================================
  // LOAD WILDFIRE POINTS
  // ==========================================================================

  const loadWildfirePoints =
    useCallback(
      async () => {
        const minYearIsIncomplete =
          minYear !== '' &&
          !/^\d{4}$/.test(
            minYear
          );

        const maxYearIsIncomplete =
          maxYear !== '' &&
          !/^\d{4}$/.test(
            maxYear
          );

        if (
          minYearIsIncomplete ||
          maxYearIsIncomplete
        ) {
          return;
        }


        if (
          requestControllerRef.current
        ) {
          requestControllerRef.current.abort();
        }

        const controller =
          new AbortController();

        requestControllerRef.current =
          controller;


        const parameters =
          new URLSearchParams();


        if (cause) {
          parameters.set(
            'cause',
            cause
          );
        }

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

        if (
          minSize !== ''
        ) {
          parameters.set(
            'minSize',
            minSize
          );
        }

        if (fireZone) {
          parameters.set(
            'fireZone',
            fireZone
          );
        }


        const queryString =
          parameters.toString();

        const requestUrl =
          queryString
            ? `/api/fire-points?${queryString}`
            : '/api/fire-points';


        try {
          setError(null);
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
              `Wildfire point request failed with status ${response.status}.`
            );
          }

          const data =
            await response.json();

          if (
            !controller.signal.aborted
          ) {
            setWildfires(
              data
            );

            setGeoJsonVersion(
              (currentVersion) =>
                currentVersion + 1
            );

            console.log(
              'Wildfire point response:',
              {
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
          }
        } catch (requestError) {
          if (
            requestError.name ===
            'AbortError'
          ) {
            return;
          }

          console.error(
            'Failed to load wildfire point data:',
            requestError
          );

          setError(
            requestError.message
          );
        } finally {
          if (
            requestControllerRef.current ===
              controller &&
            !controller.signal.aborted
          ) {
            setIsLoading(
              false
            );
          }
        }
      },

      [
        cause,
        minYear,
        maxYear,
        minSize,
        fireZone,
      ]
    );


  useEffect(() => {
    loadWildfirePoints();

    return () => {
      if (
        requestControllerRef.current
      ) {
        requestControllerRef.current.abort();
      }
    };
  }, [
    loadWildfirePoints,
  ]);


  // ==========================================================================
  // UPDATE EXISTING POINT SYMBOLS
  // ==========================================================================

  const updatePointStyles =
    useCallback(
      (
        zoom,
        multiplier
      ) => {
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

            const properties =
              layer.feature?.properties ||
              {};

            const pointStyle =
              getPointStyle(
                zoom,
                properties.size_ha,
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


  // ==========================================================================
  // POINT-SIZE INPUT
  // ==========================================================================
  //
  // The native number input provides:
  //
  //   up arrow
  //   down arrow
  //   continuous change while an arrow is held
  //
  // Valid values are 0.01 through 10.
  //
  // Manual values are rounded to the nearest hundredth when committed.
  // ==========================================================================

  const applyPointSize =
    useCallback(
      (rawValue) => {
        const normalizedValue =
          normalizePointSize(
            rawValue
          );

        if (
          normalizedValue === null
        ) {
          setPointSizeInput(
            formatPointSize(
              pointSize
            )
          );

          return;
        }

        setPointSize(
          normalizedValue
        );

        setPointSizeInput(
          formatPointSize(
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


        // Empty input is allowed while the user is typing.

        if (
          rawValue === ''
        ) {
          return;
        }


        const numericValue =
          Number(rawValue);


        // Apply immediately while the browser's up/down control is being used.
        //
        // This is what allows continuous map resizing while an arrow is held.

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
        setMapZoom(
          zoom
        );

        updatePointStyles(
          zoom,
          pointSize
        );
      },
      [
        pointSize,
        updatePointStyles,
      ]
    );


  // ==========================================================================
  // DISPLAY COUNT
  // ==========================================================================

  const displayedFireCount =
    wildfires &&
    Number.isFinite(
      Number(
        wildfires.returned
      )
    )
      ? Number(
          wildfires.returned
        ).toLocaleString()
      : null;


  // ==========================================================================
  // INTERFACE
  // ==========================================================================
  //
  // The sidebar and map are separate physical areas.
  //
  // Because the sidebar is not overlaid on the Leaflet map, interacting with
  // any control cannot accidentally drag or zoom the map underneath it.
  // ==========================================================================

  return (
    <div
      style={
        styles.app
      }
    >
      {/* ================================================================== */}
      {/* LEFT CONTROL PANEL                                                 */}
      {/* ================================================================== */}

      <aside
        style={
          styles.sidebar
        }
      >
        <div
          style={{
            fontSize: '16px',
            fontWeight: 'bold',
            marginBottom: '5px',
          }}
        >
          Wildfire Filters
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
              ? 'Loading statewide wildfire record...'
              : displayedFireCount
                ? `${displayedFireCount} fires displayed`
                : 'Statewide wildfire overview'
          }
        </div>


        {/* ---------------------------------------------------------------- */}
        {/* POINT SIZE                                                       */}
        {/* ---------------------------------------------------------------- */}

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


        {/* ---------------------------------------------------------------- */}
        {/* CAUSE                                                            */}
        {/* ---------------------------------------------------------------- */}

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


        {/* ---------------------------------------------------------------- */}
        {/* FIRE YEAR                                                        */}
        {/* ---------------------------------------------------------------- */}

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
                htmlFor="min-year-filter"
                style={
                  styles.subLabel
                }
              >
                From
              </label>


              <input
                id="min-year-filter"
                type="number"
                min="1917"
                max="2022"
                placeholder="1917"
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
                htmlFor="max-year-filter"
                style={
                  styles.subLabel
                }
              >
                To
              </label>


              <input
                id="max-year-filter"
                type="number"
                min="1917"
                max="2022"
                placeholder="2022"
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


        {/* ---------------------------------------------------------------- */}
        {/* MINIMUM FIRE SIZE                                                */}
        {/* ---------------------------------------------------------------- */}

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


        {/* ---------------------------------------------------------------- */}
        {/* FIRE ZONE                                                        */}
        {/* ---------------------------------------------------------------- */}

        <div>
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
            onChange={(event) => {
              setFireZone(
                event.target.value
              );
            }}
            style={
              styles.field
            }
          >
            <option value="">
              All fire zones
            </option>


            {fireZones.map(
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
                  {' — '}
                  {zone.fire_centre}
                </option>
              )
            )}
          </select>


          {fireZonesError && (
            <div
              style={{
                marginTop: '5px',
                fontSize: '11px',
                color: '#b91c1c',
              }}
            >
              Unable to load fire zones.
            </div>
          )}
        </div>
      </aside>


      {/* ================================================================== */}
      {/* MAP                                                                */}
      {/* ================================================================== */}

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


          {wildfires && (
            <GeoJSON
              ref={
                wildfireLayerRef
              }

              key={
                geoJsonVersion
              }

              data={
                wildfires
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


          {error && (
            <div
              style={{
                position: 'absolute',
                top: '10px',
                left: '50px',
                zIndex: 1000,
                background: 'white',
                padding: '8px 12px',
                borderRadius: '4px',
                boxShadow: '0 1px 5px rgba(0, 0, 0, 0.25)',
              }}
            >
              Failed to load wildfire data: {error}
            </div>
          )}
        </MapContainer>
      </div>
    </div>
  );
}


export default App;
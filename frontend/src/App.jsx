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

import 'leaflet/dist/leaflet.css';


// ============================================================================
// MAP VIEWPORT WATCHER
// ============================================================================
//
// This component lives inside MapContainer.
//
// Its job is to determine the geographic extent currently visible to the
// user and report that extent back to the main application.
//
// The API accepts the viewport as four EPSG:4326 coordinates:
//
//   west  = minimum longitude
//   south = minimum latitude
//   east  = maximum longitude
//   north = maximum latitude
//
// Bounds are reported:
//
//   1. when the map first loads
//   2. after the user finishes panning
//   3. after the user finishes zooming
//
// This allows PostGIS to return only wildfire polygons that intersect the
// area currently visible on the map.
// ============================================================================

function MapViewportWatcher({ onViewportChange }) {
  const map = useMapEvents({
    moveend() {
      const bounds = map.getBounds();

      onViewportChange({
        west: bounds.getWest(),
        south: bounds.getSouth(),
        east: bounds.getEast(),
        north: bounds.getNorth(),
      });
    },
  });


  // --------------------------------------------------------------------------
  // REPORT THE INITIAL MAP EXTENT
  // --------------------------------------------------------------------------
  //
  // Without this effect, wildfire data would not be requested until the user
  // manually moved the map for the first time.
  //
  // onViewportChange can also change when a filter changes. That is useful:
  // the effect will report the current bounds again, causing the wildfire
  // request to refresh using the newly selected filter.
  // --------------------------------------------------------------------------

  useEffect(() => {
    const bounds = map.getBounds();

    onViewportChange({
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    });
  }, [map, onViewportChange]);


  // This component performs map logic only and draws nothing itself.

  return null;
}


// ============================================================================
// MAIN APPLICATION
// ============================================================================

function App() {
  // ==========================================================================
  // MAP DATA STATE
  // ==========================================================================

  // GeoJSON FeatureCollection currently displayed on the map.

  const [wildfires, setWildfires] = useState(null);


  // Incrementing this value forces React Leaflet to rebuild the GeoJSON layer
  // whenever a new API response is received.

  const [geoJsonVersion, setGeoJsonVersion] = useState(0);


  // Stores a user-visible error if the wildfire request fails.

  const [error, setError] = useState(null);


  // ==========================================================================
  // FILTER STATE
  // ==========================================================================

  // Selected wildfire cause.
  //
  // An empty string represents "All causes".
  //
  // The historical wildfire dataset contains three cause categories:
  //
  //   Person
  //   Lightning
  //   Unknown
  //
  // The backend already accepts a "cause" query parameter, so this state can
  // be passed directly into the existing /api/fire-map request.

  const [cause, setCause] = useState('');


  // ==========================================================================
  // NETWORK REQUEST TRACKING
  // ==========================================================================

  // Stores the AbortController for the current wildfire request.
  //
  // Suppose the user quickly pans across the map several times. A previous
  // request may still be running when a newer one begins.
  //
  // Cancelling the older request prevents an outdated response from
  // overwriting data from the newest viewport.

  const requestControllerRef = useRef(null);


  // ==========================================================================
  // LOAD WILDFIRES FOR THE CURRENT VIEWPORT
  // ==========================================================================

  const loadWildfiresForViewport = useCallback(
    async (viewport) => {
      // ----------------------------------------------------------------------
      // CANCEL THE PREVIOUS REQUEST
      // ----------------------------------------------------------------------

      if (requestControllerRef.current) {
        requestControllerRef.current.abort();
      }


      // Create a controller for the new request.

      const controller = new AbortController();

      requestControllerRef.current = controller;


      // ----------------------------------------------------------------------
      // BUILD THE SPATIAL QUERY
      // ----------------------------------------------------------------------
      //
      // Every request contains the current Leaflet viewport.
      //
      // Example:
      //
      // /api/fire-map
      //   ?west=-120.5
      //   &south=49.0
      //   &east=-119.0
      //   &north=50.0
      //   &limit=1000
      //
      // If a wildfire cause has been selected, we will additionally send:
      //
      //   &cause=Lightning
      //
      // If "All causes" is selected, the cause parameter is omitted entirely.
      // ----------------------------------------------------------------------

      const parameters = new URLSearchParams({
        west: String(viewport.west),
        south: String(viewport.south),
        east: String(viewport.east),
        north: String(viewport.north),

        // Temporary safety ceiling for interactive mapping.
        //
        // At detailed zoom levels the spatial filter normally reduces the
        // result below this limit.
        limit: '1000',
      });


      // Add the cause filter only when a specific cause is selected.

      if (cause) {
        parameters.set('cause', cause);
      }


      try {
        // Remove any previous error before starting the new request.

        setError(null);


        // --------------------------------------------------------------------
        // REQUEST DATA FROM THE EXPRESS API
        // --------------------------------------------------------------------
        //
        // Vite proxies "/api" to the Express backend on port 3001.
        //
        // The browser therefore communicates with:
        //
        //   /api/fire-map
        //
        // rather than hard-coding the backend host and port in the component.
        // --------------------------------------------------------------------

        const response = await fetch(
          `/api/fire-map?${parameters.toString()}`,
          {
            signal: controller.signal,
          }
        );


        // Treat non-successful HTTP responses as application errors.

        if (!response.ok) {
          throw new Error(
            `Wildfire request failed with status ${response.status}.`
          );
        }


        // Convert the API response into a JavaScript object.

        const data = await response.json();


        // --------------------------------------------------------------------
        // UPDATE THE MAP
        // --------------------------------------------------------------------
        //
        // Only update state if this request is still the active request.
        // --------------------------------------------------------------------

        if (!controller.signal.aborted) {
          setWildfires(data);

          setGeoJsonVersion(
            (currentVersion) => currentVersion + 1
          );


          // Temporary development information.
          //
          // This is useful while we build the explorer because we can verify
          // that spatial and attribute filters are actually reaching PostGIS.

          console.log(
            'Wildfire viewport response:',
            {
              matched: data.matched,
              returned: data.returned,
              truncated: data.truncated,
              filters: data.filters,
            }
          );
        }
      } catch (requestError) {
        // AbortError is expected when another map request supersedes this one.
        // It should not be displayed to the user as an error.

        if (requestError.name === 'AbortError') {
          return;
        }


        // Keep the detailed error available to us during development.

        console.error(
          'Failed to load wildfire map data:',
          requestError
        );


        // Show a simpler message to the map user.

        setError(requestError.message);
      }
    },

    // If the cause filter changes, create a new version of this function.
    //
    // That propagates through handleViewportChange and causes the viewport
    // watcher to report the existing bounds again, refreshing the map with
    // the selected cause.

    [cause]
  );


  // ==========================================================================
  // MAP VIEWPORT CHANGE HANDLER
  // ==========================================================================

  const handleViewportChange = useCallback(
    (viewport) => {
      console.log(
        'Map viewport changed:',
        viewport
      );

      loadWildfiresForViewport(viewport);
    },
    [loadWildfiresForViewport]
  );


  // ==========================================================================
  // APPLICATION INTERFACE
  // ==========================================================================

  return (
    <MapContainer
      // Approximate geographic centre of British Columbia.

      center={[53.7, -127.6]}


      // Province-level initial view.

      zoom={5}


      // Make the map fill the browser window.

      style={{
        height: '100vh',
        width: '100%',
      }}
    >
      {/* ================================================================== */}
      {/* BASEMAP                                                            */}
      {/* ================================================================== */}

      <TileLayer
        attribution="&copy; OpenStreetMap contributors"
        url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
      />


      {/* ================================================================== */}
      {/* MAP VIEWPORT WATCHER                                               */}
      {/* ================================================================== */}

      <MapViewportWatcher
        onViewportChange={handleViewportChange}
      />


      {/* ================================================================== */}
      {/* EXPLORER CONTROLS                                                  */}
      {/* ================================================================== */}
      {/*
        This is the beginning of the actual wildfire explorer interface.

        For now it contains only the Cause filter.

        Later we can extend this same panel with:

          - minimum year
          - maximum year
          - minimum fire size
          - fire zone

        without changing the overall map architecture.
      */}

      <div
        style={{
          position: 'absolute',
          top: '12px',
          right: '12px',
          zIndex: 1000,
          width: '220px',
          background: 'white',
          padding: '14px',
          borderRadius: '6px',
          boxShadow: '0 1px 5px rgba(0, 0, 0, 0.35)',
          fontFamily: 'Arial, sans-serif',
        }}
      >
        <div
          style={{
            fontSize: '16px',
            fontWeight: 'bold',
            marginBottom: '12px',
          }}
        >
          Wildfire Filters
        </div>


        {/* ---------------------------------------------------------------- */}
        {/* FIRE CAUSE                                                       */}
        {/* ---------------------------------------------------------------- */}

        <label
          htmlFor="cause-filter"
          style={{
            display: 'block',
            fontSize: '13px',
            fontWeight: 'bold',
            marginBottom: '5px',
          }}
        >
          Cause
        </label>

        <select
          id="cause-filter"
          value={cause}
          onChange={(event) => {
            setCause(event.target.value);
          }}
          style={{
            width: '100%',
            padding: '7px',
            fontSize: '14px',
          }}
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


      {/* ================================================================== */}
      {/* HISTORICAL WILDFIRE POLYGONS                                       */}
      {/* ================================================================== */}

      {wildfires && (
        <GeoJSON
          // A new key causes React Leaflet to rebuild the layer after each
          // successful API response.

          key={geoJsonVersion}


          // The API response itself is a GeoJSON FeatureCollection.

          data={wildfires}


          // Temporary wildfire styling.
          //
          // We can later style by year, cause, selection state, or another
          // wildfire characteristic.

          style={{
            color: '#b91c1c',
            weight: 1,
            fillColor: '#ef4444',
            fillOpacity: 0.35,
          }}
        />
      )}


      {/* ================================================================== */}
      {/* API ERROR MESSAGE                                                  */}
      {/* ================================================================== */}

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
            fontFamily: 'Arial, sans-serif',
          }}
        >
          Failed to load wildfire data: {error}
        </div>
      )}
    </MapContainer>
  );
}


export default App;
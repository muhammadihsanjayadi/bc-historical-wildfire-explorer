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
// It reports the visible map bounds:
//   west
//   south
//   east
//   north
//
// once when the map first loads and again whenever the user finishes
// panning or zooming.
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


  // Run once when the map becomes available so the initial viewport
  // also receives wildfire data without requiring the user to move the map.

  useEffect(() => {
    const bounds = map.getBounds();

    onViewportChange({
      west: bounds.getWest(),
      south: bounds.getSouth(),
      east: bounds.getEast(),
      north: bounds.getNorth(),
    });
  }, [map, onViewportChange]);


  // This component performs map logic only.
  // It does not render anything on the screen.

  return null;
}


// ============================================================================
// MAIN APPLICATION
// ============================================================================

function App() {
  // The GeoJSON FeatureCollection currently displayed on the map.

  const [wildfires, setWildfires] = useState(null);


  // Used to force React Leaflet to rebuild the GeoJSON layer whenever
  // a new API response arrives.

  const [geoJsonVersion, setGeoJsonVersion] = useState(0);


  // Stores a user-visible API error message.

  const [error, setError] = useState(null);


  // Keep track of the current network request.
  //
  // If the user moves the map again before the previous request finishes,
  // we can cancel the old request instead of letting an outdated response
  // overwrite the newest map data.

  const requestControllerRef = useRef(null);


  // ==========================================================================
  // LOAD WILDFIRES FOR THE CURRENT VIEWPORT
  // ==========================================================================

  const loadWildfiresForViewport = useCallback(async (viewport) => {
    // Cancel any request that is still running from the previous viewport.

    if (requestControllerRef.current) {
      requestControllerRef.current.abort();
    }


    // Create a new controller for this request.

    const controller = new AbortController();

    requestControllerRef.current = controller;


    // Convert the viewport coordinates into URL query parameters.
    //
    // Example:
    //
    // /api/fire-map
    //   ?west=-124
    //   &south=49
    //   &east=-122
    //   &north=50
    //   &limit=1000

    const parameters = new URLSearchParams({
      west: String(viewport.west),
      south: String(viewport.south),
      east: String(viewport.east),
      north: String(viewport.north),

      // Temporary safety ceiling.
      //
      // The spatial viewport already reduces the number of features
      // dramatically compared with requesting the entire province.
      //
      // We can later make broad-scale display behaviour more sophisticated
      // if necessary.
      limit: '1000',
    });


    try {
      // Clear any previous error before making the new request.

      setError(null);


      // Request only wildfire polygons intersecting the visible map extent.
      //
      // Vite proxies /api to the Express backend running on port 3001.

      const response = await fetch(
        `/api/fire-map?${parameters.toString()}`,
        {
          signal: controller.signal,
        }
      );


      if (!response.ok) {
        throw new Error(
          `Wildfire request failed with status ${response.status}.`
        );
      }


      const data = await response.json();


      // Only update the map if this request was not cancelled.

      if (!controller.signal.aborted) {
        setWildfires(data);

        // Force the GeoJSON layer to be recreated with the new dataset.

        setGeoJsonVersion((currentVersion) => currentVersion + 1);


        // Helpful temporary development output.
        //
        // This lets us verify exactly how many records matched and
        // how many were returned for each viewport.

        console.log(
          'Wildfire viewport response:',
          {
            matched: data.matched,
            returned: data.returned,
            truncated: data.truncated,
            boundingBox: data.filters?.boundingBox,
          }
        );
      }
    } catch (requestError) {
      // AbortError is expected when the user moves the map before the
      // previous request has finished. It is not a real application error.

      if (requestError.name === 'AbortError') {
        return;
      }


      console.error(
        'Failed to load wildfire map data:',
        requestError
      );

      setError(requestError.message);
    }
  }, []);


  // ==========================================================================
  // VIEWPORT CHANGE HANDLER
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
  // MAP
  // ==========================================================================

  return (
    <MapContainer
      // Approximate centre of British Columbia.
      center={[53.7, -127.6]}

      // Province-level initial view.
      zoom={5}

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
      {/* VIEWPORT WATCHER                                                   */}
      {/* ================================================================== */}

      <MapViewportWatcher
        onViewportChange={handleViewportChange}
      />


      {/* ================================================================== */}
      {/* HISTORICAL WILDFIRE POLYGONS                                       */}
      {/* ================================================================== */}

      {wildfires && (
        <GeoJSON
          key={geoJsonVersion}
          data={wildfires}
          style={{
            color: '#b91c1c',
            weight: 1,
            fillColor: '#ef4444',
            fillOpacity: 0.35,
          }}
        />
      )}


      {/* ================================================================== */}
      {/* ERROR MESSAGE                                                      */}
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
          }}
        >
          Failed to load wildfire data: {error}
        </div>
      )}
    </MapContainer>
  );
}


export default App;
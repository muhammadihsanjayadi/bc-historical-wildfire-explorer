// ============================================================================
// BC HISTORICAL WILDFIRE EXPLORER
// PostgreSQL Connection Test
//
// Purpose:
//   Confirm that the Node.js backend can connect to the wildfire_explorer
//   PostgreSQL database using the reusable connection pool from db.js.
//
// This script is only a development test.
// It does not modify the database.
// ============================================================================


// Import the shared PostgreSQL connection pool.
const pool = require('./db');


// ============================================================================
// TEST DATABASE CONNECTION
// ============================================================================

async function testDatabaseConnection() {
    try {
        // Run a small read-only query.
        //
        // In addition to proving that PostgreSQL is reachable, this checks
        // that the backend is connected to the intended database.
        const result = await pool.query(`
            SELECT
                current_database() AS database_name,
                COUNT(*)::integer AS historical_fire_count
            FROM app.historical_fires;
        `);

        // node-postgres returns query records in result.rows.
        const row = result.rows[0];

        console.log('Database connection successful.');
        console.log(`Database: ${row.database_name}`);
        console.log(`Historical fires: ${row.historical_fire_count}`);
    } catch (error) {
        // Print the database error without exposing environment variables
        // or manually printing credentials.
        console.error('Database connection failed.');
        console.error(error.message);

        // Mark the process as failed.
        process.exitCode = 1;
    } finally {
        // Close the connection pool so this standalone test script exits
        // cleanly after completing the query.
        await pool.end();
    }
}


// Run the test.
testDatabaseConnection();
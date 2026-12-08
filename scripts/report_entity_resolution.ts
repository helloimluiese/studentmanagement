import "dotenv/config";
import { getResolutionDiagnostics } from "../server/gisResolution";
import { closeMysqlPool } from "../server/dbMysql";

try {
  const { groups: _groups, ...metrics } = await getResolutionDiagnostics(0);
  for (const entry of Object.values(metrics.summary)) {
    if (Object.values(entry.outcomes).reduce((total, count) => total + count, 0) !== entry.eligible ||
        entry.pins + entry.missingCoordinates !== entry.resolved) {
      throw new Error("Resolution totals failed reconciliation");
    }
  }
  console.log(JSON.stringify(metrics, null, 2));
} catch {
  console.error("Could not read reconciled GIS metrics. Check the database connection and migration version.");
  process.exitCode = 1;
} finally {
  await closeMysqlPool();
}

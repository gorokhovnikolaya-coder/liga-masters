import { readDatabaseUrl } from '../server/src/config.ts'
import { createPool } from '../server/src/db.ts'
import { readQueueMetrics } from '../server/src/jobs/store.ts'

try {
  const pool = createPool(readDatabaseUrl())
  try {
    const metrics = await readQueueMetrics(pool)
    const healthy = metrics.oldestDueJobSeconds < 30 && metrics.recentDeliveryFailures === 0
    console.log(JSON.stringify({ service: 'queue-monitor', healthy, ...metrics }))
    process.exitCode = healthy ? 0 : 1
  } finally {
    await pool.end()
  }
} catch {
  console.error(JSON.stringify({ service: 'queue-monitor', reason: 'queue_unavailable' }))
  process.exitCode = 1
}

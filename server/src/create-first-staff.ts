import { createFirstStaff } from './admin/staff.ts'
import { readDatabaseUrl } from './config.ts'
import { firstStaffCreated, firstStaffNotCreated, staffCredentialsRequired } from './constants.ts'
import { createPool } from './db.ts'

const { LIGA_ADMIN_USERNAME, LIGA_ADMIN_PASSWORD } = process.env
if (!LIGA_ADMIN_USERNAME || !LIGA_ADMIN_PASSWORD) {
  console.error(staffCredentialsRequired)
  process.exitCode = 1
} else {
  const pool = createPool(readDatabaseUrl())
  try {
    const account = await createFirstStaff(pool, {
      username: LIGA_ADMIN_USERNAME,
      password: LIGA_ADMIN_PASSWORD,
    })
    if (account) {
      console.log(firstStaffCreated)
    } else {
      console.error(firstStaffNotCreated)
      process.exitCode = 1
    }
  } finally {
    await pool.end()
  }
}

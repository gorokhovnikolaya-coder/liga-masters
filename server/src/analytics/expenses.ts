import type { PoolClient } from 'pg'
import { recordOperation } from '../audit.ts'

export interface ExpenseFields {
  day: string
  source: string | null
  amount: number
}

export interface Expense extends ExpenseFields {
  id: string
  version: number
}

export async function saveExpense(
  client: PoolClient,
  staffId: string,
  fields: ExpenseFields,
  current?: Pick<Expense, 'id' | 'version'>,
) {
  const values = [fields.day, fields.source, fields.amount]
  const {
    rows: [saved],
  } = current
    ? await client.query<Pick<Expense, 'id' | 'version'>>(
        `UPDATE acquisition_expenses SET day = $1, source = $2, amount = $3, version = version + 1
         WHERE id = $4 AND version = $5 RETURNING id, version`,
        [...values, current.id, current.version],
      )
    : await client.query<Pick<Expense, 'id' | 'version'>>(
        `INSERT INTO acquisition_expenses(day, source, amount) VALUES ($1, $2, $3)
         ON CONFLICT (day, source) DO NOTHING RETURNING id, version`,
        values,
      )
  if (saved) {
    await recordOperation(
      client,
      { staffId },
      current ? 'analytics.expense_updated' : 'analytics.expense_created',
      saved.id,
      { ...fields },
    )
  }
  return saved
}

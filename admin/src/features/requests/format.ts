import { formatMoscowTime } from '../../shared/format'
import { registryText as copy } from './constants'

export function displayTime(value: string | null | undefined) {
  return value ? formatMoscowTime(value) : copy.none
}

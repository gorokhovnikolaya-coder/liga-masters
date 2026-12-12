import { CirclePause, TriangleAlert } from 'lucide-react'
import { requestStatusLabels } from '../../../../server/src/requests/constants'
import { Badge } from '../../shared/ui/Badge'
import type { RequestDetail } from './api'
import { registryText as copy } from './constants'

const tones = {
  waiting_time: 'warning',
  waiting_assignment: 'info',
  confirmed: 'success',
  completed: 'success',
  cancelled: 'neutral',
} as const

export function RequestStatus({
  entry,
}: {
  entry: Pick<RequestDetail['request'], 'status' | 'paused' | 'deliveryFailed'>
}) {
  return (
    <div className="request-state">
      <Badge tone={tones[entry.status]}>{requestStatusLabels[entry.status]}</Badge>
      {entry.status === 'waiting_assignment' &&
        (entry.paused ? (
          <small className="warning">
            <CirclePause />
            {copy.paused}
          </small>
        ) : (
          <small>{copy.active}</small>
        ))}
      {entry.deliveryFailed && (
        <small className="danger">
          <TriangleAlert />
          {copy.error}
        </small>
      )}
    </div>
  )
}

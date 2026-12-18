export interface ChannelRoute {
  channel: string
  botId: string
  destinationId: string
}

export type ChannelAction =
  | { kind: 'start'; payload?: string }
  | { kind: 'text'; text: string }
  | { kind: 'button'; value: string }

export interface ChannelEvent {
  eventId: string
  route: ChannelRoute
  externalUserId: string
  firstName?: string
  action: ChannelAction
}

export interface ChannelMessage {
  text: string
  buttons?: { label: string; value: string }[]
}

export interface ChannelAdapter {
  channel: string
  botId: string
  send(destinationId: string, message: ChannelMessage): Promise<DeliveryResult>
}

export type DeliveryResult =
  | { status: 'sent' }
  | {
      status: 'temporary_failure'
      reason: 'transport' | 'provider_unavailable' | 'rate_limit'
      retryAfterSeconds?: number
    }
  | {
      status: 'permanent_failure'
      reason: 'provider_rejected' | 'adapter_not_configured' | 'invalid_message'
    }

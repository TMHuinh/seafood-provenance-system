function eventEnvelope(event, previousHash) {
  return {
    schema: 'seafood-transport-event-v1',
    eventId: event.event_id,
    eventType: event.event_type,
    transportId: event.transport_id,
    sequence: event.sequence,
    occurredAt: new Date(event.occurred_at).toISOString(),
    actorId: event.actor_id,
    previousHash,
    payload: event.payload,
  }
}

module.exports = { eventEnvelope }

const postgres = () => require('../../config/postgres')

async function claimBlockchainJob(eventId = null, db = postgres()) {
  const { rows } = await db.query(`
    WITH candidate AS (
      SELECT event_id FROM public.blockchain_outbox
      WHERE status <> 'SUCCESS' AND retry_after <= now()
        AND ($1::text IS NULL OR event_id = $1)
        AND (lease_until IS NULL OR lease_until < now())
      ORDER BY created_at, event_id LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.blockchain_outbox AS job
    SET lease_token = gen_random_uuid(), lease_until = now() + interval '5 minutes'
    FROM candidate WHERE job.event_id = candidate.event_id
    RETURNING job.*
  `, [eventId])
  return rows[0] ?? null
}

async function finishBlockchainJob({ eventId, leaseToken, status, error, retrySeconds }, db = postgres()) {
  return db.withTransaction(async tx => {
    const { rows: [job] } = await tx.query(`
      SELECT entity_type FROM public.blockchain_outbox
      WHERE event_id = $1 AND lease_token = $2 AND lease_until > now() FOR UPDATE
    `, [eventId, leaseToken])
    if (!job) return false

    if (status === 'SUCCESS') {
      const { rows: [proof] } = await tx.query(`
        SELECT data_hash, transaction_hash, block_number FROM public.blockchain_records
        WHERE event_id = $1 AND status = 'SUCCESS'
      `, [eventId])
      if (!proof) throw new Error('Proof not confirmed')

      if (job.entity_type === 'FARMING_LOG' && !eventId.includes(':revoke:')) {
        await tx.query(`
          UPDATE public.farming_log_versions SET data_hash = $2, tx_hash = $3, block_number = $4
          WHERE blockchain_event_id = $1
        `, [eventId, proof.data_hash, proof.transaction_hash, proof.block_number])
        await tx.query(`
          UPDATE public.farming_logs AS log SET data_hash = $2, tx_hash = $3
          FROM public.farming_log_versions AS version
          WHERE version.blockchain_event_id = $1 AND log.current_version_id = version.id
        `, [eventId, proof.data_hash, proof.transaction_hash])
      }
    }

    await tx.query(`
      UPDATE public.blockchain_outbox
      SET status = $3, attempt_count = attempt_count + 1, last_error = left($4, 2000),
          retry_after = now() + make_interval(secs => least(greatest($5::integer, 15), 3600)),
          lease_token = NULL, lease_until = NULL
      WHERE event_id = $1 AND lease_token = $2
    `, [eventId, leaseToken, status, error, retrySeconds])
    return true
  })
}

async function claimSigner(signerKey, db = postgres()) {
  const { rows } = await db.query(`
    INSERT INTO public.blockchain_signer_leases AS signer(signer_key, token, expires_at)
    VALUES ($1, gen_random_uuid(), now() + interval '5 minutes')
    ON CONFLICT (signer_key) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at
    WHERE signer.expires_at < now()
    RETURNING token
  `, [signerKey])
  return rows[0]?.token ?? null
}

async function releaseSigner(signerKey, token, db = postgres()) {
  await db.query('DELETE FROM public.blockchain_signer_leases WHERE signer_key = $1 AND token = $2', [signerKey, token])
}

async function claimTransportEvent(db = postgres()) {
  const { rows } = await db.query(`
    WITH candidate AS (
      SELECT event.id FROM public.transport_events AS event
      WHERE event.blockchain_status IN ('PENDING', 'FAILED') AND event.retry_after <= now()
        AND (event.lease_until IS NULL OR event.lease_until < now())
        AND NOT EXISTS (
          SELECT FROM public.transport_events AS previous
          WHERE previous.transport_id = event.transport_id AND previous.sequence < event.sequence
            AND previous.blockchain_status <> 'SUCCESS'
        )
      ORDER BY event.created_at, event.sequence LIMIT 1 FOR UPDATE SKIP LOCKED
    )
    UPDATE public.transport_events AS event
    SET lease_token = gen_random_uuid(), lease_until = now() + interval '5 minutes'
    FROM candidate WHERE event.id = candidate.id
    RETURNING event.*
  `)
  return rows[0] ?? null
}

module.exports = { claimBlockchainJob, finishBlockchainJob, claimSigner, releaseSigner, claimTransportEvent }

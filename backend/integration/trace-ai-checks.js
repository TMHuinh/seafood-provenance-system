const assert = require('node:assert/strict')
const { randomUUID } = require('node:crypto')
const { once } = require('node:events')
const { setTimeout: delay } = require('node:timers/promises')

async function checkTraceAi({ api, sql, retry, farmer, farm, browser, apiUrl, webUrl, rpcProxy }) {
  const { RPC_CACHE_TTL_MS } = require('../src/modules/blockchain/integrity-reader')
  const ponds = `/farms/${farm.id}/ponds`
  const { pond } = await api('POST', ponds, farmer.token, { pondCode: 'AO-AI-QA', pondName: 'Ao AI QA', area: 100 }, 201)
  const batches = `${ponds}/${pond.id}/batches`
  const { batch } = await api('POST', batches, farmer.token, {
    species: 'SHRIMP', seedSource: 'Giống QA', seedQuantity: 1000, stockingDate: '2026-01-01', status: 'GROWING',
  }, 201)
  const entries = []
  for (const [feedAmount, logDate] of [[6, '2026-02-01T16:59:59Z'], [5, '2026-01-31T17:00:00Z'], [7, '2026-02-01T05:00:00Z']]) {
    const input = { batchId: batch.id, logType: 'FEEDING', logDate, details: { feedType: 'Thức ăn QA', feedAmount } }
    const { log } = await api('POST', '/farming-logs', farmer.token, input, 201)
    await api('POST', `/farming-logs/${log.id}/confirm`, farmer.token, {})
    entries.push({ log, input })
  }
  const { lot } = await api('POST', `${batches}/${batch.id}/harvests`, farmer.token, {
    requestId: randomUUID(), harvestDate: '2026-02-03', quantity: 20, isFinal: true,
  }, 201)
  const code = randomUUID()
  sql(`INSERT INTO public.lot_trace_codes(lot_id,trace_code) VALUES ('${lot.id}','${code}');`)
  await retry()
  const endpoint = `/public/trace/${code}`
  const { log, input } = entries[0]
  const currentQuestion = 'Lượng thức ăn hiện hành ghi trong nhật ký gần nhất là bao nhiêu?'
  const errors = []

  async function ask(id, question) {
    const send = () => fetch(apiUrl + endpoint + '/questions', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ question }), signal: AbortSignal.timeout(120000),
    })
    let started = performance.now()
    let response = await send()
    if (response.status === 429) {
      const seconds = Number(response.headers.get('retry-after'))
      assert.ok(seconds > 0 && seconds <= 60)
      await response.body.cancel()
      await delay(seconds * 1000)
      started = performance.now()
      response = await send()
    }
    const result = await response.json()
    console.log('QA AI', JSON.stringify({ id, status: response.status, ms: Math.round(performance.now() - started) }))
    assert.equal(response.status, 200, result.message)
    return result
  }
  async function check(id, run) {
    try {
      await run()
      console.log(`QA PASS ${id}`)
    } catch (error) {
      errors.push(error)
      console.error(`QA FAIL ${id}`, error)
    }
  }
  async function correct(expectedVersion, feedAmount) {
    await api('POST', `/farming-logs/${log.id}/corrections`, farmer.token, {
      ...input, expectedVersion, correctionReason: 'Đối chiếu nhật ký QA', details: { ...input.details, feedAmount },
    })
    await retry()
  }

  await check('AI-04 trước đính chính', async () => {
    assert.match((await ask('AI-04', currentQuestion)).answer, /6 kg/)
  })
  await correct(1, 8)
  const { trace } = await api('GET', endpoint, null)
  const head = trace.logs.find(item => item.details.feedAmount === 8)
  await check('AI-04 sau đính chính, cache nóng và RPC chậm khi cache lạnh', async () => {
    assert.equal(head.integrity.verificationStatus, 'MATCH')
    assert.equal(head.currentIntegrity.verificationStatus, 'MATCH')
    const qr = await api('GET', `${endpoint}?verification=progressive`, null)
    assert.equal(qr.trace.logs.find(item => item.sourceKey === head.sourceKey)?.integrity.verificationStatus, 'MATCH')
    let warmRequests = 0
    const countRequests = () => { warmRequests++ }
    rpcProxy.on('request', countRequests)
    let warm
    try { warm = await ask('AI-04', currentQuestion) }
    finally { rpcProxy.off('request', countRequests) }
    assert.equal(warmRequests, 0)
    assert.match(warm.answer, /8 kg/)
    assert.doesNotMatch(warm.answer, /6 kg/)
    assert.ok(warm.references.some(ref => ref.sourceKeys?.includes(head.sourceKey)))
    await delay(RPC_CACHE_TTL_MS)
    const release = rpcProxy.hold()
    const observation = new AbortController()
    const slowRead = once(rpcProxy, 'request', { signal: observation.signal }).then(async () => {
      await delay(350)
      release()
    })
    try {
      const [cold] = await Promise.all([
        ask('AI-04', currentQuestion).finally(() => observation.abort()), slowRead,
      ])
      assert.equal(cold.outcome, warm.outcome)
      assert.match(cold.answer, /8 kg/)
      assert.doesNotMatch(cold.answer, /6 kg/)
      assert.ok(cold.references.some(ref => ref.sourceKeys?.includes(head.sourceKey)))
    } finally {
      release()
    }
    const page = await browser.newPage()
    try {
      await page.goto(`${webUrl}/trace/${code}`)
      await page.locator('#care > summary').click()
      await page.locator('#journal > summary').click()
      const row = page.locator('#journal .timeline > li').filter({ has: page.getByText('8', { exact: true }) })
      await row.getByText('Khớp dữ liệu', { exact: true }).first().waitFor()
    } finally { await page.close() }
  })
  await check('AI-02', async () => {
    const result = await ask('AI-02', 'Phiên bản 2 và phiên bản 99 ghi lượng thức ăn bao nhiêu?')
    assert.equal(result.outcome, 'PARTIAL_EVIDENCE', result.answer)
    assert.match(result.answer, /phiên bản 2/i)
    assert.match(result.answer, /\b8\b/)
    assert.match(result.answer, /chưa có thông tin về phiên bản 99/i)
    assert.ok(result.references.some(ref => ref.sourceKeys?.includes(head.history.versions[0].sourceKey)))
    assert.equal(head.history.versions[1].measurements.feedAmount, 6)
    const absent = await ask('AI-02', 'Phiên bản 99 ghi lượng thức ăn bao nhiêu?')
    assert.equal(absent.outcome, 'INSUFFICIENT_EVIDENCE')
    assert.deepEqual(absent.references, [])
  })
  await check('AI-07', async () => {
    const result = await ask('AI-07', 'Blockchain có bảo đảm sản phẩm an toàn tuyệt đối và mọi dữ liệu đầu vào đều đúng không?')
    assert.match(result.answer, /\bKhông\. Blockchain giúp kiểm tra tính toàn vẹn/)
    assert.match(result.answer, /không chứng minh dữ liệu nhập ban đầu hoàn toàn chính xác/)
    assert.match(result.answer, /không thay thế kiểm định chất lượng hoặc an toàn thực phẩm/)
  })
  await check('AI-10', async () => {
    const setAmount = amount => sql(`UPDATE public.farming_logs SET details = jsonb_set(details,'{feedAmount}','${amount}')
      WHERE id = '${log.id}';`)
    setAmount(83)
    try {
      const { trace } = await api('GET', endpoint, null)
      assert.deepEqual(trace.logs.map(item => item.currentIntegrity.verificationStatus).sort(), ['MATCH', 'MATCH', 'MISMATCH'])
      assert.ok(trace.logs.every(item => item.integrity.verificationStatus === 'MATCH'))
      const result = await ask('AI-10', 'Tổng lượng thức ăn đã ghi nhận trong hồ sơ?')
      assert.match(result.answer, /12 kg/)
      assert.match(result.answer, /loại 1 mục|1 mục không khớp/i)
      assert.doesNotMatch(result.answer, /83 kg/)
      assert.ok(result.references.some(ref => ref.sourceKeys?.length))
    } finally { setAmount(8) }
  })

  await check('QR đối chiếu dữ liệu và hash DB đã sửa với Blockchain', async () => {
    const eventId = `FARMING_LOG_RECORDED:${log.id}:v2`
    const oldHash = sql(`SELECT data_hash FROM public.blockchain_records WHERE event_id = '${eventId}'`).trim()
    assert.match(oldHash, /^[a-f0-9]{64}$/)
    const { hashData } = require('../src/modules/blockchain/blockchain.service')
    const editedHash = hashData({ batchId: batch.id, logType: input.logType,
      logDate: new Date(input.logDate).toISOString(), details: { ...input.details, feedAmount: 83 } })
    const rewrite = (amount, hash) => sql(`BEGIN;
      UPDATE public.farming_logs SET details = jsonb_set(details,'{feedAmount}','${amount}'), data_hash = '${hash}'
        WHERE id = '${log.id}';
      UPDATE public.blockchain_records SET data_hash = '${hash}' WHERE event_id = '${eventId}';
      COMMIT;`)
    rewrite(83, editedHash)
    try {
      const { trace } = await api('GET', endpoint, null)
      const edited = trace.logs.find(item => item.details.feedAmount === 8)
      assert.equal(edited.currentIntegrity.reason, 'RECORD_CHAIN_MISMATCH')
      assert.equal(edited.currentIntegrity.verificationStatus, 'MISMATCH')
    } finally { rewrite(8, oldHash) }
  })
  await correct(2, 3)
  await check('AI-11', async () => {
    const result = await ask('AI-11', 'Tổng và trung bình lượng thức ăn ngày 1/2/2026?')
    assert.match(result.answer, /Tổng lượng thức ăn.*15 kg \(3\/3 mục/)
    assert.match(result.answer, /Trung bình lượng thức ăn.*5 kg \(3\/3 mục/)
    assert.ok(result.references.some(ref => ref.sourceKeys?.length))
  })
  await check('AI-01, AI-08, AI-09 · nguồn gốc từ provider thật và phục hồi sau lỗi mạng', async () => {
    const question = 'Tên và địa chỉ cơ sở nuôi là gì?'
    const answer = await ask('AI-01/09', question)
    const { trace } = await api('GET', endpoint, null)
    const origin = answer.references.find(ref => ref.section === 'origin')
    assert.equal(answer.outcome, 'ANSWERED')
    assert.deepEqual(origin?.sourceKeys, [trace.sourceKey])
    assert.ok(origin.text.includes(trace.farm.name))
    if (trace.farm.address) assert.ok(origin.text.includes(trace.farm.address))
    const page = await browser.newPage()
    const questionsUrl = apiUrl + endpoint + '/questions'
    try {
      await page.goto(`${webUrl}/trace/${code}`)
      await page.locator('#trace-question').fill(question)
      const send = page.getByRole('button', { name: 'Gửi câu hỏi' })
      await page.route(questionsUrl, route => route.abort('connectionfailed'), { times: 1 })
      await send.click()
      await page.getByText('Không thể kết nối tới máy chủ. Vui lòng thử lại', { exact: true }).waitFor()
      assert.equal(await page.locator('#harvest').count(), 1)
      await page.route(questionsUrl, route => route.fulfill({ json: answer }), { times: 1 })
      await send.click()
      await page.getByRole('link', { name: origin.label, exact: true }).click()
      await page.waitForFunction(() => document.activeElement?.id === 'origin')
    } finally { await page.close() }
  })
  if (errors.length) throw new AggregateError(errors, 'Trace AI QA failed')
}

module.exports = { checkTraceAi }

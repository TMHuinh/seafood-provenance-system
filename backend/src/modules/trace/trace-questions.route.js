const express = require('express')
const { createQuestionLog } = require('./trace-question-log')

function mountQuestions(router, ask, { now = Date.now, logger = console } = {}) {
  const parse = express.json({ limit: '4kb', inflate: false })
  const windowMs = 60_000
  let started = now()
  let total = 0
  let active = 0
  const byIp = new Map()

  router.post('/:traceCode/questions', (req, res, next) => {
    const audit = createQuestionLog(logger)
    res.locals.questionLog = audit
    res.set('Cache-Control', 'no-store').set('X-Request-Id', audit.requestId)
    res.once('finish', () => audit.finish(res.statusCode))
    const time = now()
    if (time - started >= windowMs) {
      started = time
      total = 0
      byIp.clear()
    }
    // Use the connected peer even if another route's proxy settings change later.
    const peer = req.socket.remoteAddress
    const count = byIp.get(peer) ?? 0
    if (count >= 6 || total >= 30 || active >= 2) {
      audit.log('rate_limit', 0, { code: active >= 2 ? 'CONCURRENCY_LIMIT' : 'REQUEST_LIMIT' })
      const retryAfter = active >= 2 ? 2 : Math.max(1, Math.ceil((started + windowMs - time) / 1000))
      return res.status(429).set('Retry-After', String(retryAfter)).json({
        success: false, message: 'Có nhiều yêu cầu hỏi đáp. Vui lòng thử lại sau.',
      })
    }
    byIp.set(peer, count + 1)
    total++
    next()
  }, parse, async (req, res) => {
    // Check concurrency again after parsing because several bodies can arrive together.
    if (active >= 2) {
      res.locals.questionLog.log('rate_limit', 0, { code: 'CONCURRENCY_LIMIT' })
      return res.status(429).set('Retry-After', '2').json({
        success: false, message: 'Có nhiều yêu cầu hỏi đáp. Vui lòng thử lại sau.',
      })
    }
    active++
    try {
      res.json({ success: true, ...await ask(req.params.traceCode, req.body, res.locals.questionLog) })
    } catch (error) {
      const status = [400, 404].includes(error.status) ? error.status : 503
      const message = {
        400: 'Nhập một câu hỏi hợp lệ, tối đa 400 ký tự.',
        404: 'Không tìm thấy mã truy xuất.',
        503: 'Trợ lý truy xuất tạm thời không khả dụng. Vui lòng thử lại sau.',
      }[status]
      res.status(status).json({
        success: false,
        message: error.code === 'AI_QUOTA_EXHAUSTED'
          ? 'Trợ lý truy xuất đã chạm giới hạn sử dụng. Vui lòng thử lại sau.'
          : message,
      })
    } finally {
      active--
    }
  }, (error, req, res, next) => {
    if (res.headersSent) return next(error)
    const tooLarge = error.status === 413
    res.locals.questionLog?.log('body', 0, { code: tooLarge ? 'INPUT_LIMIT' : 'INVALID_BODY' })
    res.status(tooLarge ? 413 : 400).json({
      success: false, message: tooLarge ? 'Câu hỏi vượt quá kích thước cho phép.' : 'Yêu cầu hỏi đáp không hợp lệ.',
    })
  })
}

module.exports = { mountQuestions }

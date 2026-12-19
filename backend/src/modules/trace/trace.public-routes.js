const express = require('express')
const { mountQuestions } = require('./trace-questions.route')

function createPublicRouter(service, questions, questionOptions) {
  const router = express.Router()
  if (questions) mountQuestions(router, questions, questionOptions)
  // Bounded process-wide budget; gateway limits are needed for multiple replicas.
  const dossierBudget = { started: 0, requests: 0, active: 0, limit: 120, concurrency: 4 }
  const statusBudget = { started: 0, requests: 0, active: 0, limit: 600, concurrency: 12 }
  const publicRead = (kind, budget) => async (req, res) => {
    res.set('Cache-Control','no-store')
    const now = Date.now()
    if (now - budget.started >= 60_000) Object.assign(budget, { started: now, requests: 0 })
    if (budget.requests >= budget.limit || budget.active >= budget.concurrency) {
      const retry = budget.requests >= budget.limit ? Math.ceil((budget.started + 60_000 - now) / 1000) : 2
      return res.status(429).set('Retry-After', String(retry)).set('Access-Control-Expose-Headers','Retry-After')
        .json({success:false,message:'Vui lòng thử lại sau ít phút'})
    }
    budget.requests++
    budget.active++
    try {
      if (kind === 'status') return res.json({ success: true, ...await service.publicTraceStatus(req.params.traceCode, { metadata: true }) })
      const report = kind === 'report'
      const progressive = !report && (req.query.verification === 'poll' ? 'poll' : req.query.verification === 'progressive')
      res.json({success:true,...await service.publicTrace(req.params.traceCode, undefined, { progressive }),
        ...(report ? { generatedAt: new Date().toISOString() } : {})})
    }
    catch(error) {
      const status=[404,503].includes(error.status)?error.status:503
      res.status(status).json({success:false,message:status===404?'Không tìm thấy mã truy xuất':'Tạm thời không tải được hồ sơ. Vui lòng thử lại.'})
    } finally { budget.active-- }
  }
  router.get('/:traceCode/status', publicRead('status', statusBudget))
  router.get('/:traceCode/report', publicRead('report', dossierBudget))
  router.get('/:traceCode', publicRead('dossier', dossierBudget))
  return router
}
module.exports = { createPublicRouter }

const express = require('express')
const { mountQuestions } = require('./trace-questions.route')

function createPublicRouter(service, questions, questionOptions) {
  const router = express.Router()
  if (questions) mountQuestions(router, questions, questionOptions)
  // Bounded process-wide budget; gateway limits are needed for multiple replicas.
  let started=Date.now(), requests=0, active=0
  router.get(['/:traceCode', '/:traceCode/report'],async(req,res)=>{
    res.set('Cache-Control','no-store')
    if(Date.now()-started>=60000) { started=Date.now(); requests=0 }
    if(++requests>120 || active>=4) {
      return res.status(429).set('Retry-After', requests > 120 ? '60' : '2').set('Access-Control-Expose-Headers','Retry-After')
        .json({success:false,message:'Vui lòng thử lại sau ít phút'})
    }
    active++
    try {
      const report = req.path.endsWith('/report')
      const progressive = !report && req.query.verification === 'progressive'
      res.json({success:true,...await service.publicTrace(req.params.traceCode, undefined, { progressive }),
        ...(report ? { generatedAt: new Date().toISOString() } : {})})
    }
    catch(error) {
      const status=[404,503].includes(error.status)?error.status:503
      res.status(status).json({success:false,message:status===404?'Không tìm thấy mã truy xuất':'Tạm thời không tải được hồ sơ. Vui lòng thử lại.'})
    } finally { active-- }
  })
  return router
}
module.exports = { createPublicRouter }

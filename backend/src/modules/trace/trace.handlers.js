const { publicTraceUrl } = require('./public-trace-url')

function createTraceHandlers(service) {
  const handler = action => async (req, res, next) => {
    try {
      const result = await service[action](req.auth.profile, req.params, req.body)
      const { qr } = result
      res.set('Cache-Control', 'no-store').json({
        success: true, ...result, qr: qr && { ...qr, publicUrl: publicTraceUrl(qr.trace_code) },
      })
    } catch (error) { next(error) }
  }
  return Object.fromEntries(['get', 'issue', 'revoke', 'getReceiving', 'issueReceiving', 'reissueReceiving', 'revokeReceiving']
    .map(action => [action, handler(action)]))
}
module.exports = { createTraceHandlers }

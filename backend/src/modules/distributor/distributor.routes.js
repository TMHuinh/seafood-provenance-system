const express = require('express')
const { requireAuth } = require('../auth/auth.middleware')
const repository = require('./distributor.repository')
const { updatePublication } = require('../transports/receiving.service')
const labels = require('./labels.service')

const router = express.Router()
router.use(requireAuth)
router.use(async (req, res, next) => {
  res.set('Cache-Control', 'no-store')
  req.distributor = await repository.scope(req.auth.profile)
  next()
})

function route(method, path, handle) {
  router[method](path, async (req, res) => res.json({ success: true, ...await handle(req) }))
}

route('get', '/overview', req => repository.overview(req.distributor, req.query.days))
for (const kind of ['receipts', 'packaging', 'qr']) {
  route('get', '/' + kind, req => repository.collection(req.distributor, kind, req.query))
}
route('get', '/receipts/:id', async req => ({ trip: await repository.receipt(req.distributor, req.params.id) }))
route('get', '/qr/:code', req => repository.qrDetail(req.distributor, req.params.code))
route('post', '/qr/:code/publication', async req => {
  const code = repository.identifier(req.params.code)
  const transport = repository.identifier(req.body?.transportId)
  await updatePublication(req.auth.profile.id, transport, code, req.body?.action, req.body)
  return repository.qrDetail(req.distributor, code)
})
route('get', '/labels/print-requests', req => labels.printHistory(req.distributor, req.query.page))
route('post', '/labels/print-requests', req => labels.printRequest(req.auth.profile, req.body))
route('get', '/labels/:code', req => labels.versions(req.distributor, req.params.code))
route('post', '/labels/:code/versions', async req => ({
  version: await labels.saveVersion(req.auth.profile, req.params.code, req.body),
}))

module.exports = router

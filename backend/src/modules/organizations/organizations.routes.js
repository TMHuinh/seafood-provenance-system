const { Router } = require('express')
const organizationService = require('./organizations.service')
const staffService = require('./staff.service')
const activationService = require('./staff-activation.service')
const { id, text, email, grants, profile, invalid } = require('./organizations.validation')

const conflictCodes = new Set(['STAFF_UNAVAILABLE', 'STAFF_ALREADY_ACTIVE', 'ACTIVATION_UNAVAILABLE'])

function createOrganizationRouter(authenticate, {
  organization = organizationService, staff = staffService, activation = activationService,
} = {}) {
  const router = Router()
  router.use(authenticate)
  router.use((req, res, next) => {
    res.set('Cache-Control', 'no-store')
    if (req.auth.profile.role !== 'FARMER') {
      return res.status(403).json({ success: false, message: 'Chỉ người nuôi được truy cập đơn vị nuôi trồng' })
    }
    next()
  })

  const actor = req => req.auth.profile.id
  const org = req => id(req.params.orgId, 'Mã đơn vị')
  const member = req => id(req.params.membershipId, 'Mã nhân viên')
  const act = req => id(req.params.activationId, 'Mã yêu cầu xác nhận')

  router.get('/workspace', async (req, res) => res.json(await organization.workspace(actor(req))))
  router.patch('/:orgId', async (req, res) => res.json(await organization.updateProfile(actor(req), org(req), profile(req.body))))
  router.get('/:orgId/staff', async (req, res) => res.json(await organization.listStaff(actor(req), org(req))))
  router.post('/:orgId/staff', async (req, res) => {
    const input = {
      fullName: text(req.body?.fullName, 'Họ tên', 255),
      email: email(req.body?.email),
      farmId: id(req.body?.farmId, 'Mã cơ sở'),
    }
    const key = id(req.get('Idempotency-Key'), 'Idempotency-Key')
    res.status(202).json(await activation.requestStaff(actor(req), org(req), input, key))
  })
  router.post('/:orgId/staff/activations/:activationId/resend', async (req, res) => {
    res.status(202).json(await activation.resend(actor(req), org(req), act(req)))
  })
  router.delete('/:orgId/staff/activations/:activationId', async (req, res) => {
    await activation.cancel(actor(req), org(req), act(req))
    res.status(204).end()
  })
  router.post('/staff-activation/preview', async (req, res) => {
    res.json(await activation.previewStaffActivation(req.auth.user, req.body?.token))
  })
  router.post('/staff-activation/confirm', async (req, res) => {
    res.json(await activation.confirmStaffActivation(req.auth.user, req.body?.token))
  })
  router.put('/:orgId/staff/:membershipId/ponds', async (req, res) => {
    res.json(await staff.replacePondGrants(actor(req), org(req), member(req), grants(req.body?.grants)))
  })
  router.patch('/:orgId/staff/:membershipId', async (req, res) => {
    if (req.body?.active !== false) invalid('Chỉ có thể kết thúc giai đoạn làm việc')
    res.json(await staff.setInactive(actor(req), org(req), member(req)))
  })
  router.use((error, _req, res, next) => {
    if (!conflictCodes.has(error.code)) return next(error)
    res.status(error.status).json({ success: false, code: error.code, message: error.message })
  })
  return router
}

module.exports = { createOrganizationRouter }

const cors = require('cors')
const express = require('express')

const env = require('./config/env')
const {
  errorHandler,
  notFoundHandler,
} = require('./shared/middleware/error-handler')
const authRoutes = require('./modules/auth/auth.routes')
const { requireAuth } = require('./modules/auth/auth.middleware')
const { createOrganizationRouter } = require('./modules/organizations/organizations.routes')
const batchesRoutes = require('./modules/batches/batches.routes')
const farmsRoutes = require('./modules/farms/farms.routes')
const healthRoutes = require('./modules/health/health.routes')
const farmingLogsRoutes = require('./modules/farming-logs/farming-logs.routes')
const transportsRoutes = require('./modules/transports/transports.routes')

const app = express()

app.disable('x-powered-by')
app.set('trust proxy', false)
app.use(
  cors({
    origin: env.enableCapacitorAndroid
      ? [env.frontendUrl, 'https://localhost']
      : env.frontendUrl,
    credentials: true,
  }),
)
app.use('/api/public/trace', require('./modules/trace/trace.routes').publicRouter)
app.use(express.json({ limit: '1mb' }))

app.use('/api/health', healthRoutes)
app.use('/api/auth', authRoutes)
app.use('/api/admin', require('./modules/admin/admin.routes').createAdminRouter())
app.use('/api/organizations', createOrganizationRouter(requireAuth))
app.use('/api/batches', batchesRoutes)
app.use('/api/farms', farmsRoutes)
app.use('/api/farming-logs', farmingLogsRoutes)
app.use('/api/transports', transportsRoutes)
app.use('/api/distributor', require('./modules/distributor/distributor.routes'))
app.use('/api/lots', require('./modules/lots/lots.routes'))

app.use(notFoundHandler)
app.use(errorHandler)

module.exports = app

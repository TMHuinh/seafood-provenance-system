const supply = require('./supply-integrity.service')

async function harvest(request, response) {
  response.set('Cache-Control', 'no-store')
  response.json({ success: true, integrity: await supply.harvestForPond(request.auth.profile, request.params) })
}

async function transport(request, response) {
  response.set('Cache-Control', 'no-store')
  response.json({ success: true, integrity: await supply.transportForProfile(request.auth.profile, request.params) })
}

module.exports = { harvest, transport }

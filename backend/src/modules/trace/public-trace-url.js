const env = require('../../config/env')

function publicTraceUrl(traceCode) {
  return new URL(`/trace/${encodeURIComponent(traceCode)}`, env.frontendUrl).href
}

module.exports = { publicTraceUrl }

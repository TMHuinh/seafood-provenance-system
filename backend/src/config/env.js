const path = require('node:path')

require('dotenv').config({
  path: path.resolve(__dirname, '../../.env'),
})

const requiredVariables = [
  'SUPABASE_URL',
  'SUPABASE_SECRET_KEY',
  'SUPABASE_ANON_KEY',
]
const missingVariables = requiredVariables.filter((name) => !process.env[name])

if (missingVariables.length > 0) {
  throw new Error(
    `Missing required environment variables: ${missingVariables.join(', ')}`,
  )
}

const port = Number(process.env.PORT ?? 3000)

if (!Number.isInteger(port) || port < 1 || port > 65535) {
  throw new Error('PORT must be an integer between 1 and 65535')
}

const nodeEnv = process.env.NODE_ENV ?? 'development'
const frontendValue = process.env.FRONTEND_URL?.trim() ?? (nodeEnv === 'production' ? '' : 'http://localhost:5173')
const frontend = URL.parse(frontendValue)
const hostname = frontend?.hostname.replace(/\.$/, '') ?? ''
if (!frontend || !/^https?:\/\/[^/?#\\\s@]+\/?$/i.test(frontendValue) ||
    (!hostname.startsWith('[') && !hostname.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label)))) {
  throw new Error('FRONTEND_URL must be an absolute HTTP(S) origin')
}
const localHost = /(?:^|\.)localhost(?:\.localdomain)?$/.test(hostname) ||
  /^(127\.|0\.0\.0\.0$)/.test(hostname) ||
  /^\[::(?:1?\]|(?:ffff:)?7f[0-9a-f]{2}:|ffff:0:0\])/.test(hostname)
if (nodeEnv === 'production' && localHost) {
  throw new Error('FRONTEND_URL must use a public host in production')
}

module.exports = Object.freeze({
  nodeEnv,
  port,
  frontendUrl: frontend.origin,
  enableCapacitorAndroid: process.env.ENABLE_CAPACITOR_ANDROID === 'true',
  supabaseUrl: process.env.SUPABASE_URL,
  supabaseSecretKey: process.env.SUPABASE_SECRET_KEY,
  supabaseAnonKey: process.env.SUPABASE_ANON_KEY,
  databaseUrl: process.env.DATABASE_URL,
  databaseCaFile: process.env.DATABASE_SSL_CA_FILE,
  cloudinaryName: process.env.CLOUDINARY_NAME,
  cloudinaryApiKey: process.env.CLOUDINARY_API_KEY,
  cloudinaryApiSecret: process.env.CLOUDINARY_API_SECRET,
  blockchainRpcUrl: process.env.BLOCKCHAIN_RPC_URL,
  blockchainContractAddress: process.env.BLOCKCHAIN_CONTRACT_ADDRESS,
  blockchainIntegrityLegacyContracts: (process.env.BLOCKCHAIN_INTEGRITY_LEGACY_CONTRACTS ?? '')
    .split(',').map(address => address.trim()).filter(Boolean),
  blockchainPrivateKey: process.env.BLOCKCHAIN_PRIVATE_KEY,
  aiProvider: process.env.AI_PROVIDER?.trim(),
  aiBaseUrl: process.env.AI_BASE_URL?.trim(),
  aiModel: process.env.AI_MODEL?.trim(),
  aiApiKey: process.env.AI_API_KEY?.trim(),
})

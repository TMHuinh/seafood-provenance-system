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

module.exports = Object.freeze({
  nodeEnv: process.env.NODE_ENV ?? 'development',
  port,
  frontendUrl: process.env.FRONTEND_URL ?? 'http://localhost:5173',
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
  blockchainPrivateKey: process.env.BLOCKCHAIN_PRIVATE_KEY,
  aiProvider: process.env.AI_PROVIDER?.trim(),
  aiBaseUrl: process.env.AI_BASE_URL?.trim(),
  aiModel: process.env.AI_MODEL?.trim(),
  aiApiKey: process.env.AI_API_KEY?.trim(),
})

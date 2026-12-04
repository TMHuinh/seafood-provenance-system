import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'vn.seafoodprovenance.app',
  appName: 'Thủy sản Xanh',
  webDir: 'dist-android',
  server: {
    hostname: 'localhost',
    androidScheme: 'https',
  },
}

export default config

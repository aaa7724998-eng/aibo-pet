import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.aibopet.app',
  appName: 'Aibo',
  webDir: 'dist',
  android: {
    allowMixedContent: false,
    backgroundColor: '#FAF6F0',
  },
  server: {
    androidScheme: 'https',
  },
  plugins: {
    LocalNotifications: {
      iconColor: '#D97862',
    },
  },
}

export default config

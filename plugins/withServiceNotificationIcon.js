// The recording service's first notification comes from expo-location, which draws its small icon from a drawable called
// `notification_icon` (else the launcher icon, a colour blob in the status bar). The flock rule is one notification icon, `ic_stat_flock`
// (the cutout silhouette that @goose/app-icons writes), so after every other mod has run, make `notification_icon` a copy of it.
// The run card (modules/runr-run-card) uses ic_stat_flock directly.
const fs = require('node:fs')
const path = require('node:path')
const { withFinalizedMod } = require('expo/config-plugins')

module.exports = function withServiceNotificationIcon(config) {
  return withFinalizedMod(config, [
    'android',
    async (c) => {
      const res = path.join(c.modRequest.platformProjectRoot, 'app/src/main/res')
      let copied = 0
      for (const dir of fs.readdirSync(res)) {
        const src = path.join(res, dir, 'ic_stat_flock.png')
        if (dir.startsWith('drawable') && fs.existsSync(src)) {
          fs.copyFileSync(src, path.join(res, dir, 'notification_icon.png'))
          copied += 1
        }
      }
      if (copied === 0) throw new Error('withServiceNotificationIcon: no ic_stat_flock.png found; list @goose/app-icons in app.json first')
      return c
    },
  ])
}

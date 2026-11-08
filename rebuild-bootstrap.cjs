// Local derivative of WeFlow, upstream author cc; see LICENSE and REBUILD-NOTES.md.
const { app } = require('electron')
app.setName('oOo')
if(process.platform==='win32')app.setAppUserModelId('com.ooo.memory.app')
const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')

let portableProfile = ''
try {
  const settings = JSON.parse(fs.readFileSync(path.join(path.dirname(process.execPath), 'rebuild-profile.json'), 'utf8'))
  if (typeof settings.userDataPath === 'string' && path.isAbsolute(settings.userDataPath)) portableProfile = settings.userDataPath
} catch {}
const selectedProfile = process.env.WEFLOW_REBUILD_PROFILE || portableProfile || path.join(app.getPath('appData'), 'Alpha-WeFlow-Reference')
// Renderer self-tests always use their own child directory, never live config.
const profile = process.argv.includes('--rebuild-ui-test') ? path.join(selectedProfile, 'rebuild-ui-selftest') : process.argv.includes('--rebuild-theme-test') ? path.join(selectedProfile, 'rebuild-theme-selftest') : selectedProfile
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
process.env.WEFLOW_CONFIG_CWD = profile
process.env.WEFLOW_USER_DATA_PATH = profile
process.env.AUTO_UPDATE_ENABLED = 'false'
process.env.WEFLOW_USAGE_REPORT = '0'

if (process.argv.includes('--rebuild-local-media-test')) {
  process.env.WEFLOW_SYNTHETIC_TEST = '1' // Block sender actions during read-only media acceptance.
  require('./dist-electron/main.js')
  void require('./rebuild-media-acceptance.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-automatic-setup-test') || process.argv.includes('--rebuild-automatic-setup-run')) {
  require('./dist-electron/main.js')
  void require('./rebuild-automatic-setup-test.cjs')({ app, profile, keepOpen: process.argv.includes('--rebuild-automatic-setup-run') })
} else if (process.argv.includes('--rebuild-live-db-test')) {
  void require('./rebuild-live-db-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-components-test')) {
  void require('./rebuild-components-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-video-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-video-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-image-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-image-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-self-message-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-self-message-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-connection-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-connection-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-ui-test') || process.argv.includes('--rebuild-theme-test')) {
  process.env.WEFLOW_SYNTHETIC_TEST = '1'
  const source = path.join(process.resourcesPath, 'resources/selftest')
  const root = path.join(profile, 'fixtures')
  fs.mkdirSync(root, { recursive: true })
  fs.cpSync(path.join(source, 'accountId_self_1234'), path.join(root, 'accountId_self_1234'), { recursive: true })
  const key = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8')).key
  fs.writeFileSync(path.join(profile, 'WeFlow-config.json'), JSON.stringify({
    dbPath: root, myAccountId: 'accountId_self_1234', decryptKey: key,
    onboardingDone: true, agreementAccepted: true, theme: 'dark',
    analyticsConsent: false, logEnabled: false, httpApiEnabled: false,
    ...(process.argv.includes('--rebuild-popup-test') ? {glassEffectEnabled: false} : {}),
    ...(process.argv.includes('--rebuild-theme-test') ? { theme: 'light', interfaceStyle: 'default', ...(process.argv.includes('--rebuild-input-test')||process.argv.includes('--rebuild-headless-audit')?{silentStartup:true}:{}) } : {})
  }))
  require('./dist-electron/main.js')
  void require(process.argv.includes('--rebuild-theme-test') ? './rebuild-theme-test.cjs' : './rebuild-ui-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-self-test')) {
  void require('./rebuild-self-test.cjs')({ app, profile })
} else if (process.argv.includes('--rebuild-native-probe')) {
  app.whenReady().then(() => {
    const result = { scope: '仅验证组件初始化和释放，不打开账号、数据库或获取密钥', electron: process.versions.electron, app: app.getName(), version: app.getVersion(), packaged: app.isPackaged }
    try {
      const root = path.join(process.resourcesPath, 'resources')
      const manifest = JSON.parse(fs.readFileSync(path.join(root, 'rebuild-components.json'), 'utf8'))
      const component = manifest.components.wcdb
      for (const relative of [component.path, ...component.dependencies]) {
        const absolute = path.resolve(root, relative)
        if (!absolute.startsWith(root + path.sep)) throw new Error('组件路径越界')
        const actual = crypto.createHash('sha256').update(fs.readFileSync(absolute)).digest('hex')
        if (actual !== manifest.files[relative]) throw new Error('组件完整性核对失败')
      }
      const koffi = require('koffi')
      for (const name of ['vcruntime140.dll', 'vcruntime140_1.dll', 'msvcp140.dll', 'msvcp140_1.dll']) {
        const dll = path.join(path.dirname(process.execPath), name)
        if (fs.existsSync(dll)) koffi.load(dll)
      }
      koffi.load(path.join(root, 'wcdb/win32/x64/WCDB.dll'))
      const api = koffi.load(path.join(root, 'wcdb/win32/x64/wcdb_api.dll'))
      result.init_status = api.func('int32 wcdb_init()')()
      result.shutdown_status = api.func('int32 wcdb_shutdown()')()
      result.lifecycle_passed = result.init_status === 0 && result.shutdown_status === 0
    } catch (error) {
      result.error = String(error)
      result.lifecycle_passed = false
    }
    fs.writeFileSync(path.join(profile, 'native-probe.json'), JSON.stringify(result, null, 2), 'utf8')
    app.exit(result.lifecycle_passed ? 0 : 1)
  })
} else {
  try {
    require('./dist-electron/main.js')
    if(process.argv.includes('--rebuild-connect-ui-test'))app.whenReady().then(()=>{
      const {BrowserWindow}=require('electron');let ticks=0
      const timer=setInterval(()=>{const win=BrowserWindow.getAllWindows().find(w=>w.webContents.getURL().includes('/dist/index.html')&&!/notification-window|onboarding-window|agreement-window/.test(w.webContents.getURL())&&w.getSize()[0]>=700);if(win){win.show();win.setTitle('oOo · 连接验证');if(win.isVisible()){clearInterval(timer);fs.writeFileSync(path.join(profile,'connection-ui-ready.json'),JSON.stringify({ready:true}))}}if(++ticks>180)clearInterval(timer)},500)
    })
  }
  catch (error) {
    const diagnostic = String(error?.stack || error).replace(/\b[a-f0-9]{32,}\b/gi, '[已隐藏]')
    fs.writeFileSync(path.join(profile, 'startup-error.log'), diagnostic, 'utf8')
    app.exit(1)
  }
}

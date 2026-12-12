// Local derivative of WeFlow, upstream author cc; see LICENSE and REBUILD-NOTES.md.
const { app } = require('electron')
app.setName('oOo')
if(process.platform==='win32')app.setAppUserModelId('com.ooo.memory.app')
const fs = require('node:fs')
const path = require('node:path')

let portableProfile = ''
try {
  const settings = JSON.parse(fs.readFileSync(path.join(path.dirname(process.execPath), 'rebuild-profile.json'), 'utf8'))
  if (typeof settings.userDataPath === 'string' && path.isAbsolute(settings.userDataPath)) portableProfile = settings.userDataPath
} catch {}
const diagnosticProfile = process.env.WEFLOW_REBUILD_PROFILE || ''
const hasDiagnostic = flag => path.isAbsolute(diagnosticProfile) && process.argv.includes(flag)
const selectedProfile = diagnosticProfile || portableProfile || path.join(app.getPath('appData'), 'Alpha-WeFlow-Reference')
// Renderer self-tests always use their own child directory, never live config.
const profile = hasDiagnostic('--rebuild-ui-test') ? path.join(selectedProfile, 'rebuild-ui-selftest') : hasDiagnostic('--rebuild-theme-test') ? path.join(selectedProfile, 'rebuild-theme-selftest') : selectedProfile
fs.mkdirSync(profile, { recursive: true })
app.setPath('userData', profile)
process.env.WEFLOW_CONFIG_CWD = profile
process.env.WEFLOW_USER_DATA_PATH = profile
process.env.AUTO_UPDATE_ENABLED = 'false'

if (hasDiagnostic('--rebuild-local-media-test')) {
  process.env.WEFLOW_SYNTHETIC_TEST = '1' // Block sender actions during read-only media acceptance.
  require('./dist-electron/main.js')
  void require('./rebuild-media-acceptance.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-automatic-setup-test') || hasDiagnostic('--rebuild-automatic-setup-run')) {
  require('./dist-electron/main.js')
  void require('./rebuild-automatic-setup-test.cjs')({ app, profile, keepOpen: process.argv.includes('--rebuild-automatic-setup-run') })
} else if (hasDiagnostic('--rebuild-live-db-test')) {
  void require('./rebuild-live-db-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-components-test')) {
  void require('./rebuild-components-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-video-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-video-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-image-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-image-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-self-message-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-self-message-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-connection-test')) {
  require('./dist-electron/main.js')
  void require('./rebuild-connection-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-ui-test') || hasDiagnostic('--rebuild-theme-test')) {
  process.env.WEFLOW_SYNTHETIC_TEST = '1'
  const source = path.join(process.resourcesPath, 'resources/selftest')
  const root = path.join(profile, 'fixtures')
  if (!hasDiagnostic('--rebuild-conversation-restart')) {
    fs.mkdirSync(root, { recursive: true })
    fs.cpSync(path.join(source, 'accountId_self_1234'), path.join(root, 'accountId_self_1234'), { recursive: true })
    const key = JSON.parse(fs.readFileSync(path.join(source, 'manifest.json'), 'utf8')).key
    fs.writeFileSync(path.join(profile, 'WeFlow-config.json'), JSON.stringify({
    dbPath: root, myAccountId: 'accountId_self_1234', decryptKey: key,
    onboardingDone: true, agreementAccepted: true, theme: 'dark',
    analyticsConsent: hasDiagnostic('--rebuild-conversation-tools-test'), logEnabled: false, httpApiEnabled: false,
    ...(process.argv.includes('--rebuild-popup-test') ? {glassEffectEnabled: false} : {}),
    ...(process.argv.includes('--rebuild-theme-test') ? { theme: 'light', interfaceStyle: 'default', ...(process.argv.includes('--rebuild-input-test')||process.argv.includes('--rebuild-headless-audit')?{silentStartup:true}:{}) } : {})
    }))
  } else {
    const previous = JSON.parse(fs.readFileSync(path.join(profile, 'conversation-tools-result.json'), 'utf8'))
    const settings = JSON.parse(fs.readFileSync(path.join(profile, 'WeFlow-config.json'), 'utf8'))
    if (!previous.passed || !previous.syntheticAccountOnly || settings.dbPath !== root || settings.myAccountId !== 'accountId_self_1234') {
      throw new Error('A completed synthetic conversation test is required for restart acceptance')
    }
  }
  require('./dist-electron/main.js')
  void require(process.argv.includes('--rebuild-theme-test') ? './rebuild-theme-test.cjs' : './rebuild-ui-test.cjs')({ app, profile })
} else if (hasDiagnostic('--rebuild-self-test')) {
  void require('./rebuild-self-test.cjs')({ app, profile })
} else {
  try {
    require('./dist-electron/main.js')
    if(hasDiagnostic('--rebuild-connect-ui-test'))app.whenReady().then(()=>{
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

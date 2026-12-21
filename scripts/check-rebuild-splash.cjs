const assert = require('node:assert/strict')
const { EventEmitter } = require('node:events')
const fs = require('node:fs')
const path = require('node:path')
const test = require('node:test')
const vm = require('node:vm')
const { parseHTML } = require('linkedom')
const ts = require('typescript')

const splashSource = fs.readFileSync(path.join(__dirname, '../public/splash.html'), 'utf8')

function startSplash(search = '', dark = false) {
  const { document } = parseHTML(splashSource)
  const systemTheme = {
    matches: dark,
    addEventListener(type, listener) {
      assert.equal(type, 'change')
      this.onChange = listener
    },
  }
  const context = vm.createContext({ document, location: { search }, URLSearchParams, matchMedia: () => systemTheme })
  for (const script of document.querySelectorAll('script')) {
    vm.runInContext(script.textContent, context)
  }
  return { document, systemTheme, updateProgress: context.updateProgress }
}

test('splash follows the saved theme and updates live for the system theme', () => {
  const light = startSplash('?themeMode=light&version=0.9.0-rc.25', true)
  assert.equal(light.document.documentElement.dataset.mode, 'light')
  assert.equal(light.document.getElementById('versionText').textContent, '0.9.0-rc.25')
  assert.equal(light.systemTheme.onChange, undefined)

  const system = startSplash('?themeMode=system', true)
  assert.equal(system.document.documentElement.dataset.mode, 'dark')
  assert.equal(system.document.getElementById('versionText').hidden, true)
  system.systemTheme.matches = false
  system.systemTheme.onChange()
  assert.equal(system.document.documentElement.dataset.mode, 'light')
})

test('splash preserves real status text and exposes determinate or waiting progress', () => {
  const { document, updateProgress } = startSplash()
  const status = document.getElementById('progressText')
  const progress = document.getElementById('progress')
  const fill = document.getElementById('progressFill')
  assert.equal(progress.getAttribute('aria-valuenow'), '0')

  updateProgress(10, '正在初始化…', false)
  assert.equal(status.textContent, '正在初始化…')
  assert.equal(progress.getAttribute('aria-valuenow'), '10')
  assert.equal(fill.style.transform, 'scaleX(0.1)')

  updateProgress(70, '正在准备主窗口…', true)
  assert.equal(status.textContent, '正在准备主窗口…')
  assert.equal(progress.hasAttribute('aria-valuenow'), false)
  assert.equal(progress.hasAttribute('data-waiting'), true)
  assert.equal(fill.style.getPropertyValue('transform') || '', '')

  updateProgress(110, '<完成>', false)
  assert.equal(status.textContent, '<完成>')
  assert.equal(status.childElementCount, 0)
  assert.equal(progress.getAttribute('aria-valuenow'), '100')
  assert.equal(progress.hasAttribute('data-waiting'), false)
  assert.equal(fill.style.transform, 'scaleX(1)')
})

test('splash opens only after a successful navigation, even if it can paint earlier', async () => {
  const source = fs.readFileSync(path.join(__dirname, '../electron/main.ts'), 'utf8')
  const syntax = ts.createSourceFile('main.ts', source, ts.ScriptTarget.Latest, true)
  const createSplash = syntax.statements.find(statement =>
    ts.isFunctionDeclaration(statement) && statement.name?.text === 'createSplashWindow')
  assert.ok(createSplash)
  const script = ts.transpile(createSplash.getText(syntax), { target: ts.ScriptTarget.ES2022 })

  for (const fails of [false, true]) {
    let window
    class BrowserWindow extends EventEmitter {
      constructor(options) {
        super()
        assert.equal(options.show, false)
        window = this
      }
      isDestroyed() { return false }
      show() { this.shown = true }
      async loadFile() {
        this.emit('ready-to-show')
        assert.equal(this.shown, undefined)
        if (fails) throw new Error('splash file unavailable')
      }
    }
    const context = vm.createContext({
      BrowserWindow, process: { env: {} }, configService: null, join: path.join,
      __dirname, splashWindow: null, resolveAppIconPath: () => undefined,
      app: { getVersion: () => '0.9.0-rc.25' },
    })
    vm.runInContext(script, context)
    if (fails) {
      await assert.rejects(context.createSplashWindow(), /splash file unavailable/)
      assert.equal(window.shown, undefined)
    } else {
      await context.createSplashWindow()
      assert.equal(window.shown, true)
    }
  }
})

test('first use shows the privacy terms and keeps the agreement reachable in About', () => {
  const ui = file => fs.readFileSync(path.join(__dirname, '../src', file), 'utf8')
  const app = ui('App.tsx')
  const firstRun = app.slice(app.indexOf('{showAgreement && !agreementLoading && ('), app.indexOf('<UpdateDialog'))
  const intro = ui('components/ProductIntroduction.tsx')
  for (const html of [splashSource,firstRun,intro,ui('pages/AgreementPage.tsx')]) {
    assert.doesNotMatch(html, /weflow|上游项目|改编自|开源致谢/i)
  }
  assert.match(firstRun, /用户协议与隐私政策/)
  assert.match(firstRun, /disabled=\{!agreementChecked\}/)
  assert.match(intro, /openAgreementWindow\(\)/)
})

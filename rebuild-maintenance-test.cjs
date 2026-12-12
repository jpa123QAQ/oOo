// Exercise the installed renderer, workers, and file outputs on the bundled fixture.
module.exports = async ({ app, profile }) => {
  const { BrowserWindow } = require('electron')
  const assert = require('node:assert/strict')
  const fs = require('node:fs')
  const path = require('node:path')
  const tar = require('tar')
  const Excel = require('exceljs')
  const report = { passed: false, syntheticAccountOnly: true, checks: [] }
  const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
  const until = async predicate => {
    const deadline = Date.now() + 12_000
    while (Date.now() < deadline) {
      const value = await predicate()
      if (value) return value
      await pause(60)
    }
    throw Error('Timed out: ' + report.stage)
  }

  try {
    assert.equal(process.env.WEFLOW_SYNTHETIC_TEST, '1')
    await app.whenReady()
    report.stage = 'connected fixture'
    const win = await until(() => BrowserWindow.getAllWindows().find(item =>
      !item.isDestroyed() && item.webContents.getURL().includes('/dist/index.html')))
    win.webContents.setBackgroundThrottling(false)
    const js = code => win.webContents.executeJavaScript(code)
    await until(() => js("location.hash === '#/home' && Boolean(document.querySelector('.studio-connection.online'))"))

    report.stage = 'search chat'
    const search = await js("window.electronAPI.chat.searchMessages('第二条','friend',10)")
    assert.equal(search.success, true, search.error)
    assert.ok(search.messages.some(message => message.parsedContent.includes('第二条')))
    report.checks.push('聊天关键词搜索返回对应消息')

    report.stage = 'advanced transfer forms'
    await js("location.hash='/advanced?tab=official'")
    await until(() => js("Boolean([...document.querySelectorAll('.advanced-nav button.selected')].find(button=>button.textContent==='公众号文章导出')) && Boolean(document.querySelector('.transfer-form'))"))
    assert.equal(await js("Boolean([...document.querySelectorAll('.transfer-form option')].find(option=>option.textContent==='每天'))"), true)
    await js("location.hash='/advanced?tab=media'")
    await until(() => js("Boolean([...document.querySelectorAll('.advanced-nav button.selected')].find(button=>button.textContent==='微信媒体补齐')) && document.querySelector('.transfer-form select')?.options.length>1"))
    report.checks.push('公众号定时设置和媒体补齐会话范围在正式界面可用')

    const output = path.join(profile, 'acceptance-files')
    fs.mkdirSync(output)
    const formats = {
      chatlab: 'json', 'chatlab-jsonl': 'jsonl', json: 'json', 'arkme-json': 'json',
      html: 'html', markdown: 'md', txt: 'txt', excel: 'xlsx', weclone: 'csv', sql: 'sql'
    }
    for (const [format, extension] of Object.entries(formats)) {
      report.stage = 'chat export ' + format
      const destination = path.join(output, format + '.' + extension)
      const result = await js(`window.electronAPI.export.exportSession('friend',${JSON.stringify(destination)},${JSON.stringify({
        format, exportMedia: false, exportAvatars: false
      })})`)
      assert.equal(result.success, true, result.error)
      assert.ok(fs.statSync(destination).size > 40)
      if (format === 'excel') {
        const workbook = new Excel.Workbook()
        await workbook.xlsx.readFile(destination)
        assert.ok(workbook.worksheets.some(sheet => sheet.actualRowCount > 1))
      } else {
        assert.ok(fs.readFileSync(destination, 'utf8').includes('第二条'), 'exported sample message is present')
      }
      report.checks.push('聊天导出 ' + format)
    }

    report.stage = 'batch chat export'
    const batchDirectory = path.join(output, 'batch')
    const batch = await js(`window.electronAPI.export.exportSessions(['friend'],${JSON.stringify(batchDirectory)},{format:'json',exportMedia:false})`)
    assert.equal(batch.success, true, batch.error)
    assert.equal(batch.successCount, 1)
    assert.ok(fs.readFileSync(batch.sessionOutputPaths.friend, 'utf8').includes('第二条'))
    report.checks.push('导出中心批量任务产生可读文件')
    report.stage = 'concurrent Markdown export'
    const sessions = Array.from({length: 7}, (_, i) => 'archive_' + i)
    const write = require('./rebuild-synthetic-writer.cjs')
    write(profile, 'message/message_1.db', sessions.map((id, i) => {
      const table = 'Msg_' + require('node:crypto').createHash('md5').update(id).digest('hex')
      return `CREATE TABLE "${table}"(local_id INTEGER PRIMARY KEY, create_time INTEGER, local_type INTEGER, real_sender_id INTEGER, message_content TEXT);
        WITH RECURSIVE series(n) AS (SELECT 1 UNION ALL SELECT n+1 FROM series WHERE n < ${i ? 3 : 6200})
        INSERT INTO "${table}" SELECT n,1710000000+n,CASE WHEN ${i} = 1 AND n = 2 THEN 34 ELSE 1 END,2,'样本 ' || n || ' 结束' FROM series;`
    }).join(''))
    const markdownDir = path.join(output, '导出测试')
    const runMarkdown = () => js(`window.electronAPI.export.exportSessions(${JSON.stringify(sessions)},${JSON.stringify(markdownDir)},{
      format:'markdown',exportWriteLayout:'A',exportAvatars:true,exportMedia:true,exportImages:true,
      exportVoices:true,exportEmojis:true,exportVideos:false,exportFiles:false,exportVoiceAsText:true,
      exportConcurrency:4, exportConflictStrategy:'incremental'
    })`)
    const multi = await runMarkdown()
    assert.equal(multi.success, true, JSON.stringify(multi.failedSessionErrors) || multi.error)
    assert.equal(multi.successCount, sessions.length)
    assert.equal(fs.readdirSync(profile).some(name => name.startsWith('export-view-')), false)
    assert.match(fs.readFileSync(multi.sessionOutputPaths[sessions[1]],'utf8'), /语音/)
    const longFile = fs.readFileSync(multi.sessionOutputPaths[sessions[0]],'utf8')
    assert.equal((longFile.match(/样本 [0-9]+ 结束/g) || []).length, 6200)
    report.checks.push('四路并发 Markdown 导出七个会话，长会话 6200 条完整')


    report.stage = 'contacts export'
    for (const format of ['json', 'csv', 'vcf']) {
      const folder = path.join(output, 'contacts-' + format)
      const result = await js(`window.electronAPI.export.exportContacts(${JSON.stringify(folder)},${JSON.stringify({
        format, exportAvatars: false, contactTypes: { friends: true, groups: false, officials: false, blocked: false },
        selectedUsernames: ['friend']
      })})`)
      assert.equal(result.success, true, result.error)
      const file = fs.readdirSync(folder).find(name => name.endsWith('.' + format))
      assert.ok(file)
      assert.ok(fs.readFileSync(path.join(folder, file), 'utf8').includes('演示'))
      report.checks.push('通讯录导出 ' + format)
    }

    report.stage = 'backup capability and manifest inspection'
    await js("location.hash='/backup'")
    await until(() => js("Boolean(document.querySelector('.backup-page [role=status]'))"))
    assert.equal(await js("document.querySelector('.backup-actions .primary-btn').disabled"), true)
    const emptyBackup = path.join(output, 'empty-backup.tar.gz')
    const empty = await js(`window.electronAPI.backup.create({outputPath:${JSON.stringify(emptyBackup)}})`)
    assert.equal(empty.success, false)
    assert.equal(fs.existsSync(emptyBackup), false, 'empty backup was written')
    const manifestFile = path.join(output, 'manifest.json')
    const malformed = path.join(output, 'invalid-backup.tar')
    fs.writeFileSync(manifestFile, JSON.stringify({ version: 1, type: 'weflow-db-snapshots' }))
    await tar.c({ file: malformed, cwd: output }, ['manifest.json'])
    const inspected = await js(`window.electronAPI.backup.inspect({archivePath:${JSON.stringify(malformed)}})`)
    assert.equal(inspected.success, false)
    assert.match(inspected.error, /备份包清单不完整/)
    report.checks.push('备份能力限制、空备份、损坏清单有明确反馈')
    delete report.stage
    report.passed = true
  } catch (error) {
    report.error = error.stack || String(error)
  } finally {
    fs.writeFileSync(path.join(profile, 'maintenance-result.json'), JSON.stringify(report, null, 2))
    app.exit(report.passed ? 0 : 1)
  }
}

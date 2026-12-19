import { useEffect, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { RefreshCw, RotateCcw, Search } from 'lucide-react'
import audit from '../rebuild-feature-audit.json'
import './RebuildAdvancedPage.scss'
import RebuildTransfersPanel from './RebuildTransfersPanel'

type RecordItem = { sessionId: string; localId: number; dbPath: string; inserted: boolean }

export default function RebuildAdvancedPage() {
  const [searchParams,setSearchParams] = useSearchParams()
  const target=searchParams.get('tab')
  const tab=target==='audit'||target==='official'||target==='media'?target:'history'
  const setTab=(tab:string)=>setSearchParams(prev=>{const next=new URLSearchParams(prev);next.set('tab',tab);return next},{replace:true})
  const [records, setRecords] = useState<RecordItem[]>([])
  const [status, setStatus] = useState('')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const reload = async () => {
    setBusy(true)
    try {
      const result = await window.electronAPI.chat.getMutationHistory()
      if (!result.success) { setRecords([]); setStatus(result.error || '连接数据库后可查看编辑记录'); return }
      setRecords(result.records || [])
      setStatus('修改保存在本地副本中。原微信数据库保持只读；有编辑记录的副本会保留，供随时恢复。')
    } catch { setStatus('连接数据库后可查看编辑记录。') }
    finally { setBusy(false) }
  }
  useEffect(() => { void reload() }, [])
  const restore = async (record: RecordItem) => {
    setBusy(true)
    try {
      const result = await window.electronAPI.chat.restoreMessage(record.sessionId, record.localId, record.dbPath)
      if (!result.success) { setStatus(result.error || '恢复失败'); return }
      await reload()
      setStatus('已恢复原消息，重新进入会话可查看。')
      // Reset retained renderer message caches after the backend invalidated its cache.
      window.setTimeout(() => window.location.reload(), 500)
    } catch (error) { setStatus(String(error)) }
    finally { setBusy(false) }
  }
  const filtered = audit.channels.filter(row => `${row.key} ${row.channel} ${row.feature_group} ${row.status}`.toLowerCase().includes(query.toLowerCase()))
  return <div className="rebuild-advanced">
    <aside className="advanced-nav"><h2>高级功能</h2>
      <button className={tab === 'history' ? 'selected' : ''} onClick={() => setTab('history')}>消息编辑与恢复</button>
      <button className={tab === 'official' ? 'selected' : ''} onClick={() => setTab('official')}>公众号文章导出</button>
      <button className={tab === 'media' ? 'selected' : ''} onClick={() => setTab('media')}>微信媒体补齐</button>
      <button className={tab === 'audit' ? 'selected' : ''} onClick={() => setTab('audit')}>功能逐项对照</button>
    </aside>
    <section className="advanced-content">
      {tab === 'official' || tab === 'media' ? <RebuildTransfersPanel key={tab} mode={tab} /> : tab === 'history' ? <>
        <h1>消息编辑与恢复</h1><p>在聊天中右键消息，可修改文字、时间或源码。已删除的消息也可在此恢复。</p>
        <div className="advanced-card"><div className="advanced-card-heading"><h3>编辑记录</h3><button disabled={busy} onClick={() => void reload()}><RefreshCw size={15} />刷新</button></div>
          <p role="status">{status}</p>
          {!records.length ? <div className="advanced-empty">暂无可恢复的编辑记录</div> : <table><thead><tr><th>会话</th><th>消息 ID</th><th>记录</th><th /></tr></thead><tbody>{records.map(record => <tr key={`${record.dbPath}:${record.localId}`}><td>{record.sessionId || '未定位会话'}</td><td>{record.localId}</td><td>{record.inserted ? '新增本地消息' : '修改或删除'}</td><td><button disabled={busy || !record.sessionId} onClick={() => void restore(record)}><RotateCcw size={14} />恢复</button></td></tr>)}</tbody></table>}
        </div>
      </> : <>
        <h1>功能逐项对照</h1><p>从 Alpha 0.3.5 安装包定位的 280 个 IPC 通道。存在源码或按钮均不代表运行验收通过。</p>
        <div className="advanced-card"><p>已在微信 4.1.15.56 验证数据库连接、会话及联系人读取。公众号历史分页和正文已通过指定账号验证；全量逐篇导出、真实发送和各类加密媒体补齐仍需分别验收。</p></div>
        <label className="advanced-search"><Search size={17} /><input value={query} onChange={event => setQuery(event.target.value)} placeholder="搜索模块、方法或接口" /></label>
        <table><thead><tr><th>模块</th><th>原版接口与位置</th><th>当前开发版</th></tr></thead><tbody>{filtered.map(row => <tr key={row.channel}><td>{row.feature_group}</td><td>{row.key}<small>{row.source}:{row.line}</small><small>{row.channel}</small></td><td>{row.source_rebuild_status}</td></tr>)}</tbody></table>
      </>}
    </section>
  </div>
}

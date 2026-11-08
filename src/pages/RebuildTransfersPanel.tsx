import { useEffect, useState } from 'react'
import { FolderOpen, Pause, Play, RefreshCw } from 'lucide-react'
import type { ElectronAPI } from '../types/electron'
import type { ChatSession } from '../types/models'

type Status = Awaited<ReturnType<ElectronAPI['transfers']['status']>>
const stateNames: Record<string, string> = { pending: '等待开始', indexing: '获取历史目录', exporting: '保存文章', paused: '已暂停', needs_login: '需要重新连接', error: '任务中断', completed: '已完成', completed_with_errors: '有未完成项目', running: '正在补齐' }

export default function RebuildTransfersPanel({ mode }: { mode: 'official' | 'media' }) {
  const [status, setStatus] = useState<Status>({ history: [], media: [] })
  const [target, setTarget] = useState('gcdyweixin')
  const [connection, setConnection] = useState<Awaited<ReturnType<ElectronAPI['transfers']['connectHistory']>>>()
  const [directory, setDirectory] = useState('')
  const [hours, setHours] = useState(0)
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [conversation, setConversation] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const api = window.electronAPI.transfers
  const refresh = async () => { try { setStatus(await api.status()) } catch { setMessage('无法读取任务状态') } }
  useEffect(() => { void refresh(); const timer = window.setInterval(() => void refresh(), 1500); return () => window.clearInterval(timer) }, [])
  useEffect(() => { if (mode === 'media') void window.electronAPI.chat.getSessions().then(result => setSessions(result.sessions || [])).catch(() => setMessage('请先连接微信数据库')) }, [mode])
  const action = async (fn: () => Promise<unknown>) => { setBusy(true); setMessage(''); try { await fn(); await refresh() } catch (error) { setMessage(String(error).replace(/^Error: Error invoking remote method '[^']+': Error: /, '')) } finally { setBusy(false) } }
  return <>
    <h1>{mode === 'official' ? '公众号文章导出' : '微信媒体补齐'}</h1>
    {mode === 'official' ? <>
      <p>从公众号历史第一页持续读取到末页，再保存文章正文和媒体。支持 Markdown、网页、JSON 和表格，关闭后可继续。</p>
      <div className="advanced-card transfer-form">
        <label>公众号<input value={target} onChange={e => { setTarget(e.target.value); setConnection(undefined) }} placeholder="公众号文章链接、标识或 gcdyweixin" /></label>
        <button disabled={busy || !target.trim()} onClick={() => void action(async () => { const result = await api.connectHistory(target); setConnection(result); setMessage(result.connected ? '已连接，可以开始完整历史导出。' : result.error || '') })}><RefreshCw size={15} />{busy ? '正在连接…' : '连接微信'}</button>
        {connection && !connection.connected && <div className="transfer-guidance"><p>在已登录的微信内进入下面的公众号主页，再点开其中任意一篇文章并保持打开，随后点击“连接微信”。</p><input aria-label="公众号历史地址" readOnly value={connection.homeUrl} onFocus={e => e.target.select()} /><p>可选中复制到微信内打开。登录信息只在本机使用。</p></div>}
        <label>保存位置<div className="transfer-inline"><input readOnly value={directory} placeholder="选择文章保存文件夹" /><button disabled={busy} onClick={() => void action(async () => { const result = await api.chooseDirectory(); if (result.path) setDirectory(result.path) })}><FolderOpen size={15} />选择</button></div></label>
        <label>定时导出<select value={hours} onChange={e => setHours(Number(e.target.value))}><option value={0}>仅本次</option><option value={6}>每 6 小时</option><option value={24}>每天</option><option value={168}>每周</option></select></label>
        <p>定时导出在软件运行期间执行；登录过期会暂停并保留进度。</p>
        <button disabled={busy || !directory || !connection?.connected} onClick={() => void action(() => api.startHistory({ biz: connection!.biz, name: connection!.name, outputRoot: directory, intervalHours: hours }))}><Play size={15} />导出完整历史</button>
        {connection?.connected && <button disabled={busy} onClick={() => void action(async () => { await api.disconnectHistory(connection.biz); setConnection(undefined); setMessage('已清除本机保存的公众号连接信息。') })}>断开连接</button>}
      </div>
      {status.history.map(job => <div key={job.id} className="advanced-card transfer-job"><div className="advanced-card-heading"><h3>{job.name}</h3><span>{stateNames[job.state] || job.state}</span></div><p>历史分页 {job.pages} 页 · 收录 {job.indexed} 篇 · 已保存 {job.exported} 篇 · 失败 {job.failed} 篇 · 缺失媒体 {job.mediaErrors} 项</p><p>{job.historyComplete ? '服务器已明确返回历史末页' : '尚未到达历史末页'}{job.intervalHours ? ` · 每 ${job.intervalHours} 小时更新` : ''}</p>{job.error && <p role="alert">{job.error}</p>}<div className="transfer-actions"><button disabled={busy || ['indexing', 'exporting'].includes(job.state)} onClick={() => void action(() => api.resumeHistory(job.id))}><Play size={14} />继续 / 重试</button><button disabled={busy || !['indexing', 'exporting'].includes(job.state)} onClick={() => void action(() => api.pauseHistory(job.id))}><Pause size={14} />暂停</button><button onClick={() => void action(() => api.openHistory(job.id))}><FolderOpen size={14} />打开目录</button></div></div>)}
    </> : <>
      <p>使用当前登录微信的 CDN 缓存，补齐消息原图、视频、实况视频和文件。下载后先解密并核对完整性，再供本地聊天查看。</p>
      <div className="advanced-card transfer-form"><label>补齐范围<select value={conversation} onChange={e => setConversation(e.target.value)}><option value="">选择会话</option>{sessions.map(session => <option key={session.username} value={session.username}>{session.displayName || session.username}</option>)}</select></label><p>请先在设置中连接微信数据库并取得图片密钥。客户端版本从已打开的公众号页面读取；缓存无法对应当前账号时会停止补齐。</p><button disabled={busy || !conversation || status.media.some(j => j.state === 'running')} onClick={() => void action(() => api.startMedia(conversation))}><Play size={15} />开始补齐</button></div>
      {status.media.map(job => <div className="advanced-card transfer-job" key={job.id}><div className="advanced-card-heading"><h3>{sessions.find(s => s.username === job.conversation)?.displayName || job.conversation}</h3><span>{stateNames[job.state] || job.state}</span></div><p>扫描 {job.scanned} 条消息 · 已补齐 {job.recovered} 项 · 失败 {job.failed} 项 · 缺少下载信息 {job.skipped} 项</p>{job.state === 'running' && <><p>{job.current}</p><progress max={job.totalBytes || 1} value={job.bytes} /></>}{job.error && <p role="alert">{job.error}</p>}<div className="transfer-actions"><button disabled={busy || job.state === 'running'} onClick={() => void action(() => api.resumeMedia(job.id))}><Play size={14} />继续 / 重试</button><button disabled={busy || job.state !== 'running'} onClick={() => void action(() => api.pauseMedia(job.id))}><Pause size={14} />暂停</button><button onClick={() => void action(() => api.openMedia(job.id))}><FolderOpen size={14} />打开补齐文件</button></div></div>)}
    </>}
    <p role="status">{message}</p>
  </>
}

import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Bell, Sparkles } from 'lucide-react'
import { NotificationToast, type NotificationData } from './NotificationToast'
import './NotificationPreview.scss'

export default function NotificationPreview() {
  const demo=useMemo<NotificationData>(()=>({id:'glass-demo',sessionId:'',title:'一条新的消息',content:'今天的故事，也值得好好收藏。',timestamp:Math.floor(Date.now()/1000)}),[])
  const [floating,setFloating]=useState<NotificationData|null>(null)
  const [opened,setOpened]=useState(false)
  const [sampleVisible, setSampleVisible] = useState(true)
  const preview=()=>{setOpened(false);setFloating({...demo,id:`preview-${Date.now()}`})}
  return <section className="notification-design" aria-label="液态玻璃消息弹窗预览">
    <div className="notification-design-heading"><div><span>LIQUID GLASS</span><h3>让消息，轻盈地出现。</h3><p>通透边缘、柔和折射与圆角浮层。悬停或聚焦可停留阅读。</p></div><Sparkles size={21}/></div>
    <div className="notification-preview-scene"><div className="notification-preview-orb one"/><div className="notification-preview-orb two"/><span className="notification-preview-caption">A SMALL MOMENT / 一刻消息</span>
      {sampleVisible ? (
        <div className="notification-demo-static">
          <NotificationToast preview data={demo} duration={0} initialVisible
            onClose={() => setSampleVisible(false)} onClick={() => setOpened(true)} />
        </div>
      ) : (
        <button className="notification-restore" type="button" onClick={() => setSampleVisible(true)}>重新显示示例</button>
      )}
    </div>
    <div className="notification-preview-actions"><span>预览只显示示例内容</span><button type="button" className="btn" onClick={preview}><Bell size={14}/>预览消息弹窗</button></div>
    {opened&&<p className="notification-preview-opened" role="status">消息弹窗的点击交互已预览</p>}
    {floating&&createPortal(<div className="notification-demo-floating" aria-label="示例消息弹窗"><NotificationToast preview data={floating} duration={6000} onClose={()=>setFloating(null)} onClick={()=>setOpened(true)}/></div>,document.body)}
  </section>
}

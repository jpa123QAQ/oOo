import { BarChart3, Check, FileText, Image as Picture, MessageCircle, Settings } from 'lucide-react'

// The same registry drives the editor, route resolution and imported overrides.
export const sections = [
  ['工作区','首页','home','cards','最近的对话','打开档案','回顾这一年'],
  ['工作区','任务选择','tasks','cards','选择任务','回顾聊天','年度报告'],
  ['工作区','聊天','chat','chat','小晴','今晚一起看星星吗？','天台见。'],
  ['工作区','聊天记录','chat-history','feed','聊天记录','今晚见','记得带相机'],
  ['工作区','通讯录','contacts','feed','我的联系人','小晴','天文社'],
  ['工作区','朋友圈','sns','photo','今晚的月亮','小晴','刚刚'],
  ['工作区','图片与视频','resources','photo','按时间浏览','图片','视频'],
  ['分析与回顾','聊天分析','analytics','chart','活跃时段','消息数量','对话趋势'],
  ['分析与回顾','私聊分析','analytics/private','chart','每周对话','发送','接收'],
  ['分析与回顾','群聊分析','analytics/group','chart','群聊活跃度','成员','消息'],
  ['分析与回顾','情感分析','relationship-analysis','chart','互动变化','话题','回复建议'],
  ['分析与回顾','关系成就','relationship-achievements','cards','共同经历','初次对话','周年纪念'],
  ['分析与回顾','年度报告','annual-report','chart','这一年的回声','聊天天数','活跃月份'],
  ['分析与回顾','双人报告','dual-report','chart','我们的时光','共同话题','消息往来'],
  ['分析与回顾','我的足迹','footprint','chart','足迹概览','本周','本月'],
  ['智能工具','AI 助手','ai','ai','想找回哪一段聊天？','一起回顾最近的对话','问问助手…'],
  ['智能工具','AI 克隆','ai-clone','chat','模拟对话','准备出发了吗？','马上就好。'],
  ['智能工具','灵感信箱','insight-inbox','feed','我的灵感','星轨拍摄计划','周末阅读清单'],
  ['数据管理','导出中心','export','list','导出聊天记录','选择会话','选择格式'],
  ['数据管理','数据库备份','backup','list','本地备份','备份目录','备份计划'],
  ['数据管理','其他资料','biz','feed','订阅与内容','文章收藏','最近浏览'],
  ['数据管理','消息编辑与恢复','advanced/history','list','编辑记录','本地副本','恢复原消息'],
  ['数据管理','公众号文章导出','advanced/official','list','导出文章','选择公众号','导出格式'],
  ['数据管理','微信媒体补齐','advanced/media','list','检查本地媒体','原图','视频与文件'],
  ['数据管理','功能逐项对照','advanced/audit','list','功能对照','模块','可用性'],
  ['应用','账号管理','account-management','list','账号管理','当前账号','切换账号'],
  ['应用','设置','settings','list','个性化','界面风格','消息提醒'],
  ['应用','消息弹窗','notification-window','notice','收到一条新消息','小晴','我到啦！'],
  ['应用','报错核对','error-reference-window','list','常见问题','搜索错误码','故障排查'],
  ['应用','初始化向导','onboarding-window','list','开始使用','选择目录','连接档案'],
  ['应用','使用协议','agreement-window','list','使用协议','隐私说明','许可协议'],
  ['应用','视频播放','video-player-window','photo','本地视频','播放','音量'],
  ['应用','图片查看','image-viewer-window','photo','图片预览','缩放','查看原图']
] as const
export type ModuleId = typeof sections[number][2]
export const groups = Array.from(new Set(sections.map(s=>s[0])))
export const info = (id:string)=>sections.find(s=>s[2]===id) ?? sections[0]
export function routeModule(url:string):ModuleId {
  const [route,query]=url.replace(/^#?\//,'').split('?')
  if(route==='advanced') return info('advanced/'+(new URLSearchParams(query).get('tab')||'history'))[2]
  if(route.startsWith('chat-history')) return 'chat-history'
  if(route==='chat-window')return 'chat'
  if(route==='group-analytics')return 'analytics/group'
  if(route.startsWith('deep-chat'))return 'ai'
  if(route.startsWith('analytics/private'))return 'analytics/private'
  if(route.startsWith('analytics/group'))return 'analytics/group'
  return info(route.split('/')[0])[2]
}

export function ModuleScene({id}:{id:ModuleId}){
  const [,,,kind,title,a,b]=info(id)
  const Icon=kind==='chart'?BarChart3:kind==='feed'?MessageCircle:kind==='photo'?Picture:kind==='list'?Settings:FileText
  return <div className={'studio-sample sample-'+kind}>
    <div className="sample-summary"><Icon size={19}/><strong>{title}</strong></div>
    {kind==='chart'&&<div className="sample-bars">{[21,42,38,75,56,90,44,78,59,83,62,38].map((n,i)=><i key={i} style={{height:n+'%'}}/>)}</div>}
    {kind==='photo'&&<div className="sample-images"><i/><i/><i/></div>}
    <div className="sample-list">{[a,b].map((s,i)=><div key={i}><span>{kind==='feed'?s[0]:<Check size={13}/>}</span>{s}</div>)}</div>
  </div>
}

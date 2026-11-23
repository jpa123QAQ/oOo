export interface ArchiveTask { id: string; title: string; english: string; description: string; route: string; note: string }
export interface ArchiveCategory { id: string; title: string; english: string; tasks: ArchiveTask[] }
export const archiveCategories: ArchiveCategory[] = [
  { id:'records', title:'记忆档案', english:'MEMORIES', tasks:[
    {id:'chat',title:'聊天记录',english:'CONVERSATIONS',description:'从一段对话开始。查找文字、图片和文件，重新回到那些值得留存的时刻。',route:'/chat',note:'检索 · 阅读 · 本地编辑'},
    {id:'contacts',title:'通讯录',english:'CONNECTIONS',description:'查看联系人资料，找到熟悉的名字与头像。',route:'/contacts',note:'联系人 · 显示名称 · 头像'},
    {id:'moments',title:'朋友圈',english:'MOMENTS',description:'翻阅已保存的动态、评论和影像，让记忆沿着时间展开。',route:'/sns',note:'历史动态 · 评论 · 媒体'}]},
  { id:'media', title:'影像资料', english:'COLLECTIONS', tasks:[
    {id:'gallery',title:'图片与视频',english:'MEDIA LIBRARY',description:'按联系人与时间浏览媒体，让散落的影像重新有序。',route:'/resources',note:'图片 · 视频 · 时间筛选'},
    {id:'official',title:'公众号导出',english:'PUBLICATIONS',description:'打开公众号文章导出任务，配置历史文章的保存与定时整理。',route:'/advanced?tab=official',note:'需要可用的微信登录态'},
    {id:'media-repair',title:'媒体补齐',english:'MEDIA RECOVERY',description:'打开媒体补齐任务，查找和下载本机缺失的可用媒体。',route:'/advanced?tab=media',note:'需要微信登录与有效远程资源'}]},
  { id:'insights', title:'分析报告', english:'OBSERVATIONS', tasks:[
    {id:'analytics',title:'聊天分析',english:'ACTIVITY ATLAS',description:'在消息、时间与关系之间，发现自己的交流节奏。',route:'/analytics',note:'分布 · 活跃时间 · 关系'},
    {id:'annual',title:'年度报告',english:'YEAR IN REVIEW',description:'将一整年的对话汇成一份可以慢慢翻阅的记忆报告。',route:'/annual-report',note:'按年汇总 · 趋势 · 回顾'},
    {id:'dual',title:'双人报告',english:'TWO OF US',description:'选定一个人，看看你们共同留下的聊天轨迹。',route:'/dual-report',note:'双人统计 · 时间热力图'},
    {id:'relationship',title:'情感分析',english:'CONVERSATION READING',description:'选定一段私聊，看看两个人的交流节奏和如何接话。',route:'/relationship-analysis',note:'两人观察 · 回复草稿'}]},
  { id:'organize', title:'整理归档', english:'PRESERVATION', tasks:[
    {id:'export',title:'导出中心',english:'EXPORT STUDIO',description:'选择需要保存的会话、格式与任务，整理属于自己的本地档案。',route:'/export',note:'会话 · 格式 · 导出任务'},
    {id:'edits',title:'编辑与恢复',english:'EDIT JOURNAL',description:'查看本地消息编辑记录，并在需要时恢复原消息。',route:'/advanced?tab=history',note:'本地副本 · 修改记录 · 恢复'}]},
  { id:'explore', title:'灵感探索', english:'DISCOVERIES', tasks:[
    {id:'assistant',title:'AI 助手',english:'THOUGHT PARTNER',description:'进入助手，把想法与资料连接起来。使用前请在设置中配置模型。',route:'/ai',note:'需要配置 AI 模型'},
    {id:'ai-clone',title:'AI 克隆',english:'STYLE SIMULATOR',description:'参考近期私聊里的文字表达习惯，开启模拟对话。',route:'/ai-clone',note:'文字样本 · 模拟对话'},
    {id:'inbox',title:'灵感信箱',english:'INSIGHT INBOX',description:'查看已生成的见解，让值得保留的想法有自己的位置。',route:'/insight-inbox',note:'见解 · 收藏 · 回看'},
    {id:'footprint',title:'我的足迹',english:'PERSONAL FOOTPRINT',description:'沿着聊天里的线索，回看自己的生活轨迹。',route:'/footprint',note:'需要聊天数据与专项分析'}]}
]
export const wrapArchiveIndex = (index: number, length: number): number => length > 0 && Number.isFinite(index) ? ((Math.trunc(index) % length) + length) % length : 0
export function findArchiveTask(id: unknown): { category: number; task: number } {
  for (let category=0;category<archiveCategories.length;category++) {
    const task=archiveCategories[category].tasks.findIndex(item=>item.id===id)
    if(task>=0)return{category,task}
  }
  return{category:0,task:0}
}

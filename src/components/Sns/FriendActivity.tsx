import { useEffect, useMemo, useRef, useState } from 'react'
import { Dialog } from 'radix-ui'
import {
  ArrowLeft, Check, ChevronLeft, ChevronRight, Heart, Loader2, MessageCircle, RefreshCw,
  Search, Sparkles, Star, X
} from 'lucide-react'
import { ACTIVITY_PAGE, activityKinds, validActivityUser, type ActivityItem, type ActivityKind } from '../../../shared/snsActivity'
import type { SnsPost } from '../../types/sns'
import type { ContactSnsTimelineTarget } from './contactSnsTimeline'
import { SnsPostItem } from './SnsPostItem'
import { useFriendActivity } from './useFriendActivity'
import './FriendActivity.scss'

type Person = ContactSnsTimelineTarget & {remark?:string; nickname?:string}
export type ActivityTarget = Person | 'list' | null
type Props = {
  contacts: Person[]
  loading: boolean
  pulse: number
  target: ActivityTarget
  onTarget: (next:ActivityTarget)=>void
}

const labels: Record<ActivityKind,string> = {
  all:'全部', post:'发布', like:'点过赞', comment:'评论过', liked:'收到的赞', commented:'收到的评论'
}
const timeFormat = new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false})
const dateLabel = (item:ActivityItem) => {
  const t = item.time || item.postTime
  if (!t || !Number.isFinite(new Date(t*1000).getTime())) return '时间未知'
  return (item.time ? '' : '原帖 ') + timeFormat.format(new Date(t*1000))
}
function PersonIcon({name}: {name:string}) {
  return <span className="fa-avatar" aria-hidden="true">{Array.from(name)[0] || '?'}</span>
}

function OriginalPost({item,version,onBack}: {item:ActivityItem;version:string;onBack:()=>void}) {
  const [post,setPost] = useState<SnsPost | null>()
  const [retry,setRetry] = useState(0)
  useEffect(()=>{
    let cancelled = false
    setPost(undefined)
    async function read() {
      for (let offset=0;!cancelled;offset+=100) {
        const result = await window.electronAPI.sns.getTimeline(100,offset,[item.author],'',item.postTime,item.postTime)
        if (cancelled) return
        if (!result.success || !result.timeline) break
        const found = result.timeline.find(p=>p.username===item.author && p.id===item.postId)
        if (found) { setPost(found); return }
        if (result.timeline.length<100 || (offset && result.timeline[0]?.id===firstId)) break
        if (!offset) firstId = result.timeline[0]?.id
      }
      if (!cancelled) setPost(null)
    }
    let firstId: string | undefined
    void read().catch(()=>{if (!cancelled) setPost(null)})
    return ()=>{cancelled=true}
  },[item,version,retry])
  return <div className="fa-original">
    <button type="button" className="fa-back" onClick={onBack}><ArrowLeft size={15}/>返回互动记录</button>
    {post === undefined ? <div className="fa-state" role="status">正在读取原帖…</div> :
      !post ? <div className="fa-state">未找到这条动态，可能已不在本地记录中。
        <button type="button" className="fa-action" onClick={()=>setRetry(n=>n+1)}>重新读取</button></div> :
      <article><h4>{post.nickname || post.username}</h4>
        <SnsPostItem post={post} hideAuthorMeta readOnly onPreview={(src,video,live)=>{
          if (video) void window.electronAPI.window.openVideoPlayerWindow(src)
          else void window.electronAPI.window.openImageViewerWindow(src,live || undefined)
        }}/>
      </article>}
  </div>
}

function ActivityRow({item,resolve,onOpen}: {
  item:ActivityItem;resolve:(id?:string,name?:string)=>string;onOpen:()=>void
}) {
  const author = resolve(item.author,item.authorName)
  const actor = resolve(item.actor,item.actorName)
  const isComment = item.kind==='comment' || item.kind==='commented'
  const title = {
    post:'发布了朋友圈', like:'赞了 '+author+' 的动态', comment:'评论了 '+author+' 的动态',
    liked:actor+' 赞了这条动态', commented:actor+' 评论了这条动态'
  }[item.kind]
  const Icon = item.kind==='post' ? Sparkles : isComment ? MessageCircle : Heart
  return <button type="button" className="fa-row" data-changed={item.changed || undefined} onClick={onOpen} title="查看原帖">
    <span className={'fa-glyph '+item.kind}><Icon size={15}/></span>
    <span className="fa-text">
      <span className="fa-line"><strong>{item.changed && <span className="fa-change-tag">变化</span>}{title}</strong><time>{dateLabel(item)}</time></span>
      {isComment && <span className="fa-comment">{item.replyTo && <span>回复 {item.replyTo}　</span>}{item.comment || '[非文字评论]'}</span>}
      <span className={item.kind==='post' ? 'fa-body' : 'fa-quote'}>{item.excerpt}</span>
      {item.kind==='post' && <span className="fa-stats"><Heart size={12}/>{item.likeCount} 赞<MessageCircle size={12}/>{item.commentCount} 评论</span>}
    </span>
    <ChevronRight size={15} className="fa-arrow"/>
  </button>
}

export function FriendActivity({contacts,loading,pulse,target,onTarget}:Props) {
  const opened = !!target
  const person = target && target !== 'list' ? target : null
  const selected = person?.username
  const activity = useFriendActivity(pulse,opened,selected)
  const {followed,changes,kind,keyword,offset,data,reading,error} = activity
  const [search,setSearch] = useState('')
  const [scope,setScope] = useState<'all'|'followed'|'changed'>('all')
  const [shown,setShown] = useState(60)
  const [detail,setDetail] = useState<ActivityItem>()
  const [mobileList,setMobileList] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)
  const returnTo = useRef<{top:number; index:number} | null>(null)
  const lookup = useMemo(()=>new Map<string,Person>(opened ? contacts.map(person=>[person.username,person]) : []),[opened,contacts])
  const label = (id?:string,name?:string) =>
    (id && lookup.get(id)?.displayName) || name || id || '未署名用户'
  const selectedName = label(selected,person?.displayName)
  const changedCount = activity.summary?.changedCount || 0
  const delta = activity.previous && activity.summary?.baseline
    ? activity.summary.baseline.total - activity.previous.total : 0
  const updateLabel = changedCount ? changedCount+' 条新增或变动' :
    delta<0 ? '可见记录减少 '+(-delta)+' 条' : delta>0 ? '可见记录增加 '+delta+' 条' : '可见记录有变化'
  const members = useMemo(()=>{
    if (!opened) return []
    const filter = search.toLowerCase().trim()
    const updated:Person[] = [], watching:Person[] = [], others:Person[] = []
    function add(p:Person) {
      const id=p.username
      if (id===activity.self || !validActivityUser(id)) return
      if (filter && ![p.displayName,p.remark,p.nickname,id].some(v=>v?.toLowerCase().includes(filter))) return
      if (changes.has(id)) updated.push(p)
      else if (followed.has(id)) watching.push(p)
      else others.push(p)
    }
    if (scope==='all') {
      for (const p of lookup.values()) add(p)
      if (person && !lookup.has(person.username) && !followed.has(person.username)) add(person)
    }
    for (const id of scope==='changed' ? changes : followed) {
      if (scope==='all' && lookup.has(id)) continue
      add(lookup.get(id) || (person?.username===id ? person : {username:id,displayName:id}))
    }
    return updated.concat(watching,others)
  },[opened,lookup,person,activity.self,search,followed,changes,scope])
  const nextUpdate = useMemo(()=>{
    if (!selected || !changes.size) return
    const updated = members.filter(p=>changes.has(p.username))
    const index = updated.findIndex(p=>p.username===selected)
    const next = updated[index+1] || updated[0]
    return next?.username === selected ? undefined : next
  },[changes,members,selected])
  const toggleTarget = (next:ActivityTarget) => {
    returnTo.current = null
    setDetail(undefined)
    setMobileList(false)
    activity.reset()
    if (!next || next==='list') {setSearch('');setShown(60);setScope('all')}
    onTarget(next)
  }
  useEffect(()=>{
    if (detail || !returnTo.current || !listRef.current) return
    const {top,index}=returnTo.current
    returnTo.current=null
    listRef.current.scrollTop=top
    listRef.current.querySelectorAll<HTMLButtonElement>('.fa-row')[index]?.focus({preventScroll:true})
  },[detail])
  const showList = mobileList || !selected
  const followedHere = !!selected && followed.has(selected)
  const total = data?.counts[kind] || 0
  useEffect(()=>{if (listRef.current) listRef.current.scrollTop=0},[selected,kind,keyword,offset,activity.changesOnly,activity.days])
  return <Dialog.Root open={opened} onOpenChange={value=>toggleTarget(value?'list':null)}>
    <Dialog.Trigger className="fa-entry" type="button" title="查看朋友发布的动态、点赞与评论">
      <Star size={14} fill={followed.size?'currentColor':'none'}/>特别关注
      {changes.size>0 && <span aria-label={changes.size+' 位朋友有更新'}>{changes.size}</span>}
    </Dialog.Trigger>
    <Dialog.Portal>
      <Dialog.Overlay className="fa-overlay">
        <Dialog.Content className="fa-dialog" data-list={showList}
          onOpenAutoFocus={e=>{
            e.preventDefault()
            const root=e.target as HTMLElement
            root.querySelector<HTMLElement>(selected?'.fa-follow':'.fa-find input')?.focus()
          }}
          onEscapeKeyDown={e=>{
            if (e.isComposing) e.preventDefault()
            else if (detail) {e.preventDefault();setDetail(undefined)}
          }}>
          <header className="fa-head">
            <Dialog.Title asChild><h2><Star size={18}/>特别关注</h2></Dialog.Title>
            <div className="fa-tools">
              {activity.checked && <span>{activity.checked.toLocaleTimeString('zh-CN',{hour12:false})} 已检查</span>}
              <button type="button" disabled={reading} title="刷新本地记录" aria-label="刷新本地记录" onClick={activity.refresh}>
                <RefreshCw size={16} className={reading?'fa-spin':''}/>
              </button>
              <Dialog.Close type="button" aria-label="关闭特别关注"><X size={18}/></Dialog.Close>
            </div>
          </header>
          <div className="fa-columns">
            <aside className="fa-side">
              <label className="fa-find"><Search size={15}/>
                <input type="search" aria-label="搜索朋友" placeholder="搜索朋友或微信号" value={search} maxLength={128}
                  onChange={e=>{setSearch(e.target.value);setShown(60)}}/>
              </label>
              <div className="fa-scopes" role="group" aria-label="筛选朋友">
                {(['all','followed','changed'] as const).map(option=><button key={option} type="button"
                  data-scope={option} aria-pressed={option===scope}
                  onClick={()=>{setScope(option);setShown(60)}}>
                  {option==='all'?'全部':option==='followed'?'已关注':'有更新'}
                  {option!=='all' && <span>{option==='followed'?followed.size:changes.size}</span>}
                </button>)}
              </div>
              <div className="fa-people" key={scope+search}>
                {members.slice(0,shown).map(p=>
                  <button type="button" className="fa-person" key={p.username} data-active={selected===p.username}
                    title={p.displayName+' · '+p.username} onClick={()=>toggleTarget(p)}>
                    <PersonIcon name={p.displayName}/>
                    <span><b>{p.displayName}</b><small>{p.username}</small></span>
                    {changes.has(p.username)?<i aria-label="有更新"/>:followed.has(p.username)&&<Star aria-label="已关注" size={13} fill="currentColor"/>}
                  </button>)}
                {members.length>shown && <button className="fa-action" type="button" onClick={()=>setShown(n=>n+60)}>显示更多朋友</button>}
                {!members.length && <div className="fa-state">{loading?'正在读取联系人…':search?'没有匹配的朋友':scope==='changed'?'暂时没有更新':scope==='followed'?'还没有关注朋友':'暂无可选的朋友'}</div>}
              </div>
            </aside>
            <section className="fa-panel">
              {person && <div className="fa-person-head">
                <button className="fa-mobile" aria-label="返回朋友列表" type="button" onClick={()=>{setDetail(undefined);setMobileList(true)}}><ArrowLeft size={17}/></button>
                <PersonIcon name={selectedName}/>
                <div><h3>{selectedName}</h3><small>{person.username}</small></div>
                {nextUpdate && !detail && <button type="button" className="fa-next" aria-label="下一位有更新的朋友"
                  title={'查看 '+nextUpdate.displayName+' 的更新，保留当前未读标记'}
                  onClick={()=>toggleTarget(nextUpdate)}>下一位<ChevronRight size={14}/></button>}
                {activity.self !== selected && <button type="button" className="fa-follow" aria-pressed={followedHere} disabled={!activity.ready || (!followedHere && (!data?.baseline || reading))}
                  title={followedHere?'取消特别关注':'加入特别关注'} onClick={activity.toggle}>
                  <Star size={14} fill={followedHere?'currentColor':'none'}/>{followedHere?'已关注':'关注'}
                </button>}
              </div>}
              {error ? <div className="fa-state" role="alert">{error}<button type="button" className="fa-action" onClick={activity.refresh}>重试</button></div> :
                !person ? <div className="fa-state fa-intro">
                  <div><Star size={26}/></div>
                  <h3>想看看谁的近况？</h3>
                  {changes.size ? <>
                    <p>{changes.size} 位朋友的记录有变化</p>
                    <button className="fa-action" type="button" onClick={()=>{
                      const id = changes.values().next().value
                      if (id) toggleTarget(lookup.get(id) || {username:id,displayName:id})
                    }}>查看更新<ChevronRight size={14}/></button>
                  </> : <p>选择一位朋友，查看动态和互动。<br/>关注后，记录有变化时会在这里标记。</p>}
                </div> : detail ? <OriginalPost item={detail} version={String(pulse)+'-'+activity.checked?.getTime()} onBack={()=>setDetail(undefined)}/> :
                <>
                  {selected && changes.has(selected) && <div className="fa-update">
                    <strong role="status">{updateLabel}</strong>
                    {(changedCount>0 || activity.changesOnly) && <button className="fa-changes" type="button"
                      aria-pressed={activity.changesOnly} onClick={activity.toggleChanges}>
                      {activity.changesOnly?'显示全部':'只看变化'}
                    </button>}
                    <button type="button" className="fa-read" disabled={!data || reading}
                      onClick={activity.acknowledge} title="将这位朋友目前的所有变化标为已读">
                      <Check size={14}/>{activity.days || kind!=='all' || keyword ? '全部标为已读' : '标为已读'}
                    </button>
                  </div>}
                  <div className="fa-kinds" aria-label="互动类型">
                    {activityKinds.map(k=><button type="button" key={k} data-kind={k} aria-pressed={kind===k}
                      onClick={()=>activity.setKind(k)}>{labels[k]}<span>{data?.counts[k] ?? '·'}</span></button>)}
                  </div>
                  <div className="fa-filter">
                    <label className="fa-find"><Search size={14}/><input type="search" maxLength={128}
                      value={keyword} onChange={e=>activity.setKeyword(e.target.value)}
                      aria-label="搜索互动内容" placeholder="搜索原帖或评论"/></label>
                    <div className="fa-period" role="group" aria-label="按时间筛选" title="按本地日期筛选，缺少互动时间时使用原帖时间">
                      {([0,7,30] as const).map(n=><button key={n} type="button" data-days={n}
                        aria-pressed={activity.days===n} onClick={()=>activity.setDays(n)}>
                        {n?'近'+n+'天':'不限'}
                      </button>)}
                    </div>
                  </div>
                  <div ref={listRef} className="fa-stream" aria-busy={reading}>
                    {!data ? <div className="fa-state" role="status"><Loader2 className="fa-spin" size={19}/>正在整理本地记录…</div> :
                      !total ? <div className="fa-state">
                        {keyword ? '没有符合搜索条件的互动' : activity.days ? '所选时间内没有这类记录' : '本地暂未找到这类记录'}
                        {!keyword && (kind==='like' || kind==='comment') && data.unidentified>0 &&
                          <small>本地有 {data.unidentified} 条互动缺少账号标识，无法确认是谁发出的。</small>}
                        {(keyword || kind!=='all' || activity.days>0) && <button type="button" className="fa-action" onClick={activity.reset}>查看全部</button>}
                      </div> :
                      data.items.map((item,index)=><ActivityRow key={item.postId+':'+index} item={item} resolve={label} onOpen={()=>{
                        returnTo.current = {top:listRef.current?.scrollTop || 0,index}
                        setDetail(item)
                      }}/>)}
                  </div>
                  {(total>ACTIVITY_PAGE || offset>0) && <div className="fa-pages">
                    <button type="button" className="fa-action" aria-label="上一页" disabled={reading || !offset} onClick={()=>activity.setOffset(offset-ACTIVITY_PAGE)}><ChevronLeft size={15}/></button>
                    <span>{offset/ACTIVITY_PAGE+1} / {Math.ceil(total/ACTIVITY_PAGE)||'…'}</span>
                    <button type="button" className="fa-action" aria-label="下一页" disabled={reading || offset+ACTIVITY_PAGE>=total} onClick={()=>activity.setOffset(offset+ACTIVITY_PAGE)}><ChevronRight size={15}/></button>
                  </div>}
                </>}
            </section>
          </div>
          <Dialog.Description className="fa-foot">
            {activity.writeError && <strong role="alert">{activity.writeError} </strong>}
            仅显示本机已同步、当前账号可见的记录。缺少互动时间时显示原帖时间。
            {selected && changes.has(selected) && (activity.previous ?
              activity.previous.cutoff>=0 ? ' 较早的记录仅提示整体变化。' : ' 变化按上次已读时的记录比较。'
              : ' 升级前的记录仅提示整体变化。')}
            {!!data?.skipped && ' 有 '+data.skipped+' 条动态无法解析。'}
          </Dialog.Description>
        </Dialog.Content>
      </Dialog.Overlay>
    </Dialog.Portal>
  </Dialog.Root>
}

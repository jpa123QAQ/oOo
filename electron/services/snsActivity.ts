import { createHash } from 'node:crypto'
import {
  ACTIVITY_PAGE, COMPARE_LIMIT, type ActivityBaseline, validateActivityQuery, validActivityUser,
  type ActivityItem, type ActivityKind, type FriendActivityQuery, type FriendActivityResult
} from '../../shared/snsActivity'
import { parseReactionXml, snsSeconds, type SnsReaction } from './snapshotSns'

type Post = {
  id: string; username: string; nickname: string; createTime: number; contentDesc: string
  type?: number; linkTitle?: string; media?: unknown[]
}
type RecordEntry = { post: Post; reactions: SnsReaction[] }

function excerptOf(post: Post) {
  return (post.contentDesc || post.linkTitle || (post.type === 15 ? '[视频]' :
    post.media?.length ? '[图片]' : '[朋友圈动态]')).trim().slice(0, 320)
}

type EventRef = {
  entry: RecordEntry
  kind: ActivityItem['kind']
  actor?: SnsReaction
  likes: number
  token?: string
}
type Bucket = {
  events: EventRef[]
  stamp?: string
  baseline?: ActivityBaseline
}

const eventTime = (e: EventRef) => e.actor ? e.actor.time : e.entry.post.createTime
const sortTime = (e: EventRef) => eventTime(e) || e.entry.post.createTime

// Preserve RC.45 stamps (including database order) so upgrades do not mark every friend changed.
function signature(event: EventRef) {
  const {entry:{post},kind,actor:r} = event
  return JSON.stringify([JSON.stringify([post.username,post.id]), kind, eventTime(event),
    r?.username || r?.nickname, r?.id, r?.refCommentId, r ? r.content : post.contentDesc])
}
function stampFor(bucket: Bucket) {
  if (!bucket.stamp) {
    const digest = createHash('sha256')
    for (const e of bucket.events) digest.update(signature(e))
    bucket.stamp = digest.digest('hex').slice(0,32)
  }
  return bucket.stamp
}

function tokenFor(e: EventRef) {
  return e.token ??= createHash('sha256').update(signature(e)).digest('hex').slice(0,16)
}

function baselineFor(bucket: Bucket) {
  if (!bucket.baseline) {
    const stamp = stampFor(bucket)
    const rows = bucket.events
    rows.sort((a,b) => sortTime(b)-sortTime(a) || b.entry.post.createTime-a.entry.post.createTime)
    bucket.baseline = {
      stamp, total:rows.length, cutoff:rows.length > COMPARE_LIMIT ? sortTime(rows[COMPARE_LIMIT]) : -1,
      tokens:rows.slice(0,COMPARE_LIMIT).map(tokenFor)
    }
  }
  return bucket.baseline
}

function toItem(e: EventRef, changed:boolean):ActivityItem {
  const {entry:{post,reactions},actor:r,kind,likes}=e
  return {
    kind, changed, postId:post.id, author:post.username, authorName:post.nickname.slice(0,160),
    postTime:post.createTime, excerpt:excerptOf(post), time:eventTime(e),
    actor:r?.username, actorName:r?.nickname.slice(0,160),
    replyTo:r?.refNickname.slice(0,160), comment:r?.content.slice(0,480),
    likeCount:likes, commentCount:reactions.length-likes
  }
}

// Scoped to a single immutable database revision. Hold references to existing records,
// only sorting a person's events on first view and materializing one page of excerpts.
export function createActivityIndex(records: Iterable<RecordEntry>, skipped = 0) {
  const users = new Map<string,Bucket>()
  const empty: Bucket = {events:[]}
  const seen = new Set<string>()
  let unidentified = 0
  function add(user:string,event:EventRef) {
    let bucket = users.get(user)
    if (!bucket) { bucket={events:[]}; users.set(user,bucket) }
    bucket.events.push(event)
  }
  for (const entry of records) {
    const {post,reactions} = entry
    if (!post.id || !post.username) continue
    const identity = JSON.stringify([post.username,post.id])
    if (seen.has(identity)) continue
    seen.add(identity)
    let likes = 0
    for (const r of reactions) {
      if (r.kind === 'like') likes++
      if (!r.username) unidentified++
    }
    add(post.username,{entry,kind:'post',likes})
    for (const actor of reactions) {
      if (actor.username) add(actor.username,{entry,kind:actor.kind,actor,likes})
      if (actor.username !== post.username)
        add(post.username,{entry,kind:actor.kind==='like'?'liked':'commented',actor,likes})
    }
  }

  return (query:FriendActivityQuery):FriendActivityResult => {
    validateActivityQuery(query)
    const {selected,kind='all',offset=0,baseline:previous} = query
    const keyword = query.keyword?.trim().toLowerCase()
    const stamps = [...new Set(query.watched)].map(username=>({username,stamp:stampFor(users.get(username) || empty)}))
    const counts:Record<ActivityKind,number> = {all:0,post:0,like:0,comment:0,liked:0,commented:0}
    const items:ActivityItem[] = []
    const bucket = selected ? users.get(selected) || empty : undefined
    const baseline = bucket ? baselineFor(bucket) : undefined
    // Match duplicates by multiplicity. A removed like never makes another older one look new.
    const known = new Map<string,number>()
    const compare = previous && previous.stamp !== baseline?.stamp ? previous : undefined
    if (compare) for (const token of compare.tokens) known.set(token,(known.get(token) || 0)+1)
    let changedCount = 0
    for (const event of bucket?.events || []) {
      const {entry:{post},kind:action,actor:r} = event
      let changed = false
      if (compare && sortTime(event) > compare.cutoff) {
        const token = tokenFor(event)
        const left = known.get(token) || 0
        if (left) known.set(token,left-1)
        else { changed=true; changedCount++ }
      }
      // The unread summary describes the entire friend. Filters are view-only
      // and must never clear changes outside the displayed date range.
      if (query.since && sortTime(event) < query.since) {
        if (!compare || sortTime(event) <= compare.cutoff) break
        continue
      }
      if (query.changesOnly && !changed) continue
      if (keyword && ![post.contentDesc,post.nickname,post.linkTitle,r?.content,r?.nickname,r?.refNickname]
        .some(value=>value?.toLowerCase().includes(keyword))) continue
      counts.all++
      counts[action]++
      if ((kind==='all' || action===kind) && counts[kind]>offset && items.length<ACTIVITY_PAGE)
        items.push(toItem(event,changed))
    }
    return {success:true,stamps,counts,items,skipped,unidentified,changedCount,baseline}
  }
}

export function collectActivity(records:Iterable<RecordEntry>,query:FriendActivityQuery,skipped=0):FriendActivityResult {
  validateActivityQuery(query)
  return createActivityIndex(records,skipped)(query)
}


// Optional external providers can supply either raw XML or structured actors.
type NativePage = {success:boolean; timeline?:any[]; error?:string}
export async function readNativeActivity(
  query: FriendActivityQuery, read: (limit:number,offset:number) => Promise<NativePage>
): Promise<FriendActivityResult> {
  validateActivityQuery(query)
  const records: RecordEntry[] = []
  const seen = new Set<string>()
  const str = (value:unknown) => typeof value === 'string' ? value.trim() : ''
  let offset = 0
  for (;;) {
    const result = await read(250,offset)
    if (!result.success || !result.timeline) return {success:false,error:'朋友圈读取失败，请刷新重试。'}
    const page = result.timeline
    const before = records.length
    for (const raw of page) {
      const id = String(raw.id || raw.tid || '')
      const username = str(raw.username)
      const key = JSON.stringify([username,id])
      if (!id || !username || seen.has(key)) continue
      seen.add(key)
      const post: Post = {id,username,nickname:str(raw.nickname),createTime:snsSeconds(raw.createTime),
        contentDesc:str(raw.contentDesc),linkTitle:str(raw.linkTitle),type:raw.type,media:raw.media?.length ? [1] : []}
      const reactions = parseReactionXml(str(raw.rawXml))
      for (const kind of ['like','comment'] as const) {
        if (reactions.some(r => r.kind === kind)) continue
        const actors = kind === 'comment' ? raw.comments : raw.likeUsers?.length ? raw.likeUsers : raw.likes
        if (!Array.isArray(actors)) continue
        for (const actor of actors) {
          if (!actor) continue
          const actorId = str(actor.username || actor.userName)
          reactions.push({
            kind, username:validActivityUser(actorId) ? actorId : '',
            nickname:str(actor.nickname || actor.nickName || actor) || actorId,
            time:snsSeconds(actor.createTime), id:String(actor.id || ''), content:str(actor.content),
            refCommentId:String(actor.refCommentId || ''), refNickname:str(actor.refNickname)
          })
        }
      }
      records.push({post,reactions})
    }
    if (page.length < 250) break
    if (records.length === before) return {success:false,error:'朋友圈分页未推进，请刷新重试。'}
    offset += page.length
  }
  return collectActivity(records,query)
}

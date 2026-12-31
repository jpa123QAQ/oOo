import { useEffect, useMemo, useRef, useState } from 'react'
import { getDbPath, getMyAccountId, getMyAccountIdCleaned } from '../../services/config'
import {
  MAX_FOLLOWS, validActivityUser, validBaseline, ACTIVITY_PAGE, type ActivityBaseline,
  activitySince, type ActivityDays, type FriendActivityResult, type ActivityKind
} from '../../../shared/snsActivity'

type Snapshot = Extract<FriendActivityResult, { success:true }>
type Bookmark = {username:string; stamp:string; baseline?:ActivityBaseline}
type Preferences = {key:string; self:string; list:Bookmark[]}

// Each local account and archive has an independent watchlist. Neither the directory
// name nor any post, comment, avatar or XML payload belongs in this preference.
async function loadPreferences(): Promise<Preferences> {
  const [account, db, self] = await Promise.all([getMyAccountId(),getDbPath(),getMyAccountIdCleaned()])
  if (!account?.trim() || !db?.trim()) throw Error()
  const input = JSON.stringify([account.trim(),db.trim().replace(/\\/g,'/').toLowerCase()])
  const bytes = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(input))
  const key = 'sns_friends_v1.' + Array.from(new Uint8Array(bytes), x=>x.toString(16).padStart(2,'0')).join('')
  const raw = localStorage.getItem(key)
  const stored: unknown = raw ? JSON.parse(raw) : []
  if (!Array.isArray(stored)) throw Error()
  const entries = new Map<string,Bookmark>()
  for (const item of stored.slice(0,MAX_FOLLOWS)) {
    if (validActivityUser(item?.username) && typeof item.stamp === 'string' && /^([a-f0-9]{32})?$/.test(item.stamp)) {
      const baseline = validBaseline(item.baseline) && item.baseline.stamp===item.stamp ? item.baseline : undefined
      entries.set(item.username,{username:item.username,stamp:item.stamp,baseline})
    }
  }
  return {key,self:self || account,list:[...entries.values()]}
}

export function useFriendActivity(pulse: number, open: boolean, selected?: string) {
  const [preferences,setPreferences] = useState<Preferences>()
  const [scopeError,setScopeError] = useState(false)
  const [writeError,setWriteError] = useState('')
  const [readError,setReadError] = useState(false)
  const [reading,setReading] = useState(false)
  const [refreshKey,setRefreshKey] = useState(0)
  const [kind,setKind] = useState<ActivityKind>('all')
  const [keyword,setKeyword] = useState('')
  const [days,setDays] = useState<ActivityDays>(0)
  const appliedKeyword = useRef('')
  const since = activitySince(days)
  const [changesOnly,setChangesOnly] = useState(false)
  const [offset,setOffset] = useState(0)
  const [result,setResult] = useState<{key:string; data: Snapshot}>()
  const [stamps,setStamps] = useState(new Map<string,string>())
  const [checked,setChecked] = useState<Date>()
  const list = preferences?.list
  const previous = list?.find(b=>b.username===selected)?.baseline
  const watchedKey = JSON.stringify(list?.map(f=>f.username) ?? [])
  const query = useMemo(() => ({
    selected:open ? selected : undefined,
    watched:JSON.parse(watchedKey) as string[],
    kind,keyword:keyword.trim(),offset,changesOnly,baseline:previous,since
  }), [open,selected,watchedKey,kind,keyword,offset,changesOnly,previous,since])
  const viewKey = JSON.stringify([query.selected,query.kind,query.keyword,query.offset,query.changesOnly,query.baseline?.stamp,query.since])
  const ready = !!preferences
  const refresh = () => setRefreshKey(n=>n+1)
  const reset = () => { setDays(0); setChangesOnly(false); setKind('all'); setOffset(0); setKeyword(''); setWriteError('') }

  useEffect(()=>{
    if (ready) return
    let cancelled = false
    setScopeError(false)
    loadPreferences().then(value=>{ if (!cancelled) setPreferences(value) })
      .catch(()=>{ if (!cancelled) setScopeError(true) })
    return ()=>{cancelled=true}
  },[ready,refreshKey])

  useEffect(()=>{
    let cancelled = false
    setReadError(false)
    if (!ready || (!query.selected && !query.watched.length)) {
      setResult(undefined)
      setReading(false)
      setStamps(new Map())
      return
    }
    setReading(true)
    const read = async () => {
      try {
        appliedKeyword.current = query.keyword
        const next = await window.electronAPI.sns.getFriendActivity(query)
        if (cancelled) return
        if (!next.success) throw Error()
        setChecked(new Date())
        setStamps(prev=>prev.size === next.stamps.length &&
          next.stamps.every(item=>prev.get(item.username)===item.stamp)
          ? prev : new Map(next.stamps.map(item=>[item.username,item.stamp])))
        if (query.changesOnly && !next.changedCount) {
          setChangesOnly(false)
          setOffset(0)
          return
        }
        if (query.offset && next.counts[query.kind] <= query.offset) {
          setOffset(Math.max(0,Math.floor((next.counts[query.kind]-1)/ACTIVITY_PAGE)*ACTIVITY_PAGE))
          return
        }
        setResult(query.selected ? {key:viewKey,data:next} : undefined)
      } catch {
        if (!cancelled) { setReadError(true); setResult(undefined) }
      } finally {
        if (!cancelled) setReading(false)
      }
    }
    // Debounce text edits only. Paging and category changes should start immediately.
    const delay = query.keyword && query.keyword !== appliedKeyword.current ? 180 : 0
    const id = window.setTimeout(()=>void read(),delay)
    return ()=>{cancelled=true; window.clearTimeout(id)}
  },[query,viewKey,ready,pulse,refreshKey])

  const data = result?.key === viewKey ? result.data : undefined
  const followed = useMemo(()=>new Set(list?.map(item=>item.username)),[list])
  const changes = useMemo(()=>new Set(list?.filter(b=>b.stamp && stamps.has(b.username) && b.stamp !== stamps.get(b.username)).map(b=>b.username)),[list,stamps])
  const selectedUpdate = selected && changes.has(selected)
  const summary = result?.data.baseline?.stamp===stamps.get(selected || '') ? result?.data : undefined

  function save(next:Preferences) {
    try {
      if (next.list.length) localStorage.setItem(next.key,JSON.stringify(next.list))
      else localStorage.removeItem(next.key)
      setWriteError('')
      setPreferences(next)
    } catch { setWriteError('本地保存失败，请检查存储空间。') }
  }

  // RC.45 stored only a single digest. Acquire a comparison window on first
  // unchanged view, but never silently acknowledge changes on an existing bookmark.
  useEffect(()=>{
    if (!preferences || reading || readError || !data?.baseline || !selected || previous) return
    const baseline = data.baseline
    const item = preferences.list.find(b=>b.username===selected)
    if (!item || (item.stamp && item.stamp!==baseline.stamp)) return
    save({...preferences,list:preferences.list.map(b=>b===item?{username:selected,stamp:baseline.stamp,baseline}:b)})
  },[preferences,reading,readError,data,selected,previous])

  const acknowledge = () => {
    const baseline = data?.baseline
    if (!preferences || !selected || !selectedUpdate || !baseline || reading || readError) return
    if (baseline.stamp !== stamps.get(selected)) return
    save({...preferences,list:preferences.list.map(b=>b.username===selected?{username:selected,stamp:baseline.stamp,baseline}:b)})
    setChangesOnly(false)
    setOffset(0)
  }

  const toggle = () => {
    if (!selected || !preferences || !validActivityUser(selected)) return
    const current = preferences.list
    if (followed.has(selected)) {
      save({...preferences,list:current.filter(item=>item.username!==selected)})
      setChangesOnly(false)
      setOffset(0)
    }
    else if (current.length >= MAX_FOLLOWS) setWriteError('最多关注 '+MAX_FOLLOWS+' 人，请先取消部分关注。')
    else if (data?.baseline && !reading) {
      save({...preferences,list:[...current,{username:selected,stamp:data.baseline.stamp,baseline:data.baseline}]})
    }
  }
  return {
    ready,self:preferences?.self,followed,changes,checked,refresh,reset,toggle,reading,data,
    error:scopeError ? '无法读取本地关注列表，请检查账号连接和本地存储。' :
      readError ? '暂时无法读取朋友圈，请检查连接后重试。' : '',
    writeError,kind,keyword,offset,setOffset,changesOnly,acknowledge,previous,summary,
    days,setDays:(next:ActivityDays)=>{setDays(next);setOffset(0)},
    toggleChanges:()=>{setDays(0);setKind('all');setKeyword('');setOffset(0);setChangesOnly(v=>!v)},
    setKind:(next:ActivityKind)=>{setKind(next);setOffset(0)},
    setKeyword:(value:string)=>{setKeyword(value);setOffset(0)}
  }
}

export function revokeNotice(content: string): { text:string; serverId?:string; localId?:string } | null {
  if(!content || content.length>16*1024*1024 || /<!DOCTYPE|<!ENTITY/i.test(content))return null
  const decode=(value:string)=>value.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g,'$1').replace(/<[^>]*>/g,'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&amp;/g,'&').trim()
  const tag=(name:string)=>new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`,'i').exec(content)?.[1]
  if(!/revokemsg|replacemsg|撤回.{0,12}消息/i.test(content))return null
  const text=decode(tag('replacemsg')||tag('revokemsg')||content).replace(/\s+/g,' ')
  const serverId=decode(tag('newmsgid')||''),localId=decode(tag('msgid')||'')
  return {text: text && !/^\d+$/.test(text) ? text : '一条消息已撤回',serverId:/^\d{1,20}$/.test(serverId)?serverId:undefined,localId:/^\d{1,20}$/.test(localId)?localId:undefined}
}

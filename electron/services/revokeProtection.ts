import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import type { ProtectionDatabase } from './protectionDatabase'
import { revokeNotice } from '../../shared/revokeNotice'
export { revokeNotice } from '../../shared/revokeNotice'
import { snapshotMessageText } from './snapshotMessageContent'
const q=(name:string)=>'"'+name.replace(/"/g,'""')+'"'
export function revokeRuleNames(table:string){const hash=createHash('md5').update(table).digest('hex');return {archive:'alpha_rebuild_recall_data_'+hash,legacy:'alpha_rebuild_revoke_v1_'+hash,names:['update','replace','delete','insert','event'].map(event=>'alpha_rebuild_revoke_v2_'+hash+'_'+event)}}
export function installRevokeRules(db:ProtectionDatabase,table:string){
 const {archive,legacy,names}=revokeRuleNames(table),columns=db.rows(`PRAGMA table_info(${q(table)})`).map(row=>String(row.name))
 if(!['local_id','local_type','message_content'].every(name=>columns.includes(name)))throw Error('此消息表缺少防撤回所需字段')
 const cols=columns.map(q).join(','),old=columns.map(name=>'OLD.'+q(name)).join(','),existing=columns.map(name=>q(table)+'.'+q(name)).join(',')
 const content="coalesce(CAST(NEW.message_content AS TEXT),'')",kind='(NEW.local_type & 4294967295)',isRevoke=`(${kind}=10002 OR (${kind}=10000 AND (${content} LIKE '%revokemsg%' OR ${content} LIKE '%replacemsg%' OR ${content} LIKE '%撤回%消息%')))`
 const rawNote=columns.includes('compress_content')?"coalesce(NULLIF(NEW.message_content,''),NEW.compress_content,'')":"coalesce(NEW.message_content,'')"
 const newId=`replace(replace(CASE WHEN instr(${content},'<newmsgid>')>0 THEN substr(${content},instr(${content},'<newmsgid>')+10,instr(${content},'</newmsgid>')-instr(${content},'<newmsgid>')-10) ELSE '' END,'<![CDATA[',''),']]>','')`
 const serverMatch=columns.includes('server_id')?`OR (length(${newId})>0 AND (CAST(server_id AS TEXT)=${newId} OR printf('%llu',server_id)=${newId}))`:''
 const mark=`UPDATE ${q(archive)} SET __alpha_recall_note=${rawNote} WHERE local_id=NEW.local_id ${serverMatch};`
 db.transaction(()=>{
  db.exec(`CREATE TABLE IF NOT EXISTS ${q(archive)} AS SELECT *, CAST('' AS TEXT) AS __alpha_recall_note, CAST(0 AS INTEGER) AS __alpha_saved_at FROM ${q(table)} WHERE 0; CREATE UNIQUE INDEX IF NOT EXISTS ${q(archive+'_id')} ON ${q(archive)}(local_id);`)
  for(const name of [legacy,...names])db.exec(`DROP TRIGGER IF EXISTS ${q(name)}`)
  db.exec(`CREATE TRIGGER ${q(names[0])} BEFORE UPDATE ON ${q(table)} WHEN ${kind} IN (10000,10002) AND (OLD.local_type & 4294967295) NOT IN (10000,10002) BEGIN INSERT OR REPLACE INTO ${q(archive)}(${cols},__alpha_recall_note,__alpha_saved_at) VALUES(${old},CASE WHEN ${isRevoke} THEN ${rawNote} ELSE '' END,strftime('%s','now')); SELECT CASE WHEN ${isRevoke} THEN RAISE(IGNORE) END; END;`)
  db.exec(`CREATE TRIGGER ${q(names[1])} BEFORE INSERT ON ${q(table)} WHEN ${kind} IN (10000,10002) BEGIN INSERT OR REPLACE INTO ${q(archive)}(${cols},__alpha_recall_note,__alpha_saved_at) SELECT ${existing},CASE WHEN ${isRevoke} THEN ${rawNote} ELSE '' END,strftime('%s','now') FROM ${q(table)} WHERE local_id=NEW.local_id AND (local_type & 4294967295) NOT IN (10000,10002); END;`)
  db.exec(`CREATE TRIGGER ${q(names[2])} BEFORE DELETE ON ${q(table)} WHEN (OLD.local_type & 4294967295) NOT IN (10000,10002) BEGIN INSERT OR REPLACE INTO ${q(archive)}(${cols},__alpha_recall_note,__alpha_saved_at) SELECT ${old},'',strftime('%s','now') WHERE NOT EXISTS(SELECT 1 FROM ${q(archive)} WHERE local_id=OLD.local_id AND __alpha_recall_note<>''); DELETE FROM ${q(archive)} WHERE __alpha_recall_note='' AND local_id IN (SELECT local_id FROM ${q(archive)} WHERE __alpha_recall_note='' ORDER BY __alpha_saved_at DESC,local_id DESC LIMIT -1 OFFSET 256); END;`)
  db.exec(`CREATE TRIGGER ${q(names[3])} AFTER INSERT ON ${q(table)} WHEN ${isRevoke} BEGIN ${mark} END; CREATE TRIGGER ${q(names[4])} AFTER UPDATE ON ${q(table)} WHEN ${isRevoke} BEGIN ${mark} END;`)
 })
 return names
}
const unsigned=(value:unknown)=>{try{return BigInt.asUintN(64,BigInt(String(value))).toString()}catch{return ''}}
/** Only the authenticated private reading copy is modified. Source retention is opt-in. */
export function materializeRecalledMessages(db:DatabaseSync){
 const archives=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'alpha_rebuild_recall_data_*'").all()
 for(const item of archives){
  const archive=String(item.name),hash=archive.slice('alpha_rebuild_recall_data_'.length)
  if(!/^[a-f0-9]{32}$/.test(hash))continue
  const tableRow=db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name GLOB 'Msg_*'").all().find(row=>createHash('md5').update(String(row.name)).digest('hex')===hash)
  if(!tableRow)continue
  const table=String(tableRow.name),recordsStmt=db.prepare(`SELECT * FROM ${q(archive)}`);recordsStmt.setReadBigInts(true);const records=recordsStmt.all()
  if(!records.length)continue
  const eventsStmt=db.prepare(`SELECT * FROM ${q(table)} WHERE (local_type & 4294967295) IN (10000,10002)`);eventsStmt.setReadBigInts(true)
  const events=eventsStmt.all().map(row=>({row,notice:revokeNotice(snapshotMessageText(row.message_content)||snapshotMessageText(row.compress_content))}))
  const confirmed=records.map(row=>{const event=events.find(event=>event.notice && (event.notice.serverId?unsigned(row.server_id)===unsigned(event.notice.serverId):String(row.local_id)===String(event.row.local_id)||!!event.notice.localId&&String(row.local_id)===event.notice.localId));return{row,note:snapshotMessageText(row.__alpha_recall_note)||event?.notice?.text||''}}).filter(record=>record.note)
  if(!confirmed.length)continue
  db.exec('BEGIN IMMEDIATE')
  try{
   for(const name of revokeRuleNames(table).names)db.exec(`DROP TRIGGER IF EXISTS ${q(name)}`)
   db.exec(`DROP TRIGGER IF EXISTS ${q(revokeRuleNames(table).legacy)}`)
   const columns=db.prepare(`PRAGMA table_info(${q(table)})`).all().map(row=>String(row.name))
   if(!columns.includes('alpha_recall_note'))db.exec(`ALTER TABLE ${q(table)} ADD COLUMN alpha_recall_note TEXT`)
   for(const {row,note} of confirmed){const values=columns.filter(name=>name!=='alpha_recall_note');db.prepare(`INSERT OR REPLACE INTO ${q(table)}(${values.map(q).join(',')},alpha_recall_note) VALUES(${values.map(()=>'?').join(',')},?)`).run(...values.map(name=>row[name]),revokeNotice(note)?.text||note)}
   db.exec('COMMIT')
  }catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error}
 }
}

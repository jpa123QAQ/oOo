const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const {EventEmitter}=require('node:events');
const {stripTypeScriptTypes}=require('node:module');
const {test}=require('node:test');
const source=fs.readFileSync(path.join(__dirname,'../electron/services/keyProviderService.ts'),'utf8');
const compiled=stripTypeScriptTypes(source).replace(/^import \{([^}]+)\} from '([^']+)'/gm,(_m,items,name)=>`const {${items.replace(/\bas\b/g,':')}} = require('${name}');`).replace('export class KeyProviderService','class KeyProviderService')+'\nmodule.exports={KeyProviderService};';
function make(options={}){
 const state={created:0,calls:[],spawned:0,stdin:null,env:{}};
 class ConfigService{get(){return options.external||'';}}
 class KeyService{
  constructor(){state.created++;}
  async autoGetDbKey(timeout,progress){state.calls.push(['db',timeout]);progress?.('key '+('a'.repeat(64)),0);return {success:true,key:'b'.repeat(64)};}
  async autoGetImageKey(folder,progress,account){state.calls.push(['image',folder,account]);progress?.('progress');return {success:true,xorKey:1,aesKey:'fixture'};}
  async autoGetImageKeyByMemoryScan(folder,progress){state.calls.push(['memory',folder]);return {success:true,xorKey:2};}
 }
 const spawn=()=>{state.spawned++;const child=new EventEmitter();child.stdout=new EventEmitter();child.stderr=new EventEmitter();child.stdout.setEncoding=()=>{};child.stderr.setEncoding=()=>{};child.kill=()=>{state.killed=true};child.stdin={end(value){state.stdin=JSON.parse(value);queueMicrotask(()=>child.stdout.emit('data',options.overflow?'x'.repeat(1024*1024+1):JSON.stringify({type:'result',success:true,key:'external'})+'\n'));}};return child;};
 const imports={'child_process':{spawn},fs:{existsSync:()=>options.exists!==false},'./config':{ConfigService},'./keyServiceBundled':{KeyService},'./databaseKeyring':{saveDatabaseKeyring:()=>{}},'./bundledRebuildComponents':{resolveBundledRebuildComponent:kind=>kind==='readonlyKey'?null:options.missing?null:'C:\\fixture\\wx_key.dll'}};
 const sandbox={require:name=>{assert.ok(imports[name],name);return imports[name];},module:{exports:{}},process:{platform:options.platform||'win32',env:state.env},setTimeout,clearTimeout};
 vm.runInNewContext(compiled,sandbox);
 return {provider:new sandbox.module.exports.KeyProviderService(),state};
}
test('constructing the provider never starts a process or loads the bundled service',()=>{const {state}=make();assert.equal(state.created,0);assert.equal(state.spawned,0);});
test('an explicitly configured provider remains preferred',async()=>{const {provider,state}=make({external:'C:\\external.exe'});const result=await provider.autoGetDbKey(1000,undefined,'C:\\db','account');assert.equal(result.key,'external');assert.equal(state.created,0);assert.equal(state.spawned,1);assert.equal(state.stdin.action,'get_db_key');assert.equal(state.stdin.accountId,'account');});
test('bundled database acquisition is lazy and redacts progress keys',async()=>{const {provider,state}=make();const progress=[];const result=await provider.autoGetDbKey(3000,(text)=>progress.push(text));assert.equal(result.success,true);assert.equal(result.key,'b'.repeat(64));assert.equal(state.created,1);assert.equal(state.spawned,0);assert.ok(progress[0].includes('[密钥已隐藏]'));assert.ok(!progress[0].includes('a'.repeat(64)));assert.equal(state.env.WX_KEY_DLL_PATH,'C:\\fixture\\wx_key.dll');});
test('image operations preserve the requested folder and account',async()=>{const {provider,state}=make();await provider.autoGetImageKey('C:\\images',undefined,'self');await provider.autoGetImageKeyByMemoryScan('C:\\images');assert.equal(state.created,1);assert.deepEqual(state.calls.map(x=>Array.from(x)),[['image','C:\\images','self'],['memory','C:\\images']]);});
test('missing bundled components return the explicit not-configured failure',async()=>{const {provider,state}=make({missing:true});const result=await provider.autoGetDbKey();assert.equal(result.success,false);assert.match(result.error,/未配置/);assert.equal(state.created,0);assert.equal(state.spawned,0);});
test('a missing explicit provider never silently starts bundled key acquisition',async()=>{const {provider,state}=make({external:'C:\\missing.exe',exists:false});const result=await provider.autoGetDbKey();assert.equal(result.success,false);assert.equal(state.created,0);assert.equal(state.spawned,0);});
test('oversized external provider output fails and stops only that child',async()=>{const {provider,state}=make({external:'C:\\fixture.exe',overflow:true});const result=await provider.autoGetDbKey();assert.equal(result.success,false);assert.match(result.error,/上限/);assert.equal(state.killed,true);});

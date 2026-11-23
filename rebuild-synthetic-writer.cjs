// Acceptance-only writer: the exact bundled fictitious account is mandatory.
module.exports=(profile,relative,sql)=>{
 const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
 if(!process.argv.includes('--rebuild-theme-test'))throw Error('Synthetic acceptance mode required');
 const root=fs.realpathSync(path.join(profile,'fixtures/accountId_self_1234/db_storage'));
 const file=fs.realpathSync(path.join(root,relative));if(!file.startsWith(root+path.sep)||!(/^(?:message[/\\]message_\d+\.db|sns[/\\]sns\.db|contact[/\\]contact\.db|session[/\\]session\.db)$/.test(relative)))throw Error('Not a synthetic database');
 const hex=JSON.parse(fs.readFileSync(path.join(process.resourcesPath,'resources/selftest/manifest.json'),'utf8')).key;
 const first=fs.readFileSync(file).subarray(0,4096),salt=first.subarray(0,16),macSalt=Buffer.from(salt.map(b=>b^0x3a)),pageNumber=Buffer.from([1,0,0,0]);
 let cipher;for(const key of [Buffer.from(hex,'hex'),crypto.pbkdf2Sync(Buffer.from(hex,'hex'),salt,64000,32,'sha512'),crypto.pbkdf2Sync(Buffer.from(hex,'hex'),salt,256000,32,'sha512')]){const mac=crypto.pbkdf2Sync(key,macSalt,2,32,'sha512');if(crypto.timingSafeEqual(crypto.createHmac('sha512',mac).update(first.subarray(16,4032)).update(pageNumber).digest(),first.subarray(4032))){cipher=key;break}key.fill(0)}
 if(!cipher)throw Error('Synthetic key authentication failed');
 const lib=require('koffi').load(path.join(process.resourcesPath,'resources/sqlcipher/win32/x64/sqlite3mc_x64.dll'));
 const open=lib.func('int sqlite3_open_v2(const char*, _Out_ void**, int, const char*)'),exec=lib.func('int sqlite3_exec(void*, const char*, void*, void*, void*)'),close=lib.func('int sqlite3_close(void*)'),out=[null];
 try{if(open(file,out,2,null)!==0)throw Error('Synthetic database open failed');if(exec(out[0],`PRAGMA cipher='sqlcipher';PRAGMA legacy=4;PRAGMA legacy_page_size=4096;PRAGMA hmac_check=1;PRAGMA key="x'${cipher.toString('hex')}'";PRAGMA busy_timeout=3000;`+sql,null,null,null)!==0)throw Error('Synthetic write failed')}
 finally{if(out[0])close(out[0]);cipher.fill(0)}
};

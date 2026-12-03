// Additive community migration; back up the target database before running.
import fs from 'node:fs';
import {communityMysqlSchema} from '../server/community-schema.mjs';
const argument=process.argv[2];
if(argument==='--print-sql')console.log(communityMysqlSchema.map(sql=>sql+';').join('\n'));
else {
 if(!argument||process.argv.length!==3)throw new Error('Usage: migrate-community.mjs /private/path/mysql-ddl.json | --print-sql');
 if(fs.statSync(argument).mode&0o077)throw new Error('MySQL configuration must be private (0600)');
 const config=JSON.parse(fs.readFileSync(argument,'utf8'));if(!/^blackstone(?:_[a-z0-9_]+)?$/.test(config.database||''))throw new Error('Unexpected target database');
 const {createConnection}=await import('mysql2/promise');let connection;
 try{connection=await createConnection({...config,charset:'utf8mb4_bin',multipleStatements:false});for(const sql of communityMysqlSchema)await connection.query(sql);
  await connection.query('SELECT event_at,is_original,revision FROM community_content LIMIT 0');
  for(const table of ['listener_restrictions','community_likes','community_words','community_reports','station_messages','message_receipts','moderation_audit'])await connection.query('SELECT * FROM '+table+' LIMIT 0');
  console.log('PASS: v1.17 community tables ready; existing listener accounts and CMS preserved.');
 }catch{console.error('Community migration failed; check DDL privileges and schema before switching release.');process.exitCode=1;}finally{await connection?.end();}
}

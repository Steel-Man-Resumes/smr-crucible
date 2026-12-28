// Usage after building core: node scripts/test-resource-human-read.mjs SOCKET_DIRECTORY PORT
// Requires an isolated socket-only test cluster initialized with user "tester".
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { isAbsolute, join } from 'node:path';
import { readdirSync, statSync } from 'node:fs';

const core = fileURLToPath(new URL('../packages/core/', import.meta.url));
const require = createRequire(join(core, 'package.json'));
const { Client } = require('pg');
const { resourceBandSql } = require(join(core, 'dist/resourceDirectoryShared.js'));
const [host, rawPort] = process.argv.slice(2);
const port = Number(rawPort);
assert(host && isAbsolute(host) && Number.isInteger(port) && port > 0 && port < 65536);
assert(statSync(join(host, '.s.PGSQL.' + port)).isSocket());
const database = 'readtest_' + randomUUID().replaceAll('-', '');
const connect = name => new Client({ database:name, host, port, user:'tester' });
const root = connect('postgres'), db = connect(database);
const files = readdirSync(join(core, 'migrations')).filter(f => f.endsWith('.sql')).sort();
const migration = '118_resource_human_read.sql';

function migrate(expected) {
  const url = 'postgresql://tester@localhost/' + database + '?host=' + encodeURIComponent(host) + '&port=' + port;
  const result = spawnSync(process.execPath, ['--import','tsx','src/migrate.ts'], {
    cwd:core, env:{ PATH:process.env.PATH, DATABASE_URL:url }, encoding:'utf8', timeout:120000,
  });
  assert.equal(result.status, 0, result.stderr);
  const applied = [...result.stdout.matchAll(/^\s*apply: (\S+)/gm)].map(m => m[1]);
  assert.deepEqual(applied, expected);
  console.log('Runner applied', applied.length, 'files', applied.at(-1) ?? '');
}

const query = (sql, params) => db.query(sql, params);
const rows = async (sql, params) => (await query(sql, params)).rows;
const observer = randomUUID(), approver = randomUUID(), org = randomUUID(), service = randomUUID();
const digest = 'Ab'.repeat(32);
async function check(overrides = {}) {
  const v = {observer, digest, tier:'T1', method:'human_read', approval:null,
    source:'official_site', age:0, ttl:60, result:'PASS', confidence:'high', ...overrides};
  return query(`INSERT INTO resource_check
      (service_id,source_url,source_type,quote,observed_on,verify_method,confidence,ttl_days,fields_hash,
       review_tier,review_result,review_by,review_on,observer_id,evidence_sha256,human_approved_by,human_approved_on)
    SELECT s.id,'https://example.org/office',$1,'public office', (now() AT TIME ZONE 'UTC')::date - $2::int,
      $3,$4,$11,resource_fields_hash(s,o.name,o.website),$5,$6,'reviewer',current_date,$7,$8,$9,
      CASE WHEN $9::uuid IS NOT NULL THEN (now() AT TIME ZONE 'UTC')::date END
    FROM resource_service s JOIN resource_org o ON o.id=s.org_id WHERE s.id=$10 RETURNING id`,
    [v.source,v.age,v.method,v.confidence,v.tier,v.result,v.observer,v.digest,v.approval,service,v.ttl]);
}

async function published(band, reason) {
  await query('SET ROLE smr_app');
  try {
    const read = async bands => {
      const {sql,params} = resourceBandSql({state:'WI',wholeState:true,areas:['food'],bands});
      return rows(sql,params);
    };
    const list = await read(['A','B','C']);
    assert.equal(list.length, band ? 1 : 0);
    assert.equal((await read()).length, band === 'A' ? 1 : 0);
    assert.equal((await rows('SELECT service_id FROM resource_app_v')).length, band === 'A' ? 1 : 0);
    if (band) {
      assert.equal(list[0].band,band);
      assert.match(list[0].band_reason,reason);
      assert.equal(list[0].source_url,'https://example.org/office');
      assert.doesNotMatch(JSON.stringify(list),/observer_id|evidence_sha256|human_approved|review_by/);
      for (const value of [observer,approver,digest]) assert(!JSON.stringify(list).includes(value));
    }
  } finally { await query('RESET ROLE'); }
}

async function exercise() {
  const ordinaryUser = randomUUID();
  await query("INSERT INTO users(id) VALUES($1),($2),($3)",[observer,approver,ordinaryUser]);
  await query("INSERT INTO platform_admin(user_id) VALUES($1),($2)",[observer,approver]);
  await query("INSERT INTO resource_org(id,org_key,name,org_type,status) VALUES($1,$2,'Fixture','nonprofit','active')",[org,randomUUID()]);
  await query(`INSERT INTO resource_service(id,org_id,service_name,description,area_id,geo_scope,state,city,adult_facing,status)
    VALUES($1,$2,'Office','Test service','food','city','WI','Example',true,'active')`,[service,org]);
  const ordinary = {method:'fetch', observer:null, digest:null, tier:'T4'};
  await check({...ordinary,age:180});
  await published(files.includes('114_keep_dated_resources.sql') ? 'C' : null, /lapsed/);
  await check({...ordinary,age:35});
  await published('A',/passed review/);
  const bad = [
    {observer:null}, {digest:null}, {digest:'0'.repeat(63)}, {digest:'0'.repeat(65)},
    {digest:'x'.repeat(64)}, {digest:'0'.repeat(64)+'\n'}, {tier:null}, {tier:'T4'},
    {approval:approver}, {source:'federal_dataset'}, {source:'org_confirmed_email'},
    {method:'fetch'}, {method:'playwright'}, {method:'unknown'}, {age:-1},
  ];
  for (const patch of bad) await assert.rejects(check(patch), {code:'23514'});
  await assert.rejects(check({observer:randomUUID()}), {code:'23503'});
  await assert.rejects(check({observer:ordinaryUser}), {code:'23503'});
  await query('DELETE FROM users WHERE id=$1',[ordinaryUser]);
  await published('A', /passed review/);
  await check({age:31,ttl:30});
  await published('C',/lapsed/);
  const id = (await check()).rows[0].id;
  const live = (await rows('SELECT * FROM resource_check WHERE id=$1',[id]))[0];
  assert.equal(live.observer_id,observer);
  await assert.rejects(query('DELETE FROM platform_admin WHERE user_id=$1',[observer]), {code:'23503'});
  assert.equal(live.evidence_sha256,digest);
  assert.equal(live.page_dated,null);
  assert.equal(live.human_approved_by,null);
  assert.equal(live.human_approved_on,null);
  await published('B',/person read.*waiting for approval/);
  for (const [column,value] of [['observer_id',approver],['evidence_sha256','c'.repeat(64)],
    ['verify_method','fetch'],['quote','edited'],['source_url','https://example.org/other']]) {
    await assert.rejects(query('UPDATE resource_check SET '+column+'=$1 WHERE id=$2',[value,id]),/never rewritten/);
  }
  const approve = () => query(`UPDATE resource_check SET human_approved_by=$1,
    human_approved_on=(now() AT TIME ZONE 'UTC')::date WHERE status='live'`,[approver]);
  await assert.rejects(query(`UPDATE resource_check SET human_approved_by=$1,
    human_approved_on=(now() AT TIME ZONE 'UTC')::date - 1 WHERE id=$2`,[approver,id]), {code:'23514'});
  await approve();
  await published('A', /person read.*approval/);
  await query("UPDATE resource_service SET status='paused' WHERE id=$1",[service]);
  await published('B',/Call to confirm/);
  await query("UPDATE resource_service SET status='active' WHERE id=$1",[service]);
  await query("UPDATE resource_check SET human_approved_by=NULL,human_approved_on=NULL WHERE id=$1",[id]);
  await published('B',/waiting for approval/);
  await check({source:'government_site'});
  await published('B', /waiting for approval/);
  await check({confidence:'low'});
  await published('C', /low confidence/);
  await assert.rejects(approve(), {code:'23514'});
  await check({result:'PARTIAL'});
  await published('B', /part of this listing/);
  await assert.rejects(approve(), {code:'23514'});
  await check({result:'FAIL'});
  await published(null);
  await check();
  await query("UPDATE resource_service SET hours='changed' WHERE id=$1",[service]);
  await published(null);
  console.log('Evidence, approval, immutable edits, drift, retention and app publication passed.');
}

await root.connect();
let created = false;
try {
  const result = await root.query("SELECT current_user AS actor,inet_server_addr() AS socket,current_setting('listen_addresses') AS listen");
  assert.deepEqual(result.rows[0], {actor:'tester',socket:null,listen:''});
  for (const role of ['smr_app','smr_runner']) {
    if (!(await root.query('SELECT FROM pg_roles WHERE rolname=$1',[role])).rowCount)
      await root.query('CREATE ROLE ' + role + ' LOGIN');
  }
  assert(files.includes(migration));
  await root.query('CREATE DATABASE '+database);
  created = true;
  migrate(files);
  await db.connect();
  await exercise();
  migrate([]);
  assert.equal((await rows("SELECT count(*)::int AS n FROM _migrations WHERE filename=$1",[migration]))[0].n,1);
} finally {
  await db.end();
  if (created) await root.query('DROP DATABASE '+database);
  await root.end();
}

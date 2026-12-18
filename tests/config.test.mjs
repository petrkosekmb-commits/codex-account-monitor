const testAddress=name=>[name,'example.invalid'].join('@');
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {validateAccounts,readAccountConfig} from '../config.mjs';
import {initialState} from '../core.mjs';
const EXAMPLE_EMAILS=Array.from({length:4},(_,i)=>testAddress(`account${i+1}`));

test('configured addresses populate the four slots without embedded personal accounts',()=>{
  const accounts=[testAddress('first'),testAddress('second'),testAddress('third'),testAddress('fourth')];
  assert.deepEqual(initialState(validateAccounts({accounts})).slots.map(s=>s.email),accounts);
  assert.ok(EXAMPLE_EMAILS.every(e=>e.endsWith('.invalid')));
});
test('missing, duplicate and malformed account lists are rejected',()=>{
  for(const accounts of [undefined,[],EXAMPLE_EMAILS.slice(1),[...EXAMPLE_EMAILS.slice(0,3),testAddress('ACCOUNT1')],[...EXAMPLE_EMAILS.slice(0,3),'not an email'],[...EXAMPLE_EMAILS.slice(0,3),testAddress('a@')],[...EXAMPLE_EMAILS.slice(0,3),testAddress(' trailing')]])
    assert.throws(()=>validateAccounts({accounts}));
});
test('configuration is read only from an explicit local file',async()=>{
  const dir=await mkdtemp(join(tmpdir(),'account-monitor-config-'));
  try{
    const path=join(dir,'accounts.json');
    await assert.rejects(readAccountConfig(path));
    await writeFile(path,JSON.stringify({accounts:EXAMPLE_EMAILS}));
    assert.deepEqual(await readAccountConfig(path),EXAMPLE_EMAILS);
    await writeFile(path,'not json');await assert.rejects(readAccountConfig(path));
  }finally{await rm(dir,{recursive:true,force:true});}
});

test('empty cards accept setup individually and cannot be moved to another slot',()=>{
  const accounts=initialState().slots.map(s=>s.email);
  assert.deepEqual(accounts,['Karta 1','Karta 2','Karta 3','Karta 4']);
  assert.deepEqual(validateAccounts({accounts}),accounts);
  accounts[1]=testAddress('first');
  assert.deepEqual(validateAccounts({accounts}),accounts);
  accounts[0]='Karta 2';
  assert.throws(()=>validateAccounts({accounts}));
});

test('malformed switch policy does not widen automatic selection',async t=>{
  const {readAutomaticIds}=await import('../config.mjs');
  const fs=await import('node:fs/promises');
  const {join}=await import('node:path');
  const dir=await fs.mkdtemp(join((await import('node:os')).tmpdir(),'automatic-accounts-'));
  t.after(()=>fs.rm(dir,{recursive:true,force:true}));
  const path=join(dir,'automatic-accounts.json');
  assert.deepEqual(await readAutomaticIds(path),[1,2,3,4]);
  for(const allowedIds of [null,undefined,[],[1],[1,1],[0,2],[1,5],[1,'2'],[1,2.1]]){
    await fs.writeFile(path,JSON.stringify({allowedIds}));
    assert.deepEqual(await readAutomaticIds(path),[]);
  }
  await fs.writeFile(path,'{');
  assert.deepEqual(await readAutomaticIds(path),[]);
  await fs.writeFile(path,JSON.stringify({allowedIds:[4,2]}));
  assert.deepEqual(await readAutomaticIds(path),[2,4]);
});

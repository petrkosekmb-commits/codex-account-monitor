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

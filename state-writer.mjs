import {open,rename,unlink} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';

// A Windows reader can briefly block replacement. Retry the rename of the
// identical, closed file. Never delete or truncate the last valid snapshot.
export async function commitState(tmp,path,copy,replace=rename,wait=delay){
 const file=await open(tmp,'wx',0o600);
 try{
  try{await file.writeFile(copy);}finally{await file.close();}
  for(let n=0;;n++){
   try{await replace(tmp,path);return;}
   catch(e){
    if(n>=7||!['EPERM','EBUSY','EACCES'].includes(e?.code))throw e;
    await wait(20*(2**n));
   }
  }
 }catch(e){await unlink(tmp).catch(()=>{});throw e;}
}
// Serialize writes without allowing one failed disk operation to poison the queue.
export function createStateWriter(write){
  let tail=Promise.resolve();
  return value=>{
    const next=tail.catch(()=>{}).then(()=>write(value));
    tail=next;
    return next;
  };
}

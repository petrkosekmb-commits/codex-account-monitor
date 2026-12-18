import {readFile} from 'node:fs/promises';

export function validateAccounts(config){
  const emails=config?.accounts;
  if(!Array.isArray(emails)||emails.length!==4||emails.some((e,i)=>e!==`Karta ${i+1}`&&(typeof e!=='string'||e.length>254||!/^([^\s@]+)@[^\s@]+\.[^\s@]+$/.test(e)||e!==e.trim())))
    throw new Error('accounts.json musí obsahovat pole accounts se čtyřmi adresami nebo názvy prázdných karet. / Configure four addresses or empty slots.');
  if(new Set(emails.map(e=>e.toLowerCase())).size!==4)
    throw new Error('Adresy účtů musí být různé. / Account addresses must be unique.');
  return emails;
}
export async function readAccountConfig(path,fallback){
  let value;
  try{value=JSON.parse(await readFile(path,'utf8'));}
  catch(error){if(error.code==='ENOENT'&&fallback)return validateAccounts({accounts:fallback});throw new Error('Chybí platný místní accounts.json. Postup najdeš v README. / Create the local accounts.json described in README.');}
  return validateAccounts(value);
}

// Local policy stays independent of browser visibility, saved sessions and the on/off toggle.
export async function readAutomaticIds(path){
  try{
    const {allowedIds}=JSON.parse(await readFile(path,'utf8'));
    if(Array.isArray(allowedIds)&&allowedIds.length>=2&&allowedIds.length<=4&&
       allowedIds.every(id=>Number.isInteger(id)&&id>=1&&id<=4)&&new Set(allowedIds).size===allowedIds.length)
      return Object.freeze(allowedIds.sort((a,b)=>a-b));
  }catch(error){
    if(error.code==='ENOENT')return Object.freeze([1,2,3,4]);
  }
  // An invalid or unreadable local policy must never widen the selection.
  return Object.freeze([]);
}

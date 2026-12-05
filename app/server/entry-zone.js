import { HttpError } from './auth.js';
export function validZone(value) {
  if(typeof value!=='string'||!value||value.length>100||/^[+-]/.test(value))return false;
  try{new Intl.DateTimeFormat('en-GB',{timeZone:value});return true;}catch{return false;}
}
export function entryZone(value,fallback) {
  const zone=value===undefined?fallback:value;
  if(!validZone(zone))throw new HttpError(400,'Use a valid IANA time zone.','iana_time_zone');
  return zone;
}

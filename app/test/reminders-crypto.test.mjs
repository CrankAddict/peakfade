import test from 'node:test';
import assert from 'node:assert/strict';
import { base64url,decode64,privateJwk,pushKeyMaterial,encryptPush,vapidAuthorization,sendPush,validateSubscription,pushEndpoint } from '../server/web-push.js';
import { reminderEmail, loginEmail, SENDERS, HELP_LINE } from '../server/email.js';
import { database } from './d1.mjs';

// RFC 8291 section 5 and Appendix A, from the job's staged official text.
export const vector={
  publicKey:'BP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A8',
  privateKey:'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw',
  p256dh:'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',auth:'BTBZMqHH6r4Tts7J_aSIgg',
  salt:'DGv6ra1nlYgDCS1FRnbzlw',plaintext:'When I grow up, I want to be a watermelon',
  result:'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
};
test('RFC 8291 Appendix A: every intermediate key and complete encrypted record matches',async()=>{
  const privateKey=await crypto.subtle.importKey('jwk',privateJwk(vector.publicKey,vector.privateKey),{name:'ECDH',namedCurve:'P-256'},false,['deriveBits']);
  const publicKey=await crypto.subtle.importKey('raw',decode64(vector.publicKey),{name:'ECDH',namedCurve:'P-256'},true,[]);
  const options={salt:decode64(vector.salt),keyPair:{privateKey,publicKey}},m=await pushKeyMaterial(vector,options);
  for(const [name,want] of Object.entries({secret:'kyrL1jIIOHEzg3sM2ZWRHDRB62YACZhhSlknJ672kSs',prkKey:'Snr3JMxaHVDXHWJn5wdC52WjpCtd2EIEGBykDcZW32k',ikm:'S4lYMb_L0FxCeq0WhDx813KgSYqU26kOyzWUdsXYyrg',prk:'09_eUZGrsvxChDCGRCdkLiDXrReGOEVeSCdCcPBSJSc',cek:'oIhVW04MRdy2XN9CiKLxTg',nonce:'4h_95klXJ5E_qnoN'}))assert.equal(base64url(m[name]),want,name);
  const body=await encryptPush(vector,vector.plaintext,options);assert.equal(body.length,decode64(vector.result).length);assert.equal(base64url(body),vector.result);
  const changed=await encryptPush(vector,vector.plaintext+'!',options);assert.notEqual(base64url(changed),vector.result);
});
test('VAPID ES256 signature verifies; audience, expiry, key and contact are bound',async()=>{
  const now=Date.parse('2030-01-02T12:00:00Z'),env={VAPID_PUBLIC_KEY:vector.publicKey,VAPID_PRIVATE_KEY:vector.privateKey,VAPID_SUBJECT:'mailto:support@peakfade.com'};
  const value=await vapidAuthorization('https://web.push.apple.com/test',env,now),match=/^vapid t=([^,]+), k=(.+)$/.exec(value);
  assert.equal(match[2],vector.publicKey);const [head,body,sig]=match[1].split('.'),json=s=>JSON.parse(new TextDecoder().decode(decode64(s)));
  assert.deepEqual(json(head),{typ:'JWT',alg:'ES256'});assert.deepEqual(json(body),{aud:'https://web.push.apple.com',exp:now/1000+3600,sub:env.VAPID_SUBJECT});
  const key=await crypto.subtle.importKey('raw',decode64(vector.publicKey),{name:'ECDSA',namedCurve:'P-256'},false,['verify']);
  assert.equal(decode64(sig).length,64);assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode64(sig),new TextEncoder().encode(head+'.'+body)),true);
  assert.equal(await crypto.subtle.verify({name:'ECDSA',hash:'SHA-256'},key,decode64(sig),new TextEncoder().encode(head+'.'+body+'x')),false);
});
test('push endpoints and public keys are validated before use',async()=>{
  for(const endpoint of ['http://web.push.apple.com/a','https://localhost/a','https://127.0.0.1/a','https://web.push.apple.com.evil.test/a','https://u:p@web.push.apple.com/a','https://web.push.apple.com:444/a'])assert.throws(()=>pushEndpoint(endpoint));
  const body={endpoint:'https://web.push.apple.com/test',keys:{p256dh:vector.p256dh,auth:vector.auth}};
  assert.equal((await validateSubscription(body)).endpoint,body.endpoint);
  await assert.rejects(validateSubscription({...body,keys:{...body.keys,p256dh:base64url(new Uint8Array(65).fill(4))}}));
  await assert.rejects(encryptPush(vector,'a'.repeat(3994)));
});
for(const status of [201,404,410,429])test(`push transport status ${status}, TTL, encryption and no redirect following`,async()=>{
  const env={VAPID_PUBLIC_KEY:vector.publicKey,VAPID_PRIVATE_KEY:vector.privateKey,VAPID_SUBJECT:'mailto:support@peakfade.com'};let calls=0;
  const outcome=await sendPush(env,{...vector,endpoint:'https://web.push.apple.com/test'},{body:'Reminder from Peakfade'},{ttl:40,fetcher:async(url,init)=>{
    calls++;assert.equal(init.redirect,'manual');assert.equal(init.headers.TTL,'40');assert.equal(init.headers['Content-Encoding'],'aes128gcm');assert.ok(init.body instanceof Uint8Array);
    assert.notEqual(base64url(init.body.slice(21,86)),vector.publicKey,'Ephemeral ECDH key is distinct from VAPID signing key');return new Response(null,{status});
  }});assert.equal(calls,1);assert.equal(outcome,status===201?'sent':[404,410].includes(status)?'expired':'unknown');
});
test('all four email kinds use only fixed neutral text, regardless of medical fixtures and full details',()=>{
  for(const kind of ['reminder','again','coach','supply'])for(const text_index of [0,1,2]){
    const mail=reminderEmail('owner@example.test',kind,{text_index,full_details:1,medicine:'Enclomiphene',dose:25,item:'needles'},'https://app.peakfade.com/');
    assert.doesNotMatch(JSON.stringify(mail),/Enclomiphene|25|mg|medicine|dose|needle|tablet|jab|Taken|Not taken/);
    assert.equal((mail.html_body.match(/<a /g)??[]).length,1);assert.match(mail.html_body,/>Open Peakfade<\/a>/);assert.match(mail.text_body,/#overview/);
  }
});
test('all four email kinds come from reminders@ with replies to support@; sign-in codes stay on login@',()=>{
  for(const kind of ['reminder','again','coach','supply']){const mail=reminderEmail('owner@example.test',kind,{text_index:0},'https://app.peakfade.com/');
    assert.equal(mail.sender,'Peakfade <reminder@peakfade.com>');assert.deepEqual(mail.custom_headers,[{header:'Reply-To',value:'support@peakfade.com'}]);assert.equal(mail.fastaccept,false);
    assert.ok(mail.text_body.includes('Change or turn off these emails in Settings › Reminders and notifications.\n'+HELP_LINE+'\n'));assert.ok(mail.html_body.endsWith('<p>'+HELP_LINE+'</p>'));}
  const login=loginEmail('owner@example.test','123456');assert.equal(login.sender,'Peakfade <login@peakfade.com>');assert.ok(login.text_body.trimEnd().endsWith(HELP_LINE));assert.ok(login.html_body.endsWith('<p>'+HELP_LINE+'</p>'));
});
test('no automatic email is sent from support@, and each purpose has its own sender',()=>{
  const all=Object.values(SENDERS);for(const s of all)assert.doesNotMatch(s,/support@/);
  assert.deepEqual(new Set(all.map(s=>s.match(/<([^>]+)>/)[1])),new Set(['login@peakfade.com','account@peakfade.com','reminder@peakfade.com','invite@peakfade.com','form@peakfade.com']));
});
test('0019 creates additive tables with valid foreign keys',()=>{const db=database();assert.deepEqual(db.sqlite.prepare('PRAGMA foreign_key_check').all(),[]);db.close();});

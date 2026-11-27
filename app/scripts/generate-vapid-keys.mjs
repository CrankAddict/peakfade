// Run only in Coach's private deployment environment. Never commit its output.
import { base64url } from '../server/web-push.js';
const pair=await crypto.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign','verify']);
const publicKey=await crypto.subtle.exportKey('raw',pair.publicKey);
const privateKey=await crypto.subtle.exportKey('jwk',pair.privateKey);
console.log('VAPID_PUBLIC_KEY='+base64url(publicKey));
console.log('VAPID_PRIVATE_KEY='+privateKey.d);

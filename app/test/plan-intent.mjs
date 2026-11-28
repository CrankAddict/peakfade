import { mutateRecord } from '../server/worker.js';
import { HttpError } from '../server/auth.js';

// 438a: the app's POST /api/add-jab only logs. Its planned branch now serves only
// the API and MCP plan dose action, which passes intent 'plan' (server/api-writes.js).
// Tests that need a planned dose or a planned series reach that branch through the
// same shared handler, as the existing user with this email (make one request first).
export async function planDose(DB,email,body,now) {
  const {user_id}=DB.sqlite.prepare('SELECT user_id FROM users WHERE email=?').get(email);
  try{
    const r=await mutateRecord({request:new Request('https://peakfade.test/api/add-jab',{method:'POST'}),db:DB,uid:user_id,resource:'add-jab',body,now:()=>now,intent:'plan'});
    return {status:r.status,data:await r.json()};
  }catch(error){
    if(error instanceof HttpError)return {status:error.status,data:{error:error.message}};
    throw error;
  }
}

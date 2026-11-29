import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync,readdirSync } from 'node:fs';
import { OAUTH_VARIANTS,oauthPreviewData,renderOAuthPreview } from '../scripts/oauth-fixtures.mjs';
import { renderConsent,DATA_LEAVES } from '../public/lib/oauth-consent.js';
import { renderKeySettings,keyController } from '../public/lib/api-keys-ui.js';
import { SHELL_VERSION,SHELL_PATHS } from '../public/lib/shell-cache.js';
test('consent escapes identity, binds native controls and contains exact transfer wording',()=>{
  const html=renderConsent({client_label:'<script>ChatGPT</script>',client_host:'chatgpt.com',redirect_host:'chatgpt.com',email:'<test>',scopes:['peakfade:read','peakfade:write','peakfade:delete']});
  assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>/);assert.ok(html.includes(DATA_LEAVES));assert.match(html,/method="post" action="\/connect\/authorize"/);assert.match(html,/name="csrf"/);assert.match(html,/name="can_read" value="1" checked/);assert.doesNotMatch(html,/name="can_(write|delete)" value="1" checked/);assert.match(html,/name="decision" value="deny"/);
});
test('unified Settings rows show host, independent rights, created and live ceiling Reconnect',()=>{
  for(const role of ['owner','coach']){
    const state=oauthPreviewData('settings-'+role+'-reconnect').api_keys,html=renderKeySettings(state);assert.match(html,/API key/);assert.match(html,/AI connection · chatgpt.com/);assert.match(html,/Created:/);assert.match(html,/Reconnect/);assert.match(html,/name="can_write" disabled data-key-right="ai-example"/);assert.match(html,/name="can_delete" disabled data-key-right="ai-example"/);
    assert.match(html,/https:\/\/api.peakfade.com\/mcp/);assert.match(html,/API and AI usage today/);if(role==='coach')assert.match(html,/Morgan/);
  }
});
test('connection edit uses existing CAS and uncertain-outcome readback',async()=>{
  const state=oauthPreviewData('settings-owner-all').api_keys,calls=[];const model=structuredClone(state.model);
  const controller=keyController({state,redraw:()=>{},api:async(path,method,body)=>{calls.push({path,method,body});if(method)throw Object.assign(new Error('changed'),{status:409});return model;}});
  await controller.rights('ai-example','can_write',false);assert.deepEqual(calls[0].body,{version:1,can_read:true,can_write:false,can_delete:true});assert.equal(calls[1].path,'access-grants');assert.equal(state.uncertain,false);assert.equal(state.model.grants[1].can_write,1);
});
test('80 OAuth phone/laptop light/dark previews are inert and preserve switch-off visibility',()=>{
  assert.equal(OAUTH_VARIANTS.length,80);const root=new URL('../../preview/',import.meta.url);assert.equal(readdirSync(root).length,2430);
  for(const v of OAUTH_VARIANTS){const html=readFileSync(new URL(v.name+'.html',root),'utf8');assert.match(html,new RegExp('--preview-width:'+v.width+'px'));assert.match(html,new RegExp('data-theme="'+v.theme+'"'));assert.doesNotMatch(html,/<script\b|<form\b|undefined|NaN|\[object Object\]/);if(v.kind==='settings-off')assert.doesNotMatch(html,/id="api-keys"|api-connect-guide/);}
  assert.equal(SHELL_VERSION,'intervals-brands-2');assert.equal(SHELL_PATHS.length,64);for(const p of ['/lib/oauth-consent.js','/lib/login-return.js'])assert.ok(SHELL_PATHS.includes(p));assert.ok(!SHELL_PATHS.includes('/connect/authorize'));
  const history=renderOAuthPreview({kind:'security-history'});assert.match(history,/<details open><summary>Recent access changes/);assert.match(history,/Claude · removed/);assert.match(history,/ChatGPT · created/);
});
test('Mistral and Grok previews identify the service, synthetic redirect and coach selection at both widths',()=>{
  const added=OAUTH_VARIANTS.filter(v=>/^(mistral|grok)-/.test(v.kind));assert.equal(added.length,32);
  for(const v of added){const html=readFileSync(new URL('../../preview/'+v.name+'.html',import.meta.url),'utf8'),label=v.kind.startsWith('mistral')?'Mistral':'Grok';
    assert.match(html,new RegExp(label));assert.match(html,new RegExp(label.toLowerCase()+'.example.test'));if(v.kind.includes('coach'))assert.match(html,/Morgan/);
    assert.ok(html.includes(DATA_LEAVES));assert.doesNotMatch(html,/Self asserted|<script\b|<form\b/);
  }
});

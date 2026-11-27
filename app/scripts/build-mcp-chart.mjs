import { readFileSync,writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { posix } from 'node:path';

const app=new URL('../',import.meta.url);
const read=path=>readFileSync(new URL(path,app),'utf8');
const entry='mcp-ui/view.js';
const imports=/^(import|export) \{([^}\n]*)\} from '([^']+)';$/gm;

// Only the static named imports/exports used by the chart dependency graph.
// Each full module gets its own scope. No function bodies are extracted.
export async function inlineModules(){
  const built=new Map(),pending=new Set();
  async function visit(path){
    if(built.has(path))return;
    if(pending.has(path))throw Error('Cyclic chart dependency: '+path);
    pending.add(path);
    let source=read(path);
    const exportsFrom=new Map();
    for(const [statement,kind,names,specifier] of source.matchAll(imports)){
      const dependency=posix.normalize(posix.join(posix.dirname(path),specifier));
      if(!specifier.startsWith('.')||!dependency.startsWith('public/lib/')&&dependency!=='mcp-ui/charts.js')throw Error('Unexpected chart import: '+specifier);
      await visit(dependency);
      const module='modules['+JSON.stringify(dependency)+']';
      if(kind==='export'){
        for(const name of names.split(',').map(s=>s.trim()))exportsFrom.set(name,module+'.'+name);
        source=source.replace(statement,'');
      }else{
        source=source.replace(statement,'const {'+names.replaceAll(' as ',': ')+'} = '+module+';');
      }
    }
    source=source.replace(/^export (?=(?:async )?function |const |let |class )/gm,'');
    if(/^(?:import|export) /m.test(source)||/<\/script/i.test(source))throw Error('Unsupported inline source: '+path);
    const names=path===entry?[]:Object.keys(await import(new URL(path,app)));
    const members=names.map(n=>exportsFrom.has(n)?n+':'+exportsFrom.get(n):n);
    built.set(path,'modules['+JSON.stringify(path)+'] = (() => {\n'+source+'\nreturn {'+members.join(',')+'};\n})();');
    pending.delete(path);
  }
  await visit(entry);
  return "'use strict';\nconst modules=Object.create(null);\n"+[...built.values()].join('\n');
}

export function chartStyles(){
  const theme=read('public/styles.css').split('\n').filter(l=>l.startsWith(':root{color-scheme:')||l.startsWith('@media(prefers-color-scheme:dark){:root:')||l.startsWith(':root[data-theme="dark"]{'));
  if(theme.length!==3)throw Error('Expected three app palettes');
  return theme.join('\n')+'\n'+read('mcp-ui/chart.css');
}
export function documentHtml({script='',content='Opening chart…',theme='',width=null}={}){
  const csp="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  return '<!doctype html><html lang="en"'+(theme?' data-theme="'+theme+'"':'')+'><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="'+csp+'"><title>Peakfade charts</title><style>'+chartStyles()+'</style></head><body'+(width?' style="max-width:'+width+'px"':'')+'><main>'+content+'</main>'+(script?'<script>'+script+'</script>':'')+'</body></html>';
}
export const buildHtml=async()=>documentHtml({script:await inlineModules()});
if(process.argv[1]===fileURLToPath(import.meta.url)){
  const html=await buildHtml();
  writeFileSync(new URL('mcp-ui/resource.json',app),JSON.stringify(html)+'\n');
  console.log('Built single chart resource, '+Buffer.byteLength(html)+' bytes.');
}

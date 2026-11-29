// dose-options-1 (484): an injection's site is optional. Restore exactly the earlier wording.
const earlierSite=value=>value==='Optional. Never guess one. By-mouth doses have no injection site.'?'Required for injections. By-mouth doses have no injection site.':value;
const earlierAnswer=text=>text.replace(/^Save supplied answer at saved dose\/time\.$/,'Save supplied answer at saved dose/time; injections need site unless linking.')
  .replace('Taken uses the saved planned dose and time; an injection site is optional.','Taken uses the saved planned dose and time; injections require a site unless linking an existing dose.');
// 498a (tool-text-1) rewrote the advertised descriptions and argument schemas. The list
// before it, as served, keeps the earlier checks byte-exact; mcp-tool-text.test.mjs
// compares it with today's list (names, titles, annotations, what each schema accepts).
export const TOOLS_BEFORE_498A=JSON.parse(readFileSync(new URL('./mcp-tools-before-498a.json',import.meta.url),'utf8'));
export const before498a=tools=>tools.map(tool=>{
  const {description,inputSchema}=TOOLS_BEFORE_498A.find(old=>old.name===tool.name),garmin=' Garmin: keep source_label.';
  return {...tool,description:description+(tool.description.endsWith(garmin)?garmin:''),inputSchema};
});
// Reconstruct the pre-chart catalog for the existing byte-level golden checks.
// Expand the factored schema back into its original consecutive alternatives.
export function beforeChartTools(tools){
  return tools.filter(tool=>tool.name!=='show_level_chart').map(({title,...tool})=>{
    const {title:label,...annotations}=tool.annotations;
    if(['answer_waiting_dose','import_daily_metrics'].includes(tool.name))annotations.destructiveHint=false;
    // The historical catalog predates the owner's weight-start setting.
    let inputSchema=tool.name==='save_record'?JSON.parse(JSON.stringify(tool.inputSchema,(key,value)=>['weight_change_start','dose_unit','total_iu'].includes(key)||key==='description'&&value==='Amount in the medicine’s dose unit (mg or IU).'?undefined:earlierSite(value))):tool.inputSchema;
    if(tool.name==='save_record')for(const branch of inputSchema.oneOf) {
      if(branch.properties?.type?.const!=='supplies')continue;
      const fields=branch.properties.record.properties;
      delete fields.price;delete fields.currency;
    }
    if(tool.name==='save_record'&&inputSchema.oneOf.some(branch=>branch.allOf)){
      const oneOf=inputSchema.oneOf.flatMap(branch=>{
        if(!branch.allOf)return [branch];
        const {allOf,...shared}=branch;
        return allOf[0].oneOf.map(v=>({...shared,properties:{...shared.properties,...v.properties}}));
      });
      inputSchema={...inputSchema,oneOf};
    }
    const description=tool.description.startsWith(WEIGHT_START_NOTE)?tool.description.slice(WEIGHT_START_NOTE.length):tool.description;
    return {...tool,description:earlierAnswer(description).replace("Use the medicine's mg or IU. Updates need a version. Clearing or archiving needs Delete.","Save records; updates need version; clearing/archiving needs Delete."),inputSchema,annotations};
  });
}
export function beforeChartCapabilities(result){
  const {extensions,resources,...capabilities}=result.capabilities;
  return {...result,capabilities};
}
import { readFileSync } from 'node:fs';
import { WEIGHT_START_NOTE } from '../server/mcp-tools.js';

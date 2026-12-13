import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import assert from 'node:assert/strict';
const bg = readFileSync('background/area-search.js','utf8');
const ui = readFileSync('ui/area-search-modal.js','utf8');
const get = (s,re) => {const m=s.match(re); assert(m,String(re)); return m[0]};
const constants = get(bg,/const GRID_OPTIMIZER = \{[\s\S]*?\n\};/);
const verdict = runInNewContext(constants+'\n'+get(bg,/function _yieldVerdict\([\s\S]*?\n\}/)+'\n_yieldVerdict');
let previous={};
for (let n=1;n<=8;n++){
  previous=verdict({...previous,found:0,newBusinesses:0});
  console.log(n,previous);
  assert.equal(previous.stop, n===8?'empty':null);
}
const reason=get(bg,/verdict\.stop === 'empty'[^}]*?\$\{[^}]+\}[\s\S]*?_finishReason = 'no_results'/).split("'").at(-2);
let text;
const handler=runInNewContext(get(ui,/function handleComplete\(result\) \{[\s\S]*?\n\}/)+'\nhandleComplete',
  {alert:v=>{text=v},window:{},document:{getElementById:()=>null},closeAreaSearchModal:()=>{}});
handler({reason,stats:{businessesFound:0},duration:'1 min'});
console.log(9,reason,text);
assert(!text.includes('Area Search Complete!'),'HonestOutcome');

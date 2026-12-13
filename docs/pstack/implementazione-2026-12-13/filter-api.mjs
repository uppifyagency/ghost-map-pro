import {fixture} from '../../bug-hunt/round2/chrome.mjs';
import assert from 'node:assert/strict';
await fixture('BH34 independent',async({page,save,send})=>{
for (const [title,email] of Object.entries({A:'nope@sub.yourcompany.com',B:' ',C:'abcdef0123456789abcdef@site.example',D:'bad, good@real.example',E:'User@Domain.com',F:'info@real.example'})) await save({title,email,googleMapsUrl:'import://'+title+'.example',category:'test'});
const {apiKey}=await send('api_get_key');
for(const [hasEmail,names] of [['true','DF'],['false','ABCE'],[undefined,'ABCDEF']]){
 const seen=[];
 for(let offset=0;offset<names.length;offset++){
 const resp=await send('api_get_businesses',{}, {apiKey,params:{hasEmail,limit:1,offset,sortBy:'title',sortOrder:'asc'}});
 assert(resp.success);assert.equal(resp.pagination.total,names.length);seen.push(resp.data[0].title);
 }
 assert.equal(seen.join(''),names); console.log('hasEmail', hasEmail, seen.join(''));
}
});

import {fixture,log} from './chrome.mjs';
import assert from 'node:assert/strict';
import {parseCsv} from '../../../scripts/icp-geo-enrich.mjs';
import {mergeExports} from '../../../scripts/icp-merge-exports.mjs';
await fixture('API and identity',async({page,save,send,rows})=>{
    const api=async(action,params={})=>{
        const reply=await page.evaluate(async(action,params)=>{
            const {apiKey}=await chrome.runtime.sendMessage({action:'api_get_key'});
            if(!apiKey)throw Error('missing fixture key');
            return chrome.runtime.sendMessage({action,params,apiKey});
        },action,params);
        assert.equal(reply.success,true,action);
        return reply;
    };
    const base='https://fixture.invalid/maps/place/';
    const place={title:'Studio Alpha',website:'https://one.example',category:'Demo',reviews:0};
    const variants=['Studio+Alpha?cid=0xab%3A0xcd','Studio+Alpha/data=!1s0xab:0xcd!3d44',
        'Studio%20Alpha?cid=0xab%3A0xcd','Studio+Alpha?cid=0xab%3A0xef'];
    const acks=[];
    for(const suffix of variants)acks.push(await save({...place,googleMapsUrl:base+suffix}));
    const stored=await rows();
    const out=await api('api_export_csv');
    const csv=parseCsv(out.data);
    const merged=mergeExports([{name:'fixture',...csv}]);
    log('same-place',{acks,keys:stored.map(r=>r.googleMapsUrl),stored:stored.length,csv:out.count,icp:merged.records.length});
    assert.deepEqual(acks,['saved','duplicate','saved','saved']);assert.equal(merged.records.length,2);
    const raw=await api('api_export_json');
    const json=JSON.parse(raw.data).businesses;
    log('zero',{db:stored.map(r=>r.reviews),json:json.map(r=>r.reviews),csv:csv.rows.map(r=>r[csv.header.indexOf('Reviews')])});
    assert(json.every(r=>r.reviews===0));assert(csv.rows.every(r=>r[csv.header.indexOf('Reviews')]===''));
    const control=await api('api_get_business',{googleMapsUrl:stored[0].googleMapsUrl});
    assert.equal(control.data.reviews,0);
    const testRows=[
        {title:'Clean',email:'team@one.example',reviews:17},
        {title:'Filtered',email:'a@two.example',reviews:2},
        {title:'Empty',email:'',reviews:1}
    ];
    for(const [i,t] of testRows.entries())await save({...t,category:'Filter',website:'https://unit'+i+'.example',googleMapsUrl:'import://unit'+i+'.example/'+i,emailScraped:true});
    const p={category:'filter',hasEmail:true,sortBy:'title',sortOrder:'asc'};
    const yes=await api('api_export_json',p),no=await api('api_export_json',{...p,hasEmail:false});
    const list=r=>JSON.parse(r.data).businesses.map(b=>[b.title,b.email,b.scrapeStatus]);
    const yesCsv=parseCsv((await api('api_export_csv',p)).data);
    const md=await api('api_export_markdown',{...p,emailsOnly:true});
    log('email-filter',{yes:list(yes),no:list(no),csvYes:yesCsv.rows.map(r=>[r[0],r[4],r[5]]),uniqueEmails:md.count});
    assert.deepEqual(list(yes).map(x=>x[0]),['Clean','Filtered']);assert.equal(list(yes)[1][1],'');
    assert.equal(list(no).length,1);assert.equal(md.count,1);
    const page1=await api('api_get_businesses',{...p,limit:1});
    const page2=await api('api_get_businesses',{...p,limit:1,offset:page1.pagination.nextOffset});
    const last=await api('api_get_businesses',{...p,limit:1,offset:2});
    const ui=await send('export_data');
    const all=await api('api_export_csv');
    const canon=({rows})=>rows.map(r=>JSON.stringify(r)).sort();
    assert.deepEqual(canon(parseCsv(ui.csv)),canon(parseCsv(all.data)));
    log('controls',{pages:[page1,page2,last].map(r=>[r.data.map(x=>x.title),r.pagination.hasMore]),
        apiCsv:all.count,uiCsv:ui.count,sameCells:true,columns:yesCsv.header.length,nonZero:yesCsv.rows[0][yesCsv.header.indexOf('Reviews')]});
    assert.equal(last.data.length,0);assert.equal(yesCsv.rows[0][yesCsv.header.indexOf('Reviews')],'17');
});

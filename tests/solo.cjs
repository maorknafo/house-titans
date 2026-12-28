// Rounds against the computer: on this phone alone and without a connection, then computer players in a room of friends.
// PART=alone, again, hunt, friends or next runs a part of it. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const D=process.env.CAMS,BASE=process.env.BASE??'http://localhost:4180/',part=process.env.PART;
const T0=Date.now();const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n,process.env.TIMES?Math.round((Date.now()-T0)/1000)+'s':'');if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch({args:['--disable-features=WebRtcHideLocalIpsWithMdns']});const err=[];
 const open=async(name,url,size={width:240,height:420})=>{const x=await b.newContext({viewport:size,hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
  p.on('pageerror',e=>err.push(name+' '+e.message));p.on('console',m=>m.type()==='error'&&err.push(name+' '+m.text()));
  await p.addInitScript(n=>{window.__house=1;localStorage.setItem('house-titans-name',n)},name);await p.goto(url);return p};
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:90000,polling:50});const phase=(p,v)=>wait(p,v=>document.getElementById('house').dataset.phase===v,v);
 const list=p=>p.evaluate(()=>[...document.querySelectorAll('#partyList li')].map(l=>l.textContent));
 const ready=p=>wait(p,()=>document.querySelectorAll('#partyList li').length>1&&!document.getElementById('partyReady').hidden&&!document.getElementById('partyReady').disabled);
 // Walks by itself towards nobody; only the eyes and the trigger are of the test.
 const hunt=p=>p.evaluate(()=>{const w=window.__walk;w.trigger=true;window.__eyes=setInterval(()=>{let best=99;for(const g of w.arena.guests.values()){if(!g.at||g.out||g.ally)continue;const dx=g.at.x-w.body.x,dz=g.at.z-w.body.z,d=Math.hypot(dx,dz);if(d>best||!w.arena.sight.clear([w.body.x,1.6,w.body.z],[g.at.x,1.2,g.at.z]))continue;best=d;w.body.yaw=Math.atan2(-dx,-dz);w.body.pitch=-Math.atan2(.45,d)}},40)});
 if(!part||part==='alone'){
 const A=await open('Alma',BASE);const asked=[];A.on('request',r=>/rest\/v1|realtime/.test(r.url())&&asked.push(r.url()));
 await A.waitForTimeout(500);await A.tap('#skip').catch(()=>{});await A.tap('#openSolo');await ready(A);
 ok((await list(A)).length===4&&(await list(A)).filter(t=>/מחשב/.test(t)).length===3,'one tap from home: a room with three computer players '+(await list(A)).join(' '));
 ok(await A.isHidden('#partyCode')&&await A.isHidden('#partyInvite'),'no code and no invitation when alone');
 await A.tap('#botLess');await wait(A,()=>document.querySelectorAll('#partyList li').length===3);await A.tap('#level_hard');ok(await A.getAttribute('#level_hard','aria-pressed')==='true','their number and level can be chosen');
 await A.context().setOffline(true);await A.tap('#partyReady');await phase(A,'live');ok(true,'the round starts without a connection');
 await hunt(A);await wait(A,()=>[...window.__walk.arena.guests.values()].some(g=>g.at));
 await wait(A,()=>Number(document.getElementById('houseHealth').textContent)<100);ok(true,'they find the player and hit');
 const spots=()=>A.evaluate(()=>[...window.__walk.arena.guests.values()].map(g=>g.at&&[g.at.x,g.at.z]));const s0=await spots();await A.waitForTimeout(2500);const s1=await spots();ok(s0.some((p,i)=>p&&s1[i]&&Math.hypot(p[0]-s1[i][0],p[1]-s1[i][1])>.4),'they walk about');
 await wait(A,()=>[...document.querySelectorAll('#houseScore b')].some(b=>Number(b.textContent)>0));ok(true,'someone is taken out: '+await A.textContent('#houseFeed'));
 ok(!asked.length,'the server is not asked for anything');await A.context().setOffline(false);
 await A.context().close();
 }
 if(!part||part==='again'){
 const A=await open('Alma',BASE+'#h=900');await A.evaluate(()=>localStorage.setItem('house-titans-solo','{"count":1,"level":"hard"}'));await wait(A,()=>window.__walk?.body);await A.tap('#houseSolo');await ready(A);
 ok((await list(A)).length===2&&await A.getAttribute('#level_hard','aria-pressed')==='true','the last choice is remembered');await A.tap('#partyReady');await phase(A,'live');
 await A.evaluate(()=>{window.__match.room.server.end=performance.now()+300});await phase(A,'over');ok(await A.isHidden('#endHead'),'no rivalry with a computer');
 await A.tap('#endLeave');ok(await A.isVisible('#home'),'back home');await A.context().close();
 }
 if(!part||part==='hunt'){
 const A=await open('Alma',BASE+'#h=900');await A.evaluate(()=>localStorage.setItem('house-titans-solo','{"count":2,"level":"easy"}'));await wait(A,()=>window.__walk?.body);await A.tap('#houseSolo');await ready(A);
 await A.tap('#partyGame');await A.tap('#game_hunt');await wait(A,()=>/ציד/.test(document.getElementById('partyGame').textContent));await A.tap('#partyReady');await wait(A,()=>document.getElementById('house').classList.contains('hunt'));await phase(A,'live');ok(await A.isVisible('#houseTitan'),'a Titan Hunt against the computer');
 const no=await A.evaluate(()=>window.__walk.world.layout.no);await A.evaluate(()=>{window.__match.room.server.end=performance.now()+300});await phase(A,'over');await wait(A,n=>window.__walk?.body&&window.__walk.world.layout.no!==n&&!document.getElementById('endReady').disabled,no);await A.tap('#endReady');await phase(A,'live');ok(true,'and again in another house');await A.context().close();
 }
 if(!part||part==='friends'||part==='next'){
 const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();
 const A=await open('Alma',BASE+'#h=900');await wait(A,()=>window.__walk?.body);await A.tap('#housePlay');await wait(A,()=>document.getElementById('partyCode').textContent.length===4);const code=await A.textContent('#partyCode');
 await A.tap('#botMore');await wait(A,()=>document.querySelectorAll('#partyList li').length===2);
 const B=await open('Bar',BASE+'#r='+code);await B.tap('#join');for(const p of [A,B])await wait(p,()=>document.querySelectorAll('#partyList li').length===3&&window.__walk?.arena?.guests.size===2&&window.__walk.arena.everyoneHere);
 ok((await list(B)).filter(t=>/מחשב/.test(t)).length===1&&await B.isDisabled('#botLess'),'a friend sees the computer player, and only its phone can send it away');
 ok(/ציד/.test(await A.textContent('#partyGame')),'with it there are enough for a Titan Hunt');await A.tap('#partyGame');await A.tap('#game_free');await wait(B,()=>/לעצמו/.test(document.getElementById('partyGame').textContent));
 for(const p of [A,B])await ready(p);await A.tap('#level_hard');for(const p of [A,B])await p.tap('#partyReady');await Promise.all([A,B].map(p=>phase(p,'live')));
 const bot=(await db.query("select id from game.players where room=$1 and tag::text like 'b0700000%'",[code])).rows[0].id;
 if(part!=='next'){
 const seen=[];const jump0=(await db.query('select jump from game.walkers where player=$1',[bot])).rows[0].jump;
 for(let i=0;i<8;i++){await B.waitForTimeout(700);seen.push(await B.evaluate(id=>{const g=window.__walk.arena.guests.get(id).at;return g&&[g.x,g.z]},bot))}
 ok(seen.some(p=>p&&seen[0]&&Math.hypot(p[0]-seen[0][0],p[1]-seen[0][1])>.8),'the friend sees it walk');
 const r=(await db.query('select w.jump,p.elims,p.shots,(select count(*)::int from game.players where room=$1 and out_until is not null) outs from game.walkers w join game.players p on p.id=w.player where p.id=$2',[code,bot])).rows[0];ok(r.jump===jump0||r.outs>0,'the server accepts every step '+JSON.stringify(r));
 await wait(B,()=>[...document.querySelectorAll('#houseScore b')].some(b=>Number(b.textContent)>0));const s=(await db.query('select elims,hits,shots from game.players where id=$1',[bot])).rows[0];ok(s.hits>0,'its hits count on the server '+JSON.stringify(s));
 }
 if(part!=='friends'){
 await db.query(`update game.rooms set ends_at=clock_timestamp()+interval '1 second' where code=$1`,[code]);await Promise.all([A,B].map(p=>phase(p,'over')));
 await Promise.all([A,B].map(p=>wait(p,()=>!document.getElementById('endReady').disabled&&window.__walk?.body)));for(const p of [A,B])await p.tap('#endReady');await Promise.all([A,B].map(p=>phase(p,'live')));ok(true,'another round, with it');
 await A.tap('#houseExit');await wait(B,()=>window.__walk.arena.guests.size===0);ok((await db.query('select count(*)::int n from game.players where room=$1',[code])).rows[0].n===1,'it leaves with its phone');}
 await db.end();
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,500));await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

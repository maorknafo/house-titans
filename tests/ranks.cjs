// Ranks, missions and colours on the screen. PART=solo: this phone alone. PART=friends: two phones and the server. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const D=process.env.CAMS,BASE=process.env.BASE??'http://localhost:4180/',part=process.env.PART,land=process.env.LAND,small=process.env.SMALL,en=process.env.EN;
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch({args:['--disable-features=WebRtcHideLocalIpsWithMdns']});const err=[];const tag=land?'l':small?'s':en?'e':'p';
 const open=async(name,url,rank)=>{const x=await b.newContext({viewport:land?{width:844,height:390}:small||en?{width:360,height:640}:D?{width:390,height:844}:{width:240,height:420},hasTouch:true,isMobile:true,locale:en?'en-US':'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
  p.on('pageerror',e=>err.push(name+' '+e.message));p.on('console',m=>m.type()==='error'&&err.push(name+' '+m.text()));
  await p.addInitScript(([n,r])=>{if(!location.href.startsWith('http'))return;window.__house=1;localStorage.setItem('house-titans-name',n);localStorage.setItem('house-titans-solo','{"count":2,"level":"easy","free":true}');if(r&&!localStorage.getItem('house-titans-rank'))localStorage.setItem('house-titans-rank',JSON.stringify(r))},[name,rank]);await p.goto(url);return p};
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:90000,polling:50});const phase=(p,v)=>wait(p,v=>document.getElementById('house').dataset.phase===v,v);const pic=(p,n)=>D&&p.screenshot({path:`${D}/r_${tag}_${n}.png`});
 const store=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('house-titans-rank')));
 if(part!=='friends'){
 const A=await open('Alma',BASE,{xp:90,open:[{id:'rounds',have:2},{id:'gold',have:0},{id:'powers',have:3}],beam:5,paint:6});
 if(!land){await wait(A,()=>document.querySelector('#openRank .badge'));await A.waitForTimeout(D?4000:500);await A.tap('#skip',{timeout:500}).catch(()=>{});await A.waitForTimeout(D?700:100);await pic(A,'home');
 ok(await A.evaluate(()=>document.querySelector('#openRank .badge').dataset.n==='1'),'the rank is on the home screen: '+await A.textContent('#openRank'));
 await A.tap('#openRank');await A.waitForTimeout(D?500:100);await pic(A,'sheet');ok(await A.locator('#missionList li').count()===3&&await A.locator('#rankList li').count()===11,'three missions and eleven ranks ahead');
 const was=await A.textContent('#missionList li:nth-child(2) p');await A.tap('#missionList li:nth-child(2) button');ok(await A.textContent('#missionList li:nth-child(2) p')!==was,'a mission can be swapped');
 await A.evaluate(()=>document.getElementById('openLooks').scrollIntoView());await pic(A,'ladder');await A.tap('#openLooks');await A.waitForTimeout(D?900:200);await pic(A,'looks');
 ok(await A.locator('#beamRow .shutOff').count()===5&&await A.locator('#paintRow .shutOff').count()===6,'nothing is open yet, whatever the store says');
 await A.locator('#beamRow button').nth(1).tap();ok(/ברזל|Iron/.test(await A.textContent('#lookNote'))&&(await store(A)).beam===0,'a closed colour says when it opens');
 await A.evaluate(()=>{const p=JSON.parse(localStorage.getItem('house-titans-rank'));p.open=[{id:'rounds',have:2},{id:'gold',have:0},{id:'powers',have:3}];localStorage.setItem('house-titans-rank',JSON.stringify(p))});
 }
 await A.goto('about:blank');await A.goto(BASE+'#h=900');await wait(A,()=>window.__walk?.body);await A.tap('#houseSolo');await wait(A,()=>document.querySelectorAll('#partyList li').length===3&&!document.getElementById('partyReady').disabled);
 await wait(A,()=>document.querySelectorAll('#partyList .badge').length===1);ok(true,'the badge stands by the name, computer players have none');await pic(A,'lobby');
 await A.tap('#partyReady');await phase(A,'live');
 await A.evaluate(()=>{const m=window.__match,r=m.room.server;m.crew.step=()=>{};window.R=r;const g=()=>performance.now()-r.start;const s=r.spots[0];const me=r.seats[0];r.powers=[{n:10,kind:'gold',x:s.x,z:s.z,at:g()-10,until:g()+20000}];r.put(me,{x:s.x,z:s.z,yaw:0});r.tell('state',r.state())});
 await wait(A,()=>window.__match.feats.gold===1);ok(true,'the golden crate is counted');
 await A.evaluate(()=>{const v=R.seats[0];v.hits=9;v.elims=3;R.end=performance.now()+300;R.tell('state',R.state())});await phase(A,'over');await wait(A,()=>!document.getElementById('endGain').hidden);await A.waitForTimeout(D?2600:300);await pic(A,'end');
 const g=await A.evaluate(()=>window.__match.gain);const s1=await store(A);ok(g.done.join()==='rounds,gold'&&s1.xp===90+g.total&&g.total===g.round+140,'the round and two missions pay: '+await A.textContent('#endGain .top'));
 ok(await A.locator('#endGain .gift').count()>=1&&await A.locator('#endGain .did').count()===2,'a new rank opens a colour: '+await A.textContent('#endGain .gift'));
 ok(s1.open.length===3&&!s1.open.some(o=>['rounds','gold'].includes(o.id)),'two new missions take their place');
 await A.tap('#endGain .gift button');await wait(A,()=>window.__walk.kit.screen==='#4dff9a');ok((await store(A)).beam===1,'and it is worn at once');
 await wait(A,()=>window.__match.me.look===Math.floor(window.__match.me.look/100)*100+10);ok(true,'the room hears about it');
 await A.evaluate(()=>window.__match.follow());ok((await store(A)).xp===s1.xp,'the round counts once');
 const box=await A.evaluate(()=>{const e=document.getElementById('houseEnd'),r=document.getElementById('endReady').getBoundingClientRect(),t=document.getElementById('endTitle').getBoundingClientRect();return [e.scrollHeight-e.clientHeight,t.top,r.bottom-innerHeight,document.documentElement.scrollWidth-innerWidth]});ok(D?box[3]<=0&&box[1]>=0&&box[2]<=0:box[3]<=0,'the results fit '+box.map(Math.round));
 await A.tap('#endWeapon');await A.waitForTimeout(D?900:200);await pic(A,'worn');await A.locator('#beamRow button').nth(0).tap();await wait(A,()=>window.__walk.kit.screen==='#59dcff');await A.locator('#weaponSheet .shut').tap();
 await A.tap('#endLeave').catch(()=>{});await A.context().close();
 }
 if(part!=='solo'){
 const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();
 const A=await open('Alma',BASE+'#h=900',{xp:9000,open:[],beam:4,paint:5});await wait(A,()=>window.__walk?.body);await A.tap('#housePlay');await wait(A,()=>document.getElementById('partyCode').textContent.length===4);const code=await A.textContent('#partyCode');
 const B=await open('Bar',BASE+'#r='+code,{xp:0,open:[{id:'friend',have:0},{id:'hits',have:0},{id:'gold',have:0}]});await B.tap('#join');for(const p of [A,B])await wait(p,()=>window.__walk?.arena?.guests.size===1&&window.__walk.arena.everyoneHere&&!document.getElementById('partyReady').disabled);
 for(const p of [A,B])await wait(p,()=>document.querySelectorAll('#partyList .badge').length===2);ok(await B.evaluate(()=>document.querySelector('#partyList .badge').dataset.n)==='10','each sees the rank of the other');
 for(const p of [A,B])await p.tap('#partyReady');await Promise.all([A,B].map(p=>phase(p,'live')));ok(await B.evaluate(()=>[...window.__walk.arena.guests.values()][0].beam)===0xffe066,'and the colour of their shots');await wait(A,()=>window.__walk.kit.screen==='#ffe066');
 await db.query("update game.rooms set powers='[]',ends_at=clock_timestamp()+interval '1 second' where code=$1",[code]);for(const p of [A,B])await p.evaluate(()=>window.__match.room.sync());await Promise.all([A,B].map(p=>phase(p,'over')));
 await wait(B,()=>!document.getElementById('endGain').hidden);ok((await B.evaluate(()=>window.__match.gain.done)).includes('friend'),'a round with a friend is a mission');
 const x=(await store(B)).xp;await B.reload();await B.waitForTimeout(2500);ok((await store(B)).xp===x,'a page loaded again does not count it twice');await db.end();
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,500));await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

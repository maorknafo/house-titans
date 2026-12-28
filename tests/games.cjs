// The games of the house and an evening of them, on the screen. PART=solo or night: this phone alone. PART=friends: two phones and the server.
// PART=look or table: only pictures, into CAMS. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const D=process.env.CAMS,BASE=process.env.BASE??'http://localhost:4180/',part=process.env.PART,land=process.env.LAND,small=process.env.SMALL,en=process.env.EN;
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch({args:['--disable-features=WebRtcHideLocalIpsWithMdns']});const err=[];const tag=land?'l':small?'s':en?'e':'p';
 const open=async(name,url,rank)=>{const x=await b.newContext({viewport:land?{width:844,height:390}:small||en?{width:360,height:640}:D?{width:390,height:844}:{width:240,height:420},hasTouch:true,isMobile:true,locale:en?'en-US':'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
  p.on('pageerror',e=>err.push(name+' '+e.message));p.on('console',m=>m.type()==='error'&&err.push(name+' '+m.text()));
  await p.addInitScript(([n,r])=>{if(!location.href.startsWith('http'))return;window.__house=1;localStorage.setItem('house-titans-name',n);localStorage.setItem('house-titans-solo','{"count":3,"level":"easy"}');if(r&&!localStorage.getItem('house-titans-rank'))localStorage.setItem('house-titans-rank',JSON.stringify(r))},[name,rank]);await p.goto(url);return p};
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:90000,polling:50});const phase=(p,v)=>wait(p,v=>document.getElementById('house').dataset.phase===v,v);const pic=(p,n)=>D&&p.screenshot({path:`${D}/g_${tag}_${n}.png`});
 const store=p=>p.evaluate(()=>JSON.parse(localStorage.getItem('house-titans-rank')));
 const server=p=>p.evaluate(()=>{const r=window.__match.room.server;window.__ref=r;Object.defineProperty(r,'house',{get:()=>900,set(){}})}); // The same house again: loading another takes long here
 const stop=p=>p.evaluate(()=>{window.__match.room.server.end=performance.now()+250});
 // Countdowns are long enough elsewhere.
 const soon=p=>p.evaluate(()=>{const r=window.__ref;if(r.start>performance.now()+400){r.start=performance.now()+400;r.tell('state',r.state())}});
 const next=async p=>{await wait(p,()=>!document.getElementById('endReady').disabled&&window.__walk?.body&&!document.getElementById('house').classList.contains('loading'));await p.tap('#endReady')};
 const choose=async(p,g)=>{await p.tap('#partyGame');await p.tap('#game_'+g)};
 if(!part||part==='solo'||part==='night'){
 const A=await open('Alma',BASE+'#h=900',{xp:3000,beam:4,paint:5});await wait(A,()=>window.__walk?.body);await A.tap('#houseSolo');await wait(A,()=>document.querySelectorAll('#partyList li').length===4&&!document.getElementById('partyReady').disabled);await server(A);
 if(part!=='night'){
 await A.tap('#partyGame');ok((await A.$$('#gameList button')).length===7,'an evening and six games to choose from');await A.tap('#game_crown');await wait(A,()=>/הכתר/.test(document.getElementById('partyGame').textContent));
 await A.tap('#partyReady');await phase(A,'count');ok(await A.isVisible('#houseRole')&&/הכתר/.test(await A.textContent('#houseRole')),'the rule is told before the start');await phase(A,'live');
 // The computer players sleep, so the test alone decides.
 await A.evaluate(()=>{window.__match.crew.step=()=>{}});
 await wait(A,()=>window.__match.lying.some(l=>l.kind==='crown'&&l.open<performance.now()));ok(/הכתר מחכה/.test(await A.textContent('#houseNews')),'it is told where the crown lies: '+await A.textContent('#houseNews'));
 await A.evaluate(()=>{const r=window.__ref,c=r.powers.find(p=>p.kind==='crown'),me=r.seats.find(s=>s.name==='Alma');r.put(me,{x:c.x,z:c.z,yaw:0})});
 await wait(A,()=>/אצלך/.test(document.getElementById('houseNews').textContent));await wait(A,()=>Number(document.querySelector('#houseScore .king b')?.textContent)>=3);ok(true,'the seconds run for whoever wears it');
 await A.evaluate(()=>{const r=window.__ref;r.keepCrown();r.crown=r.seats.find(s=>s.name!=='Alma');r.crownAt=r.now();r.tell('state',r.state())});await wait(A,()=>/הכתר אצל /.test(document.getElementById('houseNews').textContent));ok(await A.evaluate(()=>!!window.__walk.arena.king),'the crown is on the head of the other');
 await stop(A);await phase(A,'over');ok(/שנ|:/.test(await A.textContent('#endList'))&&await A.isVisible('#endGame'),'results, and another game can be chosen');
 }else{await A.evaluate(()=>{window.__match.crew.step=()=>{}});await A.tap('#partyReady');await phase(A,'live');await stop(A);await phase(A,'over')}
 if(part!=='solo'){
 await A.tap('#endGame');await A.tap('#game_party');await wait(A,()=>/ערב/.test(document.getElementById('endGame').textContent));
 for(let n=1;n<=5;n++){await next(A);await phase(A,'count');await soon(A);await phase(A,'live');const s=await A.evaluate(()=>{const r=window.__ref;if(r.game==='arms')r.seats.find(s=>s.name==='Alma').elims=1;const me=r.seats.find(s=>s.name==='Alma');if(r.mode==='duel')me.elims=1,me.held=9000;r.tell('state',r.state());return {game:r.game,weapon:window.__match.weaponNow}});
  if(s.game==='arms')await wait(A,()=>window.__match.weaponNow==='plasma'),ok(true,'the race puts the next weapon in the hand');
  await stop(A);await phase(A,'over');const text=await A.textContent('#endWho');ok(text.includes(`סיבוב ${n} מתוך 5`),`${n} ${s.game}: ${text}`);if(n<5)ok(await A.isDisabled('#endGame')&&/★/.test(await A.textContent('#endList')),'the table, and what comes next: '+await A.textContent('#endGame b'))}
 ok(await A.isVisible('#endPodium')&&(await A.$$('#endPodium li')).length===3,'a podium: '+await A.textContent('#endTitle'));ok(/ערב|משימ|\+/.test(await A.textContent('#endGain')),'the evening counts for the rank');
 ok(JSON.parse(await A.evaluate(()=>localStorage.getItem('house-titans-solo'))).game==='party','the choice is remembered');}
 await A.context().close();
 }
 if(!part||part==='friends'){
 const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();
 const A=await open('Alma',BASE+'#h=900');await wait(A,()=>window.__walk?.body);await A.tap('#housePlay');await wait(A,()=>document.getElementById('partyCode').textContent.length===4);const code=await A.textContent('#partyCode');
 const B=await open('Bar',BASE+'#r='+code);await B.tap('#join');for(const p of [A,B])await wait(p,()=>document.querySelectorAll('#partyList li').length===2&&window.__walk?.arena?.guests.size===1&&window.__walk.arena.everyoneHere);
 await B.tap('#partyGame');ok(await B.isDisabled('#game_hunt'),'a hunt needs three');await B.tap('#game_party');await wait(A,()=>/ערב/.test(document.getElementById('partyGame').textContent));ok(true,'a friend picks the evening for both');
 const order=(await db.query('select plan from game.rooms where code=$1',[code])).rows[0].plan;await db.query("update game.rooms set plan=array['crown','arms','free','one','hunt'] where code=$1",[code]);
 for(const p of [A,B])await p.tap('#partyReady');await Promise.all([A,B].map(p=>phase(p,'live')));
 const me=(await db.query("select id from game.players where room=$1 and name='Alma'",[code])).rows[0].id;
 await db.query("update game.rooms set crown=$2,crown_at=clock_timestamp(),powers='[]' where code=$1",[code,me]);for(const p of [A,B])await p.evaluate(()=>window.__match.room.sync());
 await wait(A,()=>/אצלך/.test(document.getElementById('houseNews').textContent));await wait(B,()=>/הכתר אצל .*Alma/.test(document.getElementById('houseNews').textContent)&&window.__walk.arena.king);await wait(B,()=>Number(document.querySelector('#houseScore .king b')?.textContent)>=2);ok(true,'both phones see who wears it, and the seconds');
 const over=async()=>{await db.query("update game.rooms set ends_at=clock_timestamp()+interval '300 milliseconds' where code=$1",[code]);for(const p of [A,B])await p.evaluate(()=>window.__match.room.sync());await Promise.all([A,B].map(p=>phase(p,'over')));await A.waitForTimeout(400)};
 await over();await wait(B,()=>/★/.test(document.getElementById('endList').textContent));ok(/2 ★/.test(await B.textContent('#endList')),'the table is the same for both: '+await B.textContent('#endList'));
 await db.query('update game.rooms set night=4 where code=$1',[code]);for(const p of [A,B])await next(p);await Promise.all([A,B].map(p=>phase(p,'live')));ok(/חושך/.test(await A.textContent('#houseRole'))&&await A.evaluate(()=>document.getElementById('house').classList.contains('dark')),'two friends end in the dark');
 await over();await Promise.all([A,B].map(p=>wait(p,()=>!document.getElementById('endPodium').hidden)));ok(await A.textContent('#endTitle')==='הערב שלך!'&&/Alma/.test(await B.textContent('#endTitle')),'both see the same winner of the evening');
 await db.end();
 }
 if(part==='look'||part==='table'){
 const A=await open('Alma',BASE+'#h=900',{xp:3000,beam:4,paint:5});await wait(A,()=>window.__walk?.body);await A.tap('#houseSolo');await wait(A,()=>document.querySelectorAll('#partyList li').length===4&&!document.getElementById('partyReady').disabled);await server(A);
 if(part==='look'){
 await A.waitForTimeout(400);await A.tap('#partyGame');await A.waitForTimeout(600);await pic(A,'sheet');await A.tap('#game_crown');await A.waitForTimeout(500);await pic(A,'lobby');
 await A.tap('#partyReady');await phase(A,'count');await A.waitForTimeout(700);await pic(A,'intro');await phase(A,'live');await A.evaluate(()=>{window.__match.crew.step=()=>{}});
 // Someone stands in view, two metres ahead.
 const show=(kind)=>A.evaluate(kind=>{const r=window.__ref,me=r.seats.find(s=>s.name==='Alma'),o=r.seats.filter(s=>s!==me);let best=null;for(const a of r.spots)for(const b of r.spots){const d=Math.hypot(a.x-b.x,a.z-b.z);if(d>1.5&&d<3.4&&r.sight.clear([a.x,1.6,a.z],[b.x,.4,b.z])&&(!best||Math.abs(d-2.1)<Math.abs(best.d-2.1)))best={a,b,d}}
  const{a,b}=best;r.put(me,{x:a.x,z:a.z,yaw:Math.atan2(-(b.x-a.x),-(b.z-a.z))});
  if(kind==='lie'){r.powers=[{n:12,kind:'crown',x:b.x,z:b.z,at:0,until:null}];r.crown=null}else{r.powers=[];r.crown=o[0];r.crownAt=r.now()-9000;window.__match.crew.bots.get(o[0].id).body.put(b.x,b.z,Math.atan2(-(a.x-b.x),-(a.z-b.z)));r.put(o[0],{x:b.x,z:b.z,yaw:Math.atan2(-(a.x-b.x),-(a.z-b.z))})}
  r.tell('state',r.state())},kind);
 await show('lie');await A.waitForTimeout(1500);await pic(A,'crown');await show('worn');await A.waitForTimeout(1800);await pic(A,'worn');
await stop(A);await phase(A,'over');await A.waitForTimeout(1500);await pic(A,'end');}else{
 await A.tap('#partyGame');await A.tap('#game_party');await A.waitForTimeout(600);await pic(A,'evening');await A.tap('#partyReady');
 for(let n=1;n<=5;n++){await A.evaluate(n=>{const r=window.__ref;if(n>1){r.night=[0,0,1,2,4][n-1];if(n<5)r.plan=['free','crown','arms','one','hunt']}},n);if([2,3].includes(n))continue;if(n>1)await next(A);await phase(A,'count');await A.waitForTimeout(600);if(n===4)await pic(A,'round');await soon(A);await phase(A,'live');await A.evaluate(n=>{const r=window.__ref;r.seats.forEach((s,i)=>{s.elims=[3,1,4,0][i];s.stars=n===1?0:[7,9,4,3][i];s.held=0});r.tell('state',r.state())},n);if(n===4){await A.waitForTimeout(900);await pic(A,'arms')}await stop(A);await phase(A,'over');await A.waitForTimeout(2300);if(n===4)await pic(A,'table')}
 await pic(A,'podium');}
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,500));await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

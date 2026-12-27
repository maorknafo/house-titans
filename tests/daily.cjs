// The challenge of the day: the same opening for everyone, points, stars, another try, and a friend's mark to beat.
// PART=play or PART=link runs half of it. Needs a build and tests/server.mjs; the challenge itself never asks the server.
const {chromium}=require('playwright');const D=process.env.CAMS,BASE=process.env.BASE??'http://localhost:4180/',part=process.env.PART,land=process.env.LAND,en=process.env.EN;
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch();const err=[];
 const open=async url=>{const x=await b.newContext({viewport:land?{width:844,height:390}:D?{width:en?360:390,height:en?640:844}:{width:240,height:420},hasTouch:true,isMobile:true,locale:en?'en-US':'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
  p.on('pageerror',e=>err.push(e.message));p.on('console',m=>m.type()==='error'&&err.push(m.text()));
  await p.addInitScript(()=>{window.__house=1;localStorage.setItem('house-titans-name','Alma');window.__shared=[];navigator.share=async d=>{window.__shared.push(d)}});await p.goto(url);return p};
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:90000,polling:50});const phase=(p,v)=>wait(p,v=>document.getElementById('house').dataset.phase===v,v);
 const ready=p=>wait(p,()=>document.querySelectorAll('#partyList li').length===5&&!document.getElementById('partyReady').disabled);const pic=(p,n)=>D&&p.screenshot({path:`${D}/day_${land?'l':en?'e':'p'}_${n}.png`});
 const place=p=>p.evaluate(()=>[window.__walk.world.layout.no,...window.__match.room.server.seats.map(s=>[s.x,s.z].map(v=>v.toFixed(2)).join())].join(' '));
 const score=(p,elims,hits)=>p.evaluate(([e,h])=>{const r=window.__match.room.server;Object.assign(r.seats[0],{elims:e,hits:h,shots:h*2});r.tell('state',r.state());r.end=performance.now()+900},[elims,hits]);
 let first='';
 if(part!=='link'){
 const A=await open(BASE+'#d');const asked=[];A.on('request',r=>/rest\/v1|realtime/.test(r.url())&&asked.push(r.url()));await ready(A);await pic(A,'lobby');
 ok(/\d+\.\d+/.test(await A.textContent('#partyTitle'))&&await A.isHidden('#partyBots')&&await A.isHidden('#partyWeapon')&&await A.isHidden('#houseNext'),'the challenge of the day opens: '+await A.textContent('#partyNote'));
 await A.tap('#partyReady');await phase(A,'count');first=await place(A);await phase(A,'live');ok(await A.evaluate(()=>window.__match.room.server.end-window.__match.room.server.start)===120000,'it lasts two minutes');
 ok(await A.evaluate(()=>{const s=window.__match.room.server.seats[0];return s.weapon===window.__walk.held&&s.weapon===window.__match.daily.weapon}),'with the weapon of the day in hand');
 await A.waitForTimeout(D?2500:0);await score(A,5,20);await wait(A,()=>Number(document.querySelector('#housePoints b').textContent)>=500);ok(true,'points are counted while playing: '+await A.textContent('#housePoints'));await pic(A,'live');
 await phase(A,'over');await wait(A,()=>!document.getElementById('endReady').disabled);await A.waitForTimeout(500);await pic(A,'end');const won=await A.textContent('#endTitle');
 ok(await A.locator('#endStars .on').count()>=1&&/שיא|best/.test(await A.textContent('#endWho')),'stars and a first best: '+won+', '+await A.textContent('#endHead'));
 await A.tap('#endShare');const s=await A.evaluate(()=>window.__shared[0]);ok(/#d=\d{8}\.\d+\.Alma$/.test(s.url)&&s.text.includes(won.match(/\d+/)[0]),'the result can be shared: '+s.text+' '+s.url);
 await A.tap('#endReady');await phase(A,'count');ok(await place(A)===first,'another try opens in the same house and places '+first);await phase(A,'live');await score(A,1,3);await phase(A,'over');ok(/השיא שלך|Your best/.test(await A.textContent('#endWho')),'a weaker try keeps the best: '+await A.textContent('#endWho'));
 await A.tap('#endLeave');ok((await A.textContent('#dailyBest')).includes(won.match(/\d+/)[0]),'home shows the best of today: '+await A.textContent('#dailyBest'));await A.waitForTimeout(D?5000:0);await pic(A,'home');ok(!asked.length,'nothing is asked of the server');await A.context().close();
 }
 if(part!=='play'){
 const n=new Date(),day=n.getFullYear()*10000+(n.getMonth()+1)*100+n.getDate();
 const B=await open(BASE+`#d=${day}.840.${encodeURIComponent('<b>דני</b>')}`);await ready(B);ok(/<b>דני<\/b>.*840/.test(await B.textContent('#partyGoal')),'the mark of a friend is shown, as plain text: '+await B.textContent('#partyGoal'));await pic(B,'beat');
 const hash=await B.evaluate(()=>location.hash);ok(!hash,'the address is clean again');await B.tap('#partyReady');await phase(B,'live');await score(B,9,40);await phase(B,'over');ok(/עקפת|You beat/.test(await B.textContent('#endWho')),await B.textContent('#endWho'));await B.waitForTimeout(500);await pic(B,'passed');
 await B.tap('#endLeave');await B.evaluate(()=>{location.hash='#d=20200101.999.X'});await ready(B);ok(!/999/.test(await B.textContent('#partyGoal')),'an old link opens the house of today');await B.context().close();
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,400));await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

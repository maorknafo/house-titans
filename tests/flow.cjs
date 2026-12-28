// What must never stop an evening: a phone that loses its graphics, a player who forgets to press, a phone that was put away.
// PART=alone or friends. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const BASE=process.env.BASE??'http://localhost:4180/',part=process.env.PART;
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch({args:['--disable-features=WebRtcHideLocalIpsWithMdns']});const err=[];
 const open=async(name,url)=>{const x=await b.newContext({viewport:{width:240,height:420},hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();p.on('pageerror',e=>err.push(name+' '+e.message));
  await p.addInitScript(n=>{window.__house=1;localStorage.setItem('house-titans-name',n);localStorage.setItem('house-titans-solo','{"count":2,"level":"easy"}')},name);await p.goto(url);return p};
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:90000,polling:50});const phase=(p,v)=>wait(p,v=>document.getElementById('house').dataset.phase===v,v);
 const house=p=>wait(p,()=>window.__walk?.body&&!document.getElementById('house').classList.contains('loading'));
 const lose=p=>p.evaluate(()=>{window.__old=window.__walk;window.__walk.renderer.forceContextLoss()});
 if(part!=='friends'){
  const A=await open('Alma',BASE+'#h=900');await house(A);await lose(A);await wait(A,()=>window.__walk!==window.__old&&window.__walk?.body);ok(await A.evaluate(()=>window.__walk.lite),'without a round the house opens again, and asks for less');
  await house(A);await A.tap('#houseSolo');await wait(A,()=>document.querySelectorAll('#partyList li').length===3&&!document.getElementById('partyReady').disabled);
  await A.evaluate(()=>{const r=window.__match.room.server;window.__ref=r;Object.defineProperty(r,'house',{get:()=>900,set(){}});window.__match.crew.step=()=>{}});
  await A.tap('#partyGame');await A.tap('#game_party');await wait(A,()=>/ערב/.test(document.getElementById('partyGame').textContent));await A.tap('#partyReady');await phase(A,'live');
  await A.waitForTimeout(1500);const was=await A.evaluate(()=>{const s=window.__ref.seats.find(s=>s.name==='Alma');return[s.x,s.z]});await lose(A);await wait(A,()=>window.__walk!==window.__old&&window.__walk?.arena?.guests.size===2);await house(A);await A.waitForTimeout(1500);
  const now=await A.evaluate(()=>[window.__walk.body.x,window.__walk.body.z,document.getElementById('house').dataset.phase]);ok(now[2]==='live'&&Math.hypot(now[0]-was[0],now[1]-was[1])<.6,'lost in the middle of a round: the same round, the same place '+JSON.stringify([was,now]));
  await A.evaluate(()=>{window.__ref.end=performance.now()+200});await phase(A,'over');await wait(A,()=>/\(\d+\)/.test(document.getElementById('endReady').textContent));ok(/כוכב/.test(await A.textContent('#endNote')),'the stars are explained: '+await A.textContent('#endReady'));
  await phase(A,'count');ok(true,'the next round comes without a tap');
 }
 if(part!=='alone'){
  const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();
  const A=await open('Alma',BASE+'#h=900');await house(A);await A.tap('#housePlay');await wait(A,()=>document.getElementById('partyCode').textContent.length===4);const code=await A.textContent('#partyCode');
  const B=await open('Bar',BASE+'#r='+code);await B.tap('#join');for(const p of [A,B])await wait(p,()=>document.querySelectorAll('#partyList li').length===2&&window.__walk?.arena?.everyoneHere&&!document.getElementById('partyReady').disabled);
  const C=await open('Gal',BASE+'#r='+code);await C.tap('#join');await wait(A,()=>document.querySelectorAll('#partyList li').length===3);await C.close();
  for(const p of [A,B])await wait(p,()=>!document.getElementById('partyReady').disabled);await A.tap('#partyReady');await wait(A,()=>/מחכים/.test(document.getElementById('partyNote').textContent));ok(/Bar/.test(await A.textContent('#partyNote')),'it is told who is missing: '+await A.textContent('#partyNote'));
  await B.tap('#partyReady');await A.waitForTimeout(1200);ok(await A.evaluate(()=>document.getElementById('house').dataset.phase)==='lobby','a phone that was just here is waited for');
  // A closed page may already have left the room; otherwise time passes.
  await db.query("update game.players set last_seen=now()-interval '40 seconds' where room=$1 and name='Gal'",[code]);await Promise.all([A,B].map(p=>phase(p,'live')));ok(true,'a phone that was put away does not hold up the others');await db.end();
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,400));await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

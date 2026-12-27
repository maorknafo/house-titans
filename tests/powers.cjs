// Powers and events on the screen. PART=solo: picking up, golden crate, power cut, last half minute, on this phone alone.
// PART=friends: two phones and the server. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const D=process.env.CAMS,BASE=process.env.BASE??'http://localhost:4180/',part=process.env.PART,land=process.env.LAND;
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch({args:['--disable-features=WebRtcHideLocalIpsWithMdns']});const err=[];
 const open=async(name,url)=>{const x=await b.newContext({viewport:land?{width:844,height:390}:D?{width:390,height:844}:{width:240,height:420},hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
  p.on('pageerror',e=>err.push(name+' '+e.message));p.on('console',m=>m.type()==='error'&&err.push(name+' '+m.text()));
  await p.addInitScript(n=>{window.__house=1;localStorage.setItem('house-titans-name',n);localStorage.setItem('house-titans-solo','{"count":1,"level":"easy"}')},name);await p.goto(url);return p};
 const wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:90000,polling:50});const phase=(p,v)=>wait(p,v=>document.getElementById('house').dataset.phase===v,v);const pic=(p,n)=>D&&p.screenshot({path:`${D}/w_${land?'l':'p'}_${n}.png`});
 if(part!=='friends'){
 const A=await open('Alma',BASE+'#h=900');await wait(A,()=>window.__walk?.body);await A.tap('#houseSolo');await wait(A,()=>document.querySelectorAll('#partyList li').length>1&&!document.getElementById('partyReady').disabled);await A.tap('#partyReady');await phase(A,'live');
 // The computer player stays out of it; the referee puts things where the test needs them.
 await A.evaluate(()=>{const m=window.__match,r=m.room.server;m.crew.step=()=>{};window.R=r;window.lie=(kind,ahead,o={})=>{const {body,world}=window.__walk,p=world.layout;let best=null;for(const s of r.spots){const d=Math.hypot(s.x-body.x,s.z-body.z);if(ahead?d>1.5&&d<4&&m.arena.sight.clear([body.x,1.6,body.z],[s.x,.8,s.z]):d>4)best=s}best??=r.spots[0];const t=performance.now()-r.start;r.powers=[{n:1,kind,x:best.x,z:best.z,at:t+(o.wait??0),until:o.long?t+o.long:null}];r.tell('state',r.state());return best};window.turn=(s)=>{const b=window.__walk.body;b.yaw=Math.atan2(-(s.x-b.x),-(s.z-b.z));b.pitch=-.32};window.go=s=>{const v=r.seats[0];r.put(v,{x:s.x,z:s.z,yaw:window.__walk.body.yaw})}});
 for(const kind of ['health','double','shield','fast']){
  await A.evaluate(kind=>{const v=R.seats[0];v.health=40;v.boostUntil=0;window.S=lie(kind,true);turn(S)},kind);
  await wait(A,()=>window.__walk.arena.powers.items.size===1);await A.waitForTimeout(D?900:100);await pic(A,kind);
  await A.evaluate(()=>go(S));await wait(A,k=>k==='health'?document.getElementById('houseHealth').textContent==='90':!document.getElementById('houseBoost').hidden,kind);
  const said=await A.textContent('#houseNote');ok(said.length>3&&await A.evaluate(()=>window.__walk.arena.powers.items.size===0||[...window.__walk.arena.powers.items.values()].every(i=>i.gone)),kind+': '+said+' / '+await A.textContent('#houseBoost'));
  if(kind==='double'){await A.waitForTimeout(300);await pic(A,'boost')}
  if(kind==='fast')ok(await A.evaluate(()=>window.__walk.body.pace)===1.4,'faster on foot');
 }
 await A.evaluate(()=>{R.seats[0].boostUntil=0;window.S=lie('gold',false,{long:20000})});await wait(A,()=>/ארגז זהב/.test(document.getElementById('houseNews').textContent));await A.evaluate(()=>{turn(S);window.__walk.body.pitch=-.05});await A.waitForTimeout(D?900:200);await pic(A,'gold');
 ok(await A.evaluate(()=>[...window.__walk.arena.powers.items.values()][0].beacon.visible),'a golden crate, seen through the walls: '+await A.textContent('#houseNews'));
 if(D){await A.evaluate(()=>{const b=window.__walk.body,s=S;for(const [x,z] of [[1.3,0],[-1.3,0],[0,1.3],[0,-1.3]])if(b.fits(s.x+x,s.z+z)&&window.__match.arena.sight.clear([s.x+x,1.6,s.z+z],[s.x,.8,s.z])){const v=R.seats[0];R.put(v,{x:s.x+x,z:s.z+z,yaw:0});setTimeout(()=>turn(s),400);break}});await A.waitForTimeout(1100);await pic(A,'crate')}
 await A.evaluate(()=>{const v=R.seats[0];v.health=20;go(S)});await wait(A,()=>document.getElementById('houseHealth').textContent==='100');ok(/זהב/.test(await A.textContent('#houseBoost')),'it heals and strengthens');
 await A.evaluate(()=>{const t=performance.now()-R.start;R.seats[0].boostUntil=0;R.powers=[{n:11,kind:'dark',x:null,z:null,at:t,until:t+8000}];R.tell('state',R.state())});await wait(A,()=>window.__walk.world.dim===.3);await A.evaluate(()=>{const w=window.__walk,{body,world}=w,{rooms,start}=world.layout;const v=R.seats[0];R.powers.push({n:1,kind:'shield',x:start.x-1,z:start.z-1.6,at:0,until:null});R.put(v,{x:start.x,z:start.z,yaw:start.yaw});R.tell('state',R.state())});await A.waitForTimeout(D?900:100);await pic(A,'dark');ok(await A.evaluate(()=>document.getElementById('house').classList.contains('dark')),'the power is cut: '+await A.textContent('#houseNews'));
 await wait(A,()=>window.__walk.world.dim===1);ok(true,'and comes back');
 await A.evaluate(()=>{R.end=performance.now()+29000;R.tell('state',R.state())});await wait(A,()=>document.getElementById('house').classList.contains('rush'));await pic(A,'rush');ok(/כפול/.test(await A.textContent('#houseBig')),'the last half minute counts double');
 await A.evaluate(()=>{R.end=performance.now()+300});await phase(A,'over');ok(await A.evaluate(()=>!(window.__walk?.arena?.powers.items.size)&&!document.getElementById('house').classList.contains('rush')&&(window.__walk?.world?.dim??1)===1&&(window.__walk?.body?.pace??1)===1),'nothing is left over after the round');
 await A.context().close();
 }
 if(part!=='solo'){
 const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();
 const A=await open('Alma',BASE+'#h=900');await wait(A,()=>window.__walk?.body);await A.tap('#housePlay');await wait(A,()=>document.getElementById('partyCode').textContent.length===4);const code=await A.textContent('#partyCode');
 const B=await open('Bar',BASE+'#r='+code);await B.tap('#join');for(const p of [A,B])await wait(p,()=>window.__walk?.arena?.guests.size===1&&window.__walk.arena.everyoneHere&&!document.getElementById('partyReady').disabled);for(const p of [A,B])await p.tap('#partyReady');await Promise.all([A,B].map(p=>phase(p,'live')));
 const a=(await db.query("select id from game.players where room=$1 and name='Alma'",[code])).rows[0].id;
 const lying=(await db.query('select powers from game.rooms where code=$1',[code])).rows[0].powers;ok(lying.length===5,'the server lays out three powers and two events');
 for(const p of [A,B])await wait(p,()=>window.__walk.arena.powers.items.size===3);ok(true,'both phones show the three');
 const w=lying.find(p=>p.n<9&&p.kind!=='health');await db.query('select game.put($1,$2,$3,0)',[a,w.x,w.z]);
 await wait(A,()=>!document.getElementById('houseBoost').hidden);ok(true,'walking there is enough: '+await A.textContent('#houseBoost'));await wait(B,()=>window.__walk.arena.powers.items.size===2);ok(await B.evaluate(id=>window.__walk.arena.guests.get(id).aura>0,a),'the friend sees it gone, and who shines');
 const s=(await db.query('select boost,boost_until>now() on_ from game.players where id=$1',[a])).rows[0];ok(s.boost===w.kind&&s.on_,'the server knows');await db.end();
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,500));await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

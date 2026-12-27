// Two phones fight in a random house: they meet by a link, see each other move, shoot, fall, return, and play again in another house.
// PART=fight or PART=end runs half of it.
// ROUTE=server tells the browsers not to talk directly, as in separate homes. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const D=process.env.CAMS,BASE=process.env.BASE??'http://localhost:4180/',far=process.env.ROUTE==='server',part=process.env.PART;
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();
 const b=await chromium.launch({args:['--disable-features=WebRtcHideLocalIpsWithMdns']});const err=[];
 const open=async(name,url)=>{const x=await b.newContext({viewport:{width:240,height:420},hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
  p.on('pageerror',e=>err.push(name+' '+e.message));p.on('console',m=>m.type()==='error'&&err.push(name+' '+m.text()));
  await p.addInitScript(([n,far])=>{window.__house=1;localStorage.setItem('house-titans-name',n);if(far)delete window.RTCPeerConnection},[name,far]);await p.goto(url);return p};
 const W=90000,wait=(p,f,a)=>p.waitForFunction(f,a,{timeout:W,polling:50});const both=f=>Promise.all([A,B].map(f));
 let A=await open('Alma',BASE+'#h=900'),B;await wait(A,()=>window.__walk?.body);await A.tap('#housePlay');await wait(A,()=>document.getElementById('partyCode').textContent.length===4);
 const code=await A.textContent('#partyCode');ok(await A.isHidden('#partyReady'),'one player waits for friends');
 B=await open('Bar',BASE+'#r='+code);await B.tap('#join');
 await both(p=>wait(p,()=>window.__walk?.arena?.guests.size===1&&window.__walk.arena.everyoneHere));
 ok(await B.evaluate(()=>window.__walk.world.layout.no)===900,'the invitation opens the same house, and both see a person');
 const id=async n=>(await db.query('select id from game.players where room=$1 and name=$2',[code,n])).rows[0].id;const ia=await id('Alma'),ib=await id('Bar');
 const see=p=>p.evaluate(()=>{const t=[...window.__walk.arena.link.tracks.values()][0];return t?.known?t.read(performance.now()):null});const at=p=>p.evaluate(()=>{const{x,z,yaw}=window.__walk.body;return{x,z,yaw}});
 if(!far){await both(p=>wait(p,()=>/1\/1 direct/.test(window.__match.stats)));ok(true,'the phones talk directly')}
 await B.evaluate(()=>{const w=window.__walk;let t=0;const k=setInterval(()=>{w.body.move(.05,0,1);if(++t>14)clearInterval(k)},50)});await B.waitForTimeout(2600);
 const gap=async()=>{const [s,r]=await Promise.all([see(A),at(B)]);return Math.hypot(s.x-r.x,s.z-r.z)};let near=9;for(let i=0;i<20&&(near=await gap())>.03;i++)await B.waitForTimeout(250);ok(near<=.03,'a friend is seen where they stand '+near.toFixed(3));
 await both(async p=>{await p.waitForFunction(()=>!document.getElementById('partyReady').disabled);await p.tap('#partyReady')});
 await both(p=>wait(p,()=>document.getElementById('house').dataset.phase==='count'));ok(await A.evaluate(()=>window.__walk.frozen),'nobody moves during the countdown');
 await both(p=>wait(p,()=>document.getElementById('house').dataset.phase==='live'));ok(await A.isVisible('#houseFire')&&await A.isVisible('#houseLife'),'the fight begins');
 // Nothing lies about here: tests/powers.cjs has that.
 await db.query(`update game.rooms set powers='[]' where code=$1`,[code]);
 if(part!=='end'){
 // Places are chosen by the wall computation of the game itself.
 const place=async(same,d0,d1)=>{const [q,r]=await A.evaluate(([same,d0,d1])=>{const w=window.__walk,l=w.world.layout,s=w.arena.sight;for(;;){const R=()=>{const a=l.rooms[Math.random()*l.rooms.length|0].area;return[a[0]+Math.random()*(a[1]-a[0]),a[2]+Math.random()*(a[3]-a[2])]};const q=R(),r=R(),d=Math.hypot(q[0]-r[0],q[1]-r[1]);if(d<d0||d>d1||!w.body.fits(...q)||!w.body.fits(...r))continue;const c=[1.2,.9,1.5].map(y=>s.clear([q[0],1.6,q[1]],[r[0],y,r[1]]));if(same?c.every(Boolean):!c.some(Boolean))return[q,r]}},[same,d0,d1]);
  await db.query('select game.put($1,$2,$3,0)',[ia,...q]);await db.query('select game.put($1,$2,$3,0)',[ib,...r]);
  for(const [p,v] of [[A,q],[B,r]])await wait(p,v=>Math.hypot(window.__walk.body.x-v[0],window.__walk.body.z-v[1])<.01,v);await A.waitForTimeout(700);
  const yaw=Math.atan2(-(r[0]-q[0]),-(r[1]-q[1]));await A.evaluate(([y,p])=>{const b=window.__walk.body;b.yaw=y;b.pitch=p},[yaw,-Math.atan2(.45,Math.hypot(q[0]-r[0],q[1]-r[1]))]);await B.evaluate(y=>window.__walk.body.yaw=y,yaw+Math.PI);await A.waitForTimeout(300)};
 const hp=async i=>(await db.query('select health,elims,hits from game.players where id=$1',[i])).rows[0];
 await place(false,1,4);ok(!await A.evaluate(()=>window.__walk.arena.onTarget),'no target through a wall');
 const press=async(p,ms)=>{await p.evaluate(()=>window.__walk.trigger=true);await p.waitForTimeout(ms);await p.evaluate(()=>window.__walk.trigger=false)};
 await press(A,700);await A.waitForTimeout(400);ok((await hp(ib)).health===100,'a shot at a wall hurts nobody');
 await place(true,1.6,3);await wait(A,()=>window.__walk.arena.onTarget);ok(await A.evaluate(()=>document.getElementById('houseAim').classList.contains('on')),'the crosshair shows a rival');
 await B.evaluate(()=>{const a=window.__walk.arena;const f=a.shot.bind(a);window.__heard=0;a.shot=(...v)=>{window.__heard++;f(...v)}});
 // The real button, held down.
 const cdp=await A.context().newCDPSession(A);const box=await A.locator('#houseFire').boundingBox();const pt=[{x:box.x+box.width/2,y:box.y+box.height/2,id:3}];
 await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:pt});await wait(B,()=>Number(document.getElementById('houseHealth').textContent)<100);
 if(D){await A.screenshot({path:D+'/f_shoot.png'});await B.screenshot({path:D+'/f_hurt.png'})}
 await wait(B,()=>document.getElementById('house').classList.contains('out'));const was=await at(B);await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
 const h=await hp(ia);ok(h.elims===1&&h.hits===5,'holding the button: five hits take a rival out '+JSON.stringify(h));ok(await B.isVisible('#houseOut')&&await B.isHidden('#houseFire')&&await B.evaluate(()=>window.__walk.frozen&&window.__walk.down),'the one who is out lies on the floor and waits');
 ok(await B.evaluate(()=>window.__heard)>=3,'the rival sees the shots');await wait(A,()=>/Bar/.test(document.getElementById('houseFeed').textContent)&&[...window.__walk.arena.guests.values()][0].out);ok(true,'everyone hears who was taken out, and sees them fall');
 if(D){await A.waitForTimeout(900);await A.screenshot({path:D+'/f_fell.png'});await B.screenshot({path:D+'/f_out.png'})}
 const safe=await(await wait(B,()=>!document.getElementById('house').classList.contains('out')&&{safe:document.getElementById('houseSafe').offsetParent!==null&&/\d/.test(document.getElementById('houseSafe').textContent)})).jsonValue();const now=await at(B);ok(Math.hypot(was.x-now.x,was.z-now.z)>.5,'they return somewhere else '+Math.hypot(was.x-now.x,was.z-now.z).toFixed(1)+' m away');ok(safe.safe,'and are protected for a moment');
 }else await db.query('update game.players set elims=1,hits=5,shots=6 where id=$1',[ia]);
 if(part!=='fight'){
 await db.query(`update game.rooms set ends_at=clock_timestamp()+interval '1 second' where code=$1`,[code]);
 await both(p=>wait(p,()=>document.getElementById('house').dataset.phase==='over'));ok(/ניצחון|ניצח/.test(await A.textContent('#endTitle'))&&await B.evaluate(()=>document.getElementById('houseEnd').className)==='lose','both see the result: '+await A.textContent('#endTitle')+' / '+await B.textContent('#endTitle'));
 ok(await A.textContent('#endHead')==='המאזן שלך מול Bar10'&&/01$/.test(await B.textContent('#endHead')),'each phone keeps the record of the rivalry: '+await A.textContent('#endHead'));ok(/נקמה/.test(await B.textContent('#endReady'))||/%/.test(await B.textContent('#endReady')),'the loser is offered revenge');
 if(D)await A.screenshot({path:D+'/f_end.png'});
 await both(p=>wait(p,()=>window.__walk?.body&&window.__walk.world.layout.no!==900&&!document.getElementById('endReady').disabled));const no=await A.evaluate(()=>window.__walk.world.layout.no);ok(no===await B.evaluate(()=>window.__walk.world.layout.no),'the next house is ready for both: '+no);
 await both(p=>p.tap('#endReady'));await both(p=>wait(p,()=>document.getElementById('house').dataset.phase==='live'));ok(await A.evaluate(()=>window.__walk.arena.guests.size===1&&window.__walk.arena.everyoneHere),'another round begins there');
 await B.tap('#houseExit');await wait(A,()=>window.__walk.arena.guests.size===0);ok(await B.isVisible('#home'),'leaving works, and the friend disappears');
 }
 ok(!err.length,'no errors '+err.join(' | ').slice(0,500));await b.close();await db.end()})().catch(e=>{console.log('FAIL',e.message.slice(0,400));process.exit(1)});

// The hunt in a random house: choosing a weapon and a way to play, the Titan's armour, sides, falling hunters, the announcer and the last blow.
// One browser; two friends are played by this script. Needs DATABASE_URL and tests/server.mjs.
const {chromium}=require('playwright');const {randomUUID}=require('crypto');const BASE=process.env.BASE??'http://localhost:4180/';
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const {Client}=await import('pg');const db=new Client(process.env.DATABASE_URL);await db.connect();const b=await chromium.launch();const err=[];
 const x=await b.newContext({viewport:{width:240,height:420},hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();
 p.on('pageerror',e=>err.push(e.message));p.on('console',m=>m.type()==='error'&&err.push(m.text()));
 await p.addInitScript(()=>{window.__house=1;localStorage.setItem('house-titans-name','Alma')});await p.goto(BASE+'#h=900');
 const wait=(f,a)=>p.waitForFunction(f,a,{timeout:60000,polling:50});
 await wait(()=>window.__walk?.body);await p.tap('#housePlay');await wait(()=>document.getElementById('partyCode').textContent.length===4);const code=await p.textContent('#partyCode');
 // Keeps every announcement, however short.
 await p.evaluate(()=>{window.__said=[];new MutationObserver(()=>{const t=document.getElementById('caption').textContent;if(t)window.__said.push(t)}).observe(document.getElementById('caption'),{childList:true,characterData:true,subtree:true})});
 const said=t=>wait(t=>window.__said.some(s=>s.includes(t)),t).then(()=>true,()=>false);
 const rpc=async(f,a)=>{const r=await fetch(BASE+'rest/v1/rpc/'+f,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(a)});const j=await r.json();if(!r.ok)throw Error(f+' '+JSON.stringify(j));return j};
 const join=async n=>{const s=await rpc('join_room',{p_code:code,p_name:n,p_tag:randomUUID()});return{id:s.player,auth:{p_player:s.player,p_secret:s.secret},n:0}};
 const D=await join('Dana'),N=await join('Noam');await rpc('set_weapon',{...N.auth,p_weapon:'rail'});
 // The friends stand where the database puts them, and keep reporting it.
 const beat=setInterval(()=>{for(const f of [D,N])db.query('update game.players set last_seen=now() where id=$1',[f.id]).catch(()=>{})},3000);
 for(const f of [D,N])await rpc('house_move',{...f.auth,p_n:1,p_jump:1,p_x:1,p_z:-1,p_yaw:0,p_pitch:0});
 await wait(()=>window.__walk?.arena?.guests.size===2&&window.__walk.arena.everyoneHere);
 const guest=(id,k)=>p.evaluate(([id,k])=>window.__walk.arena.guests.get(id)[k],[id,k]);
 await wait(id=>window.__walk.arena.guests.get(id).weapon==='rail',N.id);ok(await guest(D.id,'weapon')==='pulse','friends hold the weapons they chose');
 ok(await p.isVisible('#partyGame'),'three friends may choose how to play');await p.tap('#partyGame');await p.tap('#game_free');await wait(()=>/לעצמו/.test(document.getElementById('partyGame').textContent));ok(/כל אחד לעצמו/.test(await p.textContent('#partyGame')),'everyone for themselves');
 await p.tap('#partyGame');await p.tap('#game_hunt');await wait(()=>/ציד/.test(document.getElementById('partyGame').textContent));ok(/מי שנופל/.test(await p.textContent('#partyGame')),'or a Titan Hunt');
 await p.tap('#partyWeapon');await p.tap('#picker button[value=rail]');ok(/2 .*1.5/.test(await p.textContent('#weaponSheet .fine')),'the sheet tells what the weapon does');await p.tap('#take');
 const mine=async()=>(await db.query('select * from game.players where room=$1 and name=$2',[code,'Alma'])).rows[0];
 for(let i=0;i<40&&(await mine()).weapon!=='rail';i++)await p.waitForTimeout(100);ok((await mine()).weapon==='rail'&&await p.evaluate(()=>window.__walk.held)==='rail','the chosen weapon is in hand, and the server knows');
 const begin=async titan=>{for(const f of [D,N])await rpc('set_ready',{...f.auth,p_ready:true});await wait(()=>!document.querySelector('#partyReady:not([disabled]),#endReady:not([disabled])')?.closest('[hidden]'));
  await wait(()=>{const h=document.getElementById('house').dataset.phase;const b=document.getElementById(h==='over'?'endReady':'partyReady');return !b.disabled});await p.tap(await p.isVisible('#endReady')?'#endReady':'#partyReady');await wait(()=>document.getElementById('house').dataset.phase==='count');
  await db.query(`select game.cast_role(id,case when id=$1 then 'titan' else 'hunter' end,3) from game.players where room=$2`,[titan,code]);await db.query('select game.arm(id) from game.players where room=$1',[code]);await p.evaluate(()=>window.__match.room.sync());
  await wait(()=>window.__match.me.role!=='duelist'&&window.__walk.arena.guests.size===2)};
 const go=async()=>{await db.query(`update game.rooms set starts_at=clock_timestamp()-interval '1 ms',ends_at=clock_timestamp()+interval '3 minutes',powers='[]' where code=$1`,[code]);await p.evaluate(()=>window.__match.room.sync());await wait(()=>document.getElementById('house').dataset.phase==='live')};
 // Stands this phone and one friend face to face.
 const face=async f=>{const [q,r]=await p.evaluate(()=>{const w=window.__walk,l=w.world.layout,s=w.arena.sight;for(;;){const R=()=>{const a=l.rooms[Math.random()*4|0].area;return[a[0]+Math.random()*(a[1]-a[0]),a[2]+Math.random()*(a[3]-a[2])]};const q=R(),r=R(),d=Math.hypot(q[0]-r[0],q[1]-r[1]);if(d<1.6||d>3||!w.body.fits(...q)||!w.body.fits(...r))continue;if([1.2,.9,1.5].every(y=>s.clear([q[0],1.6,q[1]],[r[0],y,r[1]])))return[q,r]}});
  const me=(await mine()).id;await db.query('select game.put($1,$2,$3,0)',[me,...q]);await db.query('select game.put($1,$2,$3,0)',[f.id,...r]);await wait(v=>Math.hypot(window.__walk.body.x-v[0],window.__walk.body.z-v[1])<.01,q);
  await wait(([id,r])=>{const a=window.__walk.arena.guests.get(id)?.at;return a&&Math.hypot(a.x-r[0],a.z-r[1])<.05},[f.id,r]);await p.evaluate(([y,k])=>{const b=window.__walk.body;b.yaw=y;b.pitch=k},[Math.atan2(-(r[0]-q[0]),-(r[1]-q[1])),-Math.atan2(.45,Math.hypot(q[0]-r[0],q[1]-r[1]))]);await p.waitForTimeout(500)};
 const press=async f=>{await p.evaluate(()=>window.__walk.trigger=true);await f().finally(()=>p.evaluate(()=>window.__walk.trigger=false).catch(()=>{}))};

 await begin(D.id);ok(await p.isVisible('#houseRole')&&/Dana/.test(await p.textContent('#houseRoleTitle')),'everyone learns who the Titan is');
 await wait(id=>{const g=window.__walk.arena.guests.get(id);return g.wear==='titan'&&g.weapon==='siege'&&g.person.gear.length>=12},D.id);ok(true,'the Titan wears its armour and holds its cannon');
 await go();ok(await said('הציד מתחיל'),'the announcer opens the hunt');ok(/400/.test(await p.textContent('#houseTitanHealth')),'the health of the Titan is on screen');
 await face(N);ok(!await p.evaluate(()=>window.__walk.arena.onTarget),'a fellow hunter is no target');
 await face(D);await wait(()=>window.__walk.arena.onTarget);await press(()=>wait(()=>document.getElementById('houseTitanHealth').textContent==='370'));ok(true,'a hit with the rail rifle takes 30 from the Titan');
 await db.query('update game.players set health=30 where id=$1',[D.id]);await press(()=>wait(()=>window.__match.watching));ok(await said('הטיטאן הושמד')&&await p.evaluate(()=>window.__walk.world.layout.no)===900,'the last blow is seen before the results');
 await wait(()=>document.getElementById('house').dataset.phase==='over');ok(await p.evaluate(()=>document.getElementById('houseEnd').className)==='win'&&/Dana/.test(await p.textContent('#endWho')),'the hunters win: '+await p.textContent('#endWho'));
 await wait(()=>window.__walk?.arena?.guests.size===2&&window.__walk.arena.everyoneHere&&window.__walk.world.layout.no!==900);
 for(const f of [D,N])await rpc('house_move',{...f.auth,p_n:2,p_jump:9,p_x:1,p_z:-1,p_yaw:0,p_pitch:0});

 await begin((await mine()).id);ok(await p.evaluate(()=>window.__walk.held)==='siege'&&/הטיטאן אצלך/.test(await p.textContent('#houseRoleTitle')),'this player is the Titan now, with the cannon');await go();
 await db.query('update game.players set health=30 where id=any($1)',[[D.id,N.id]]);await face(D);await wait(()=>window.__walk.arena.onTarget);await press(()=>wait(()=>/בצד הטיטאן/.test(document.getElementById('houseFeed').textContent)));ok(await said('נשאר צייד אחד'),'a hunter falls, and one remains');
 await db.query('update game.players set out_until=clock_timestamp() where id=$1',[D.id]);await p.evaluate(()=>window.__match.room.sync());await wait(id=>{const g=window.__walk.arena.guests.get(id);return g.ally&&g.wear==='minion'&&g.person.gear.length===3},D.id);ok(true,'the fallen hunter returns on this side, in its gear');
 await face(N);await wait(()=>window.__walk.arena.onTarget);await press(()=>wait(()=>window.__match.watching));await wait(()=>document.getElementById('house').dataset.phase==='over');ok(await p.evaluate(()=>document.getElementById('houseEnd').className)==='win','the Titan wins when the last hunter falls');
 clearInterval(beat);ok(!err.length,'no errors '+err.join(' | ').slice(0,400));await b.close();await db.end()})().catch(e=>{console.log('FAIL',e.message.slice(0,500));process.exit(1)});

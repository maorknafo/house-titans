// Random houses: they load, can be walked with one thumb, and nobody passes through walls or furniture.
const {chromium}=require('playwright');const D=process.env.CAMS;const BASE=process.env.BASE??'http://localhost:4180/';
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch(process.env.LIVE?{proxy:{server:process.env.HTTPS_PROXY}}:{});
 const x=await b.newContext({viewport:{width:390,height:700},hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();const err=[],out=[];
 p.on('pageerror',e=>err.push(e.message));p.on('console',m=>m.type()==='error'&&err.push(m.text()));p.on('request',r=>!r.url().startsWith(BASE)&&!/^(data|blob):/.test(r.url())&&out.push(r.url()));
 await p.addInitScript(()=>{window.__house=1});await p.goto(BASE);await p.waitForSelector('#boot.done',{state:'attached'});
 await p.goto('about:blank');await p.goto(BASE+'#h=900');await p.waitForFunction(()=>!document.getElementById('house').classList.contains('loading'),null,{timeout:80000});ok(true,'the house loads');
 ok(await p.isVisible('#houseHint'),'the controls are explained');
 const at=()=>p.evaluate(()=>{const {x,z,yaw,pitch}=window.__walk.body;return{x,z,yaw,pitch}});
 const cdp=await x.newCDPSession(p);const touch=(type,pts)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:pts});
 const a=await at();await touch('touchStart',[{x:90,y:560,id:1}]);await touch('touchMove',[{x:90,y:505,id:1}]);await p.waitForTimeout(900);
 await touch('touchStart',[{x:90,y:505,id:1},{x:300,y:400,id:2}]);for(let i=1;i<6;i++){await touch('touchMove',[{x:90,y:505,id:1},{x:300-i*14,y:400,id:2}]);await p.waitForTimeout(60)}
 const c=await at();await touch('touchEnd',[]);await p.waitForTimeout(1900); // Ten frames, also on a slow computer
 ok(Math.hypot(c.x-a.x,c.z-a.z)>.3,'left thumb walks');ok(c.yaw>a.yaw+.2,'right thumb looks around at the same time');
 const e1=await at();await p.waitForTimeout(500);const e2=await at();ok(Math.hypot(e1.x-e2.x,e1.z-e2.z)<.02,'letting go stops');
 // Many houses: every free spot of a grid, spreading out from the start.
 const many=await p.evaluate(()=>{const w=window.__walk,rules=w.world.rules,Body=w.body.constructor,S=.09;let leak=0,cut=0,small=0,bad='';const kinds=new Set(),times={},plans=new Set();
  for(let no=1;no<=240;no++){const l=window.__design(no*41,rules);if(JSON.stringify(l)!==JSON.stringify(window.__design(no*41,rules)))bad='not the same twice';l.rooms.forEach(r=>kinds.add(r.name));times[l.time]=1;plans.add(l.time+l.rooms.map(r=>r.name+r.flipX));
   const b=new Body(l);if(!b.fits(b.x,b.z))bad='start '+l.no;const seen=new Set(),q=[[0,0]],rooms=new Set();
   while(q.length){const [i,j]=q.pop(),X=b.x+i*S,Z=b.z+j*S,k=i*1000+j;if(seen.has(k)||!b.fits(X,Z))continue;seen.add(k);const n=l.rooms.findIndex(({area:[a,c,d,e]})=>X>=a&&X<=c&&Z>=d&&Z<=e);if(n>=0)rooms.add(n);else if(!l.doors.some(({area:[a,c,d,e]})=>X>=a-.01&&X<=c+.01&&Z>=d-.01&&Z<=e+.01))leak++;if(seen.size>30000){leak=9999;break}q.push([i+1,j],[i-1,j],[i,j+1],[i,j-1])}
   if(rooms.size!==5){cut++;bad||='rooms '+l.no}if(seen.size*S*S<30){small++}}
  return{leak,cut,small,bad,kinds:kinds.size,times:Object.keys(times).length,plans:plans.size}});
 ok(!many.leak&&!many.cut&&!many.small&&!many.bad,'240 houses: every room can be reached, no way out, the same number gives the same house '+JSON.stringify(many));ok(many.kinds===22&&many.times===4&&many.plans>225,'houses differ in rooms and in the hour of the day');
 const r=await p.evaluate(()=>{const b=window.__walk.body;let bad=0;const rnd=(n=>()=>(n=(n*16807)%2147483647)/2147483647)(7);const o={x:b.x,z:b.z};let far=0;for(let t=0;t<40000;t++){if(t%40===0)b.yaw=rnd()*6.3;b.move(.05,rnd()*.4-.2,1);if(!b.fits(b.x,b.z))bad++;far=Math.max(far,Math.hypot(b.x-o.x,b.z-o.z))}return{bad,far:Math.round(far)}});
 ok(r.bad===0&&r.far>4,'half an hour of random walking never enters a wall or furniture '+JSON.stringify(r));
 // Rooms that are left out must not be missed: compare with a picture of everything.
 const hid=await p.evaluate(()=>{const w=window.__walk,W=w.world,b=w.body,R=w.renderer,gl=R.getContext();w.pause();const n=gl.drawingBufferWidth*gl.drawingBufferHeight*4;let worst=0,rooms=0;const rnd=(n=>()=>(n=(n*16807)%2147483647)/2147483647)(11);
  const shot=()=>{R.clear();R.render(W.scene,w.camera);const a=new Uint8Array(n);gl.readPixels(0,0,gl.drawingBufferWidth,gl.drawingBufferHeight,gl.RGBA,gl.UNSIGNED_BYTE,a);return a};
  for(let i=0;i<7;i++){for(let t=0;t<900;t++){if(t%40===0)b.yaw=rnd()*6.3;b.move(.05,0,1)}b.yaw=rnd()*6.3;b.pitch=rnd()*.6-.3;w.place(0);W.look(w.camera);rooms+=W.seen;const a=shot();W.scene.children.forEach(c=>c.visible=true);const c=shot();let d=0;for(let k=0;k<n;k+=4)if(Math.abs(a[k]-c[k])+Math.abs(a[k+1]-c[k+1])>24)d++;worst=Math.max(worst,d/(n/4))}w.play();return{worst,rooms:rooms/7}});
 ok(hid.worst<.0005,'nothing is missing when hidden rooms are not drawn '+JSON.stringify(hid));
 const g=await p.evaluate(()=>{const w=window.__walk,s=w.world.layout.start;Object.assign(w.body,s,{pitch:-.08});return new Promise(r=>setTimeout(()=>r(w.stats),900))});console.log('stats',g);
 if(D)await p.screenshot({path:`${D}/h_port.png`});
 await p.tap('#houseExit');await p.waitForSelector('#home:not([hidden])');ok(await p.evaluate(()=>!document.querySelector('#house canvas')),'leaving frees the graphics memory');
 const ready=()=>p.waitForFunction(()=>window.__walk?.body&&!document.getElementById('house').classList.contains('loading'),null,{timeout:60000});const no=()=>p.evaluate(()=>window.__walk.world.layout.no);
 await p.evaluate(()=>{location.hash='h=4821'});await p.waitForTimeout(300);await ready();ok(await no()===4821&&/4821/.test(await p.textContent('#houseShare')),'a link opens the house of a friend');
 await p.evaluate(()=>{window.__walk=null});await p.tap('#houseNext');await p.waitForTimeout(300);await ready();ok(await no()!==4821,'another house can be opened from inside: '+await no());
 ok(!err.length,'no errors '+err.join('|').slice(0,300));ok(out.every(u=>/supabase/.test(u)),'nothing comes from other sites '+out.slice(0,2));
 await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,300));process.exit(1)});

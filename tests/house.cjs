// The sample house: loads, can be walked with one thumb, and nobody passes through walls or furniture.
const {chromium}=require('playwright');const D=process.env.CAMS;const BASE=process.env.BASE??'http://localhost:4180/';
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch(process.env.LIVE?{proxy:{server:process.env.HTTPS_PROXY}}:{});
 const x=await b.newContext({viewport:{width:390,height:700},hasTouch:true,isMobile:true,locale:'he-IL',reducedMotion:'reduce'});const p=await x.newPage();const err=[],out=[];
 p.on('pageerror',e=>err.push(e.message));p.on('console',m=>m.type()==='error'&&err.push(m.text()));p.on('request',r=>!r.url().startsWith(BASE)&&!/^(data|blob):/.test(r.url())&&out.push(r.url()));
 await p.addInitScript(()=>{window.__house=1});await p.goto(BASE);await p.waitForSelector('#boot.done',{state:'attached'});
 await p.tap('#openHouse');await p.waitForFunction(()=>!document.getElementById('house').classList.contains('loading'),null,{timeout:80000});ok(true,'the house loads');
 ok(await p.isVisible('#houseHint'),'the controls are explained');
 const at=()=>p.evaluate(()=>{const {x,z,yaw,pitch}=window.__walk.body;return{x,z,yaw,pitch}});
 const cdp=await x.newCDPSession(p);const touch=(type,pts)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:pts});
 const a=await at();await touch('touchStart',[{x:90,y:560,id:1}]);await touch('touchMove',[{x:90,y:505,id:1}]);await p.waitForTimeout(900);
 await touch('touchStart',[{x:90,y:505,id:1},{x:300,y:400,id:2}]);for(let i=1;i<6;i++){await touch('touchMove',[{x:90,y:505,id:1},{x:300-i*14,y:400,id:2}]);await p.waitForTimeout(60)}
 const c=await at();await touch('touchEnd',[]);await p.waitForTimeout(700);ok(Math.hypot(c.x-a.x,c.z-a.z)>.3,'left thumb walks');ok(c.yaw>a.yaw+.2,'right thumb looks around at the same time');
 const e1=await at();await p.waitForTimeout(500);const e2=await at();ok(Math.hypot(e1.x-e2.x,e1.z-e2.z)<.02,'letting go stops');
 // Every free spot of a fine grid, spreading out from the start.
 const r=await p.evaluate(()=>{const w=window.__walk,b=w.body,S=.05,plan=w.world.plan,k=(i,j)=>i+','+j;const seen=new Set(),q=[[110,-82]];const rooms=new Set();let leak=0;
  while(q.length){const [i,j]=q.pop(),X=i*S,Z=j*S;if(seen.has(k(i,j))||!b.fits(X,Z))continue;seen.add(k(i,j));const n=plan.rooms.findIndex(([a,c,d,e])=>X>=a&&X<=c&&Z>=d&&Z<=e);const door=plan.doors.some(([a,c,d,e])=>X>=a-.01&&X<=c+.01&&Z>=d-.01&&Z<=e+.01);if(n<0&&!door)leak++;else if(n>=0)rooms.add(n);if(seen.size>90000)return{leak:9999};q.push([i+1,j],[i-1,j],[i,j+1],[i,j-1])}
  let bad=0;const rnd=(n=>()=>(n=(n*16807)%2147483647)/2147483647)(7);
  const o={x:b.x,z:b.z};let far=0;for(let t=0;t<40000;t++){if(t%40===0){b.yaw=rnd()*6.3;}b.move(.05,rnd()*.4-.2,1);if(!b.fits(b.x,b.z))bad++;far=Math.max(far,Math.hypot(b.x-o.x,b.z-o.z))}
  return{leak,rooms:rooms.size,area:Math.round(seen.size*S*S),bad,far:Math.round(far)}});
 ok(r.leak===0&&r.rooms===3,'all three rooms can be reached and there is no way out: '+JSON.stringify(r));ok(r.bad===0&&r.far>4,'half an hour of random walking never enters a wall or furniture');
 const g=await p.evaluate(()=>{const w=window.__walk;Object.assign(w.body,{x:5.5,z:-4.1,yaw:2.12,pitch:-.08});return new Promise(r=>setTimeout(()=>r(w.stats),900))});console.log('stats',g);
 if(D)await p.screenshot({path:`${D}/h_port.png`});
 await p.tap('#houseExit');await p.waitForSelector('#home:not([hidden])');ok(await p.evaluate(()=>!document.querySelector('#house canvas')),'leaving frees the graphics memory');
 await p.waitForTimeout(500);await p.tap('#openHouse');await p.waitForFunction(()=>!document.getElementById('house').classList.contains('loading'),null,{timeout:60000});ok(true,'can be opened again');
 ok(!err.length,'no errors '+err.join('|').slice(0,300));ok(out.every(u=>/supabase/.test(u)),'nothing comes from other sites '+out.slice(0,2));
 await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,300));process.exit(1)});

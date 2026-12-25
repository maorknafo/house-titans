const {chromium}=require('playwright');// Stations, blackout and lava in a duel of two browsers with simulated cameras. On a local database the
// random plan is replaced; with LIVE=1 the first station of the real plan is scanned. CAMS holds red.png, none.png and st1.png to st3.png (a room with a printed station).
const fs=require('fs');const {Client}=require('pg');
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const LIVE=process.env.LIVE;const db=LIVE?null:new Client({connectionString:process.env.DATABASE_URL});await db?.connect();
 const pics=Object.fromEntries(['red','none','st1','st2','st3'].map(n=>[n,'data:image/png;base64,'+fs.readFileSync(`${D}/${n}.png`,'base64')]));
 const mk=async(tag,viewport)=>{const b=await chromium.launch({...(LIVE?{proxy:{server:process.env.HTTPS_PROXY}}:{}),args:['--autoplay-policy=no-user-gesture-required']});const p=await(await b.newContext({locale:'he-IL',viewport,hasTouch:true,isMobile:true})).newPage();
  await p.addInitScript(pics=>{if(!location.href.startsWith('http'))return;const c=document.createElement('canvas');c.width=720;c.height=1280;const g=c.getContext('2d');const im={};for(const n in pics)(im[n]=new Image).src=pics[n];
   window.cam='red';let k=0;setInterval(()=>{if(im[window.cam].complete){g.drawImage(im[window.cam],0,0);g.fillStyle=k++%2?'#000':'#010101';g.fillRect(0,0,2,2)}},66);navigator.mediaDevices.getUserMedia=async()=>c.captureStream(15)},pics);
  p.b=b;p.log=[];p.see=n=>p.evaluate(n=>{window.cam=n},n);p.shot=n=>p.screenshot({path:`${D}/s_${n}.png`});p.t=s=>p.textContent(s);
  p.big=re=>p.waitForFunction(r=>new RegExp(r).test(document.getElementById('big').textContent),re,{timeout:6000,polling:40});
  p.on('console',m=>/error|warn/i.test(m.type())&&!/GL Driver/.test(m.text())&&p.log.push(tag+' '+m.text().slice(0,250)));p.on('pageerror',e=>p.log.push(tag+' PAGEERR '+e.stack));return p};
 const [a,b]=await Promise.all([mk('A',{width:390,height:844}),mk('B',{width:360,height:640})]);
 try{
 await a.goto(BASE);await a.waitForTimeout(3600);await a.fill('#name','דנה');await a.tap('#play');await a.waitForSelector('#lobby:not([hidden])');const code=await a.t('#roomCode');
 await a.tap('#openStations');await a.tap('#stationCount button:nth-child(3)');await a.waitForFunction(()=>document.querySelectorAll('#stationRooms li').length===3,null,{timeout:4000});
 await a.selectOption('#stationRooms li:nth-child(3) select','hall');await a.waitForFunction(()=>/hall$/.test(document.getElementById('printLink').href),null,{timeout:4000});await a.waitForTimeout(500);await a.shot('sheet');ok(true,'stations chosen in the lobby');await a.tap('#stationSheet .shut');
 await b.goto(BASE+'#r='+code);await b.fill('#joinName','יואב');await b.tap('#join');await b.waitForSelector('#lobby:not([hidden])');ok(/3/.test(await b.t('#openStations')),'the friend sees the stations');await b.shot('lobby_small');
 await Promise.all([a,b].map(async p=>{await p.tap('#start');if(await p.isVisible('#allow'))await p.tap('#allow');await p.waitForSelector('#lockOn:not([disabled])',{timeout:60000});await p.tap('#lockOn');await p.waitForSelector('#ready:not([hidden])',{timeout:15000});await p.tap('#ready')}));
 await a.waitForFunction(()=>document.getElementById('big').textContent==='קרב!',null,{timeout:15000,polling:50});
 if(LIVE){
  await Promise.all([a.see('none'),b.see('none')]);await a.waitForSelector('#task:not([hidden])',{timeout:25000});const n=(await a.t('#taskTitle')).match(/\d/)[0];ok(await b.isVisible('#task')&&(await b.t('#taskTitle')).includes(n),'both phones see the same open station: '+n);
  await a.see('st'+n);await a.waitForSelector('#reticle.charged',{timeout:8000});ok(true,'the scan is accepted by the real server');await b.waitForSelector('#task[hidden]',{state:'attached',timeout:5000});ok(true,'and closes the station for the friend');throw 0}
 // Phones keep the plan they were given at the start, so hand out a new one and make them ask again.
 const plan=async(beacons,event,from)=>{const ms=Number((await db.query('select game.elapsed(starts_at) ms from game.rooms where code=$1',[code])).rows[0].ms);
  await db.query('update game.rooms set beacons=$2,event=$3,event_at=$4,lava_done=false where code=$1',[code,JSON.stringify(beacons.map(x=>({by:null,...x,at:ms+x.at,until:ms+x.until}))),event,ms+from]);
  await Promise.all([a,b].map(p=>p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')))))};
 await Promise.all([a.see('none'),b.see('none')]);
 await plan([{station:2,prize:'charge',at:1200,until:18000}],'blackout',90000);
 await a.waitForSelector('#task.charge',{timeout:6000});ok(/מטבח/.test(await a.t('#taskTitle')),'the open station is named by its room');await a.waitForTimeout(500);await a.shot('open');await b.shot('open_small');
 await b.see('st1');await b.waitForTimeout(1500);ok(await b.isVisible('#task'),'another station does not count');
 const told=b.waitForFunction(()=>/נתפסה/.test(document.getElementById('lock').textContent),null,{timeout:9000,polling:30});told.catch(()=>{});await a.see('st2');await a.big('טעון');await a.shot('claim');await told;ok(true,'first to scan wins, the other phone is told');
 ok(!await b.isVisible('#task'),'a taken station closes on both phones');
 await a.see('red');await a.waitForTimeout(1300);await a.shot('charged');await a.touchscreen.tap(195,600);await b.waitForFunction(()=>document.getElementById('myHealth').textContent==='60',null,{timeout:5000});ok(true,'a charged hit takes 40');
 await b.see('none');await plan([{station:3,prize:'health',at:500,until:15000}],'blackout',90000);await b.waitForSelector('#task.health');await b.waitForTimeout(300);await b.see('st3');await b.waitForFunction(()=>document.getElementById('myHealth').textContent==='100',null,{timeout:6000});ok(true,'health station heals 40');
 await plan([],'blackout',800);await a.waitForSelector('#game.blackout',{timeout:5000});await a.waitForTimeout(900);await a.shot('dark_banner');await a.waitForTimeout(2600);await a.shot('dark');
 ok(!await a.$eval('#reticle',e=>e.classList.contains('on')),'blackout hides the tracking');await a.waitForTimeout(300);await a.touchscreen.tap(195,600);await b.waitForFunction(()=>document.getElementById('myHealth').textContent==='80',null,{timeout:5000});ok(true,'shots still count in the dark');
 await a.see('none');await plan([],'lava',800);await b.waitForSelector('#task.lava',{timeout:5000});ok(!await a.$eval('#game',e=>e.classList.contains('blackout')),'one event at a time');await b.waitForTimeout(900);await b.shot('lava_banner');await a.waitForTimeout(2600);await a.shot('lava');
 // B last stood at station 3, A at station 2.
 await b.see('st3');await b.waitForFunction(()=>/חדר אחר/.test(document.getElementById('lock').textContent),null,{timeout:5000,polling:30});ok(true,'the same room does not save you');
 await b.see('st1');await b.waitForSelector('#task.ground',{timeout:6000});await b.waitForTimeout(400);await b.shot('ground');ok(true,'another room does');
 await db.query('update game.rooms set event_at=event_at-13000 where code=$1',[code]);await a.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await b.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 await a.big('הלבה פגעה').catch(()=>{});await a.shot('burned');await a.waitForFunction(()=>document.getElementById('myHealth').textContent==='80',null,{timeout:12000});ok(await b.t('#myHealth')==='80','lava takes 20 from A and nothing from B');
 }catch(e){if(e!==0){console.log('FAIL',e.message.slice(0,400));process.exitCode=1;await a.shot('failA');await b.shot('failB')}}
 console.log(a.log,b.log);await db?.end();await a.b.close();await b.b.close();
})();

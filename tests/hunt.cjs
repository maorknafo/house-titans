const {chromium}=require('playwright');// Titan Hunt with three or four browsers and simulated cameras. CAMS holds one figure in red, blue,
// green and yellow shirts plus none.png; screenshots go there too. Local database: DATABASE_URL.
const fs=require('fs');
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';const PART=process.env.PART||'fight';const N=PART==='end'?3:4;// fight: roles and sides. end: both endings and the rematch.
const COL=['red','blue','green','yellow'];const NAMES=['דנה','יואב','נועה','עומר'];
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const pics=Object.fromEntries([...COL,'none'].map(n=>[n,'data:image/png;base64,'+fs.readFileSync(`${D}/${n}.png`,'base64')]));
 const mk=async i=>{const b=await chromium.launch({...(process.env.LIVE?{proxy:{server:process.env.HTTPS_PROXY,bypass:'localhost'}}:{}),args:['--autoplay-policy=no-user-gesture-required']});
  const p=await(await b.newContext({locale:i===3?'en-US':'he-IL',viewport:i===2?{width:360,height:640}:{width:390,height:844},hasTouch:true,isMobile:true})).newPage();
  await p.addInitScript(pics=>{if(!location.href.startsWith('http'))return;const c=document.createElement('canvas');c.width=720;c.height=1280;const g=c.getContext('2d');const im={};for(const n in pics)(im[n]=new Image).src=pics[n];
   window.cam='none';let k=0;setInterval(()=>{if(im[window.cam].complete){g.drawImage(im[window.cam],0,0);g.fillStyle=k++%2?'#000':'#010101';g.fillRect(0,0,2,2)}},100);
   navigator.mediaDevices.getUserMedia=async()=>c.captureStream(10)},pics);
  p.b=b;p.i=i;p.log=[];p.see=async n=>{await p.evaluate(n=>{window.cam=n},n);await p.waitForTimeout(1500)};
  p.on('console',m=>/error|warn/i.test(m.type())&&!/GL Driver/.test(m.text())&&p.log.push(NAMES[i]+' '+m.text().slice(0,250)));p.on('pageerror',e=>p.log.push(NAMES[i]+' PAGEERR '+e.stack));
  p.shot=n=>p.screenshot({path:`${D}/h_${n}.png`});p.t=s=>p.textContent(s);
  p.fire=async()=>{await p.touchscreen.tap(195,p.i===2?420:560);await p.waitForTimeout(1500)};return p};
 const all=await Promise.all(NAMES.slice(0,N).map((_,i)=>mk(i)));const [a]=all;
 try{
 await Promise.all(all.map(p=>p.goto(BASE)));await a.waitForTimeout(3600);await a.fill('#name',NAMES[0]);await a.tap('#play');await a.waitForSelector('#lobby:not([hidden])');const code=await a.t('#roomCode');
 await all.slice(1).reduce((q,p)=>q.then(async()=>{await p.goto('about:blank');await p.goto(BASE+'#r='+code);await p.fill('#joinName',NAMES[p.i]);await p.tap('#join');await p.waitForSelector('#lobby:not([hidden])')}),Promise.resolve());
 await a.waitForFunction(n=>document.querySelectorAll('#players .foe').length===n-1,N);ok(true,N+' players in one room');if(PART==='fight'){await a.shot('lobby');await all[2].shot('lobby_small')}
 await Promise.all(all.map(async p=>{await p.tap('#start');if(await p.isVisible('#allow'))await p.tap('#allow');await p.waitForSelector('#game:not([hidden])',{timeout:90000})}));
 ok(!await a.isVisible('#ready'),'no start before everyone is scanned');
 // Each phone scans the next player.
 await Promise.all(all.map(async p=>{const next=(p.i+1)%N;await p.see(COL[next]);await p.waitForSelector('#lockOn:not([disabled])',{timeout:20000});
  if(!p.i){ok((await p.t('#lockOn')).includes(NAMES[1]),'phone asks for the next player');await p.shot('scan')}
  await p.tap('#lockOn');await p.waitForFunction(n=>document.querySelectorAll('#roster .known').length===n,N,{timeout:20000})}));
 ok(true,'all shirts known to the room');await a.waitForFunction(n=>document.getElementById('lock').textContent===n,NAMES[1],{timeout:9000});ok(true,'crosshair names the right player');if(PART==='fight'){await a.shot('ready');await all[2].shot('ready_small')}
 await Promise.all(all.map(async p=>{await p.waitForSelector('#ready:not([hidden])');await p.tap('#ready')}));
 await a.waitForSelector('#role:not([hidden])',{timeout:9000});await a.waitForTimeout(900);
 const T=(await Promise.all(all.map(p=>p.$eval('#role',e=>e.className==='titan')))).indexOf(true);ok(T>=0,'one Titan drawn: '+NAMES[T]);
 const titan=all[T];const hunters=all.filter(p=>p!==titan);await titan.shot('role_titan');await hunters[0].shot('role_hunter');
 await Promise.all(all.map(p=>p.waitForFunction(()=>document.getElementById('role').hidden,null,{timeout:20000})));await a.waitForTimeout(700);
 const [h1,h2]=hunters;const full=Number(await h1.t('#titanHealth'));
 if(PART==='fight'){
 await h1.see(COL[T]);await h1.fire();ok(Number(await h1.t('#titanHealth'))===full-20,'hunter hits the Titan for 20');await h1.shot('armor');
 await h1.see(COL[h2.i]);await h1.touchscreen.tap(195,h1.i===2?420:560);await h1.waitForTimeout(500);await h1.shot('friend');await h1.waitForTimeout(700);ok(await h2.t('#myHealth')==='100','no friendly fire');
 await titan.see(COL[h1.i]);await titan.touchscreen.tap(195,titan.i===2?420:560);await titan.waitForTimeout(450);await titan.shot('cannon');await titan.waitForTimeout(1300);ok(await h1.t('#myHealth')==='50','the Titan hits for 50');
 await titan.fire();await h1.waitForSelector('#game.out',{timeout:4000});await h1.waitForTimeout(400);await h1.shot('turned');await h2.shot('fell');ok(await h2.t('#mine')===String(N-2)&&await h2.t('#theirs')==='2','a fallen hunter changes sides on every phone');
 await h1.waitForTimeout(7500);await h1.see(COL[h2.i]);await h1.fire();ok(await h2.t('#myHealth')==='80','the convert now hits hunters');await h1.shot('minion');
 }
 if(PART==='end'){
  const {Client}=require('pg');const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
  await db.query("update game.players set health=60 where room=$1 and role='titan'",[code]);
  await h2.see(COL[T]);await h2.waitForTimeout(700);await h2.fire();await h2.shot('burning');await h2.fire();await h2.touchscreen.tap(195,h2.i===2?420:560);await h2.waitForSelector('.banner',{timeout:5000});await h2.waitForTimeout(150);await h2.shot('down');
  await Promise.all(all.map(p=>p.waitForSelector('#results:not([hidden])',{timeout:9000})));await h2.waitForTimeout(900);
  const cl=await Promise.all([h2,titan,h1].map(p=>p.$eval('#results',e=>e.className.split(' ')[0])));ok(cl.join()==='win,lose,win','hunters win, the Titan loses: '+cl);await h2.shot('win');await titan.shot('lose');await all[2].shot('results_small');
  for(const p of all)await p.tap('#rematch');await a.waitForSelector('#role:not([hidden])',{timeout:9000});await a.waitForTimeout(500);
  const T2=(await Promise.all(all.map(p=>p.$eval('#role',e=>e.className==='titan')))).indexOf(true);ok(T2>=0&&T2!==T,'rematch starts with another Titan');
  await Promise.all(all.map(p=>p.waitForFunction(()=>document.getElementById('role').hidden,null,{timeout:20000})));
  await db.query("update game.rooms set ends_at=now()+interval '3 seconds' where code=$1",[code]);await db.end();
  await Promise.all(all.map(p=>p.waitForSelector('#results:not([hidden])',{timeout:16000})));ok(await all[T2].$eval('#results',e=>e.className.startsWith('win')),'the Titan wins when time runs out');await all[T2].shot('held');
 }}catch(e){console.log('FAIL',e.message.slice(0,500));process.exitCode=1;for(const p of all)await p.shot('fail'+p.i)}
 console.log(all.flatMap(p=>p.log));await Promise.all(all.map(p=>p.b.close()));
})();

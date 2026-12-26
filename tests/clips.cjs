const {chromium}=require('playwright');// Highlight clips in a duel of two browsers: consent, recording, the finished file, stopping, and the results card.
// Local database; with LIVE=1 it checks consent, the slow-phone limit and stopping on the real site.
// Software drawing is slower than a phone, so build with VITE_SLOW_OK=1.
const fs=require('fs');const {Client}=require('pg');
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const LIVE=process.env.LIVE;const db=LIVE?null:new Client({connectionString:process.env.DATABASE_URL});await db?.connect();
 const pics=Object.fromEntries(['red'].map(n=>[n,'data:image/png;base64,'+fs.readFileSync(`${D}/${n}.png`,'base64')]));
 const mk=async(tag,viewport)=>{const b=await chromium.launch({...(LIVE?{proxy:{server:process.env.HTTPS_PROXY}}:{}),args:['--autoplay-policy=no-user-gesture-required']});const p=await(await b.newContext({locale:'he-IL',viewport,hasTouch:true,isMobile:true})).newPage();
  await p.addInitScript(pics=>{if(!location.href.startsWith('http'))return;const c=document.createElement('canvas');c.width=720;c.height=1280;const g=c.getContext('2d');const im={};for(const n in pics)(im[n]=new Image).src=pics[n];
   window.said=[];speechSynthesis.getVoices=()=>[{name:'Test',lang:'he-IL',localService:true,default:true},{name:'Cloud',lang:'he-IL',localService:false}];Object.defineProperty(SpeechSynthesisUtterance.prototype,'voice',{set(v){this.v=v},get(){return this.v}});speechSynthesis.speak=u=>{if(u.text.trim())said.push(u.text+'|'+u.v.name)};window.cam='red';let k=0;setInterval(()=>{if(im[window.cam].complete){g.drawImage(im[window.cam],0,0);g.fillStyle=k++%2?'#000':'#010101';g.fillRect(0,0,2,2)}},66);navigator.mediaDevices.getUserMedia=async()=>c.captureStream(15)},pics);
  p.b=b;p.log=[];p.net=[];p.on('request',r=>p.net.push(r.method()+' '+r.url()));await p.addInitScript(()=>{try{if(!localStorage['house-titans-prefs'])localStorage['house-titans-prefs']=JSON.stringify({stats:true})}catch{}});p.see=n=>p.evaluate(n=>{window.cam=n},n);p.shot=n=>p.screenshot({path:`${D}/s_${n}.png`});p.t=s=>p.textContent(s);
  p.big=re=>p.waitForFunction(r=>new RegExp(r).test(document.getElementById('big').textContent),re,{timeout:6000,polling:40});
  p.on('console',m=>/error|warn/i.test(m.type())&&!/GL Driver/.test(m.text())&&p.log.push(tag+' '+m.text().slice(0,250)));p.on('pageerror',e=>p.log.push(tag+' PAGEERR '+e.stack));return p};
 const [a,b]=await Promise.all([mk('A',{width:390,height:844}),mk('B',{width:360,height:640})]);
 try{
 await a.goto(BASE);await a.waitForTimeout(3600);await a.fill('#name','דנה');await a.tap('#play');await a.waitForSelector('#lobby:not([hidden])');const code=await a.t('#roomCode');
 await b.goto(BASE+'#r='+code);await b.fill('#joinName','יואב');await b.tap('#join');await b.waitForSelector('#lobby:not([hidden])');
 const end=async()=>{await db.query("update game.rooms set ends_at=now()+interval '2 seconds' where code=$1",[code]);await a.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));await Promise.all([a,b].map(p=>p.waitForSelector('#results:not([hidden])',{timeout:12000})))};
 const agree=async p=>{await p.tap('#openClips');await p.waitForTimeout(450);await p.shot(p===a?'consent':'consent_small');await p.tap('#consent');await p.waitForFunction(()=>document.getElementById('consent').className==='second',null,{timeout:4000});await p.waitForTimeout(150);await p.tap('#consentSheet .shut')};
 ok(await a.t('#openClips')==='קליפים','clips start switched off');await agree(a);await b.waitForFunction(()=>/1\/2/.test(document.getElementById('openClips').textContent),null,{timeout:4000});await b.shot('clips_lobby_small');await agree(b);
 await a.waitForFunction(()=>/: כן/.test(document.getElementById('openClips').textContent),null,{timeout:4000});ok(true,'on only after both agreed');await a.shot('clips_lobby');
 await Promise.all([a,b].map(async p=>{await p.tap('#start');if(await p.isVisible('#allow'))await p.tap('#allow');await p.waitForSelector('#lockOn:not([disabled])',{timeout:60000});await p.tap('#lockOn');await p.waitForSelector('#ready:not([hidden])',{timeout:15000});await p.tap('#ready')}));
 await a.waitForFunction(()=>document.getElementById('big').textContent==='קרב!',null,{timeout:15000,polling:50});
 await a.waitForTimeout(3500);ok(await a.isVisible('#rec')&&await b.isVisible('#rec'),'both phones show that it records');await b.shot('rec_small');
 if(LIVE){await a.waitForFunction(()=>/too slow/.test(document.getElementById('debug').textContent),null,{timeout:15000});ok(true,'a phone that cannot keep up stops recording by itself');
  await a.touchscreen.tap(195,600);await b.waitForFunction(()=>document.getElementById('myHealth').textContent==='80',null,{timeout:6000});ok(true,'and the fight goes on');
  await b.tap('#rec');await a.waitForSelector('#rec',{state:'hidden',timeout:6000});ok(true,'one player stops recording for everyone');throw 0}
 await db.query('update game.players set health=20 where room=$1',[code]);await a.touchscreen.tap(195,600);await b.waitForSelector('#game.out',{timeout:5000});await a.waitForTimeout(300);await a.shot('rec');console.log('stats',await a.t('#debug'));
 await a.waitForTimeout(3600);await end();await a.waitForTimeout(900);await a.shot('clip_results');await b.shot('clip_results_small');
 ok(/הקליפ שלך/.test(await a.t('#showClip')),'a clip waits on the results screen');
 await a.tap('#showClip');await a.waitForSelector('#saveClip:not([disabled])',{timeout:20000});await a.waitForTimeout(700);await a.shot('clip');
 const [d]=await Promise.all([a.waitForEvent('download'),a.tap('#saveClip')]);await d.saveAs(D+'/clip.mp4');ok(true,'saved as '+d.suggestedFilename());
 ok(!a.net.some(u=>/^POST/.test(u)&&!/rpc/.test(u)),'nothing was uploaded');
 await b.evaluate(()=>0);await a.tap('#dropClip');ok(/כרטיס/.test(await a.t('#showClip')),'a deleted clip leaves only the results card');
 await a.tap('#showClip');await a.waitForTimeout(3300);await a.shot('card');await a.waitForSelector('#saveClip:not([disabled])',{timeout:30000});const [e]=await Promise.all([a.waitForEvent('download'),a.tap('#saveClip')]);await e.saveAs(D+'/card.mp4');await a.tap('#clipSheet .shut');
 await a.tap('#rematch');await b.tap('#rematch');await a.waitForFunction(()=>document.getElementById('big').textContent==='קרב!',null,{timeout:15000,polling:50});await a.waitForTimeout(1500);
 await b.tap('#rec');await a.waitForSelector('#rec',{state:'hidden',timeout:4000});ok(/ההקלטה נעצרה/.test(await a.t('#lock')),'one player stops it for everyone: '+await a.t('#lock'));ok(/off/.test(await a.t('#debug')),'the recorder is really off');
 }catch(e){if(e!==0){console.log('FAIL',e.message.slice(0,400));process.exitCode=1;await a.shot('failA');await b.shot('failB')}}
 console.log(a.log,b.log);await db?.end();await a.b.close();await b.b.close();
})();

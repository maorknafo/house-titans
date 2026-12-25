const {chromium}=require('playwright');// Revenge and streak calls in a duel. Local database only: health is lowered so one hit eliminates.
const fs=require('fs');const {Client}=require('pg');
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
 const pics=Object.fromEntries(['red'].map(n=>[n,'data:image/png;base64,'+fs.readFileSync(`${D}/${n}.png`,'base64')]));
 const mk=async(tag,viewport)=>{const b=await chromium.launch({args:['--autoplay-policy=no-user-gesture-required']});const p=await(await b.newContext({locale:'he-IL',viewport,hasTouch:true,isMobile:true})).newPage();
  await p.addInitScript(pics=>{if(!location.href.startsWith('http'))return;const c=document.createElement('canvas');c.width=720;c.height=1280;const g=c.getContext('2d');const im={};for(const n in pics)(im[n]=new Image).src=pics[n];
   window.said=[];speechSynthesis.getVoices=()=>[{name:'Test',lang:'he-IL',localService:true,default:true},{name:'Cloud',lang:'he-IL',localService:false}];Object.defineProperty(SpeechSynthesisUtterance.prototype,'voice',{set(v){this.v=v},get(){return this.v}});speechSynthesis.speak=u=>{if(u.text.trim())said.push(u.text+'|'+u.v.name)};window.cam='red';let k=0;setInterval(()=>{if(im[window.cam].complete){g.drawImage(im[window.cam],0,0);g.fillStyle=k++%2?'#000':'#010101';g.fillRect(0,0,2,2)}},66);navigator.mediaDevices.getUserMedia=async()=>c.captureStream(15)},pics);
  p.b=b;p.log=[];p.see=n=>p.evaluate(n=>{window.cam=n},n);p.shot=n=>p.screenshot({path:`${D}/s_${n}.png`});p.t=s=>p.textContent(s);
  p.big=re=>p.waitForFunction(r=>new RegExp(r).test(document.getElementById('big').textContent),re,{timeout:6000,polling:40});
  p.on('console',m=>/error|warn/i.test(m.type())&&!/GL Driver/.test(m.text())&&p.log.push(tag+' '+m.text().slice(0,250)));p.on('pageerror',e=>p.log.push(tag+' PAGEERR '+e.stack));return p};
 const [a,b]=await Promise.all([mk('A',{width:390,height:844}),mk('B',{width:360,height:640})]);
 try{
 await a.goto(BASE);await a.waitForTimeout(3600);await a.fill('#name','דנה');await a.tap('#play');await a.waitForSelector('#lobby:not([hidden])');const code=await a.t('#roomCode');
 await b.goto(BASE+'#r='+code);await b.fill('#joinName','יואב');await b.tap('#join');await b.waitForSelector('#lobby:not([hidden])');
 await Promise.all([a,b].map(async p=>{await p.tap('#start');if(await p.isVisible('#allow'))await p.tap('#allow');await p.waitForSelector('#lockOn:not([disabled])',{timeout:60000});await p.tap('#lockOn');await p.waitForSelector('#ready:not([hidden])',{timeout:15000});await p.tap('#ready')}));
 await a.waitForFunction(()=>said.length,null,{timeout:15000});
 const down=async(by,who,y)=>{await Promise.all([who,by].map(p=>p.waitForFunction(()=>!/\b(out|safe)\b/.test(document.getElementById('game').className),null,{timeout:12000})));await db.query('update game.players set health=20 where room=$1',[code]);await by.evaluate(()=>{said.length=0});await by.touchscreen.tap(180,y);await who.waitForSelector('#game.out',{timeout:5000});await by.waitForFunction(()=>said.length,null,{timeout:2500}).catch(()=>{});return by.evaluate(()=>said.join())};
 ok(await down(a,b,600)==='','a first elimination needs no call');
 const r=await down(b,a,430);await b.shot('revenge');ok(/^נקמה!/.test(r),'getting back at someone is revenge: '+r);
 const d=await down(b,a,430);ok(/^חיסול כפול!/.test(d),'two in a row: '+d);
 const e=await down(b,a,430);ok(/^אין מי/.test(e),'three in a row: '+e);
 }catch(e){console.log('FAIL',e.message.slice(0,400));process.exitCode=1}
 console.log(a.log,b.log);await db.end();await a.b.close();await b.b.close();
})();

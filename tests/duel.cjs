const {chromium}=require('playwright');// Two-browser match with a simulated camera. CAMS holds red.png, red_dim.png, blue.png (one figure in
// different shirts) and none.png (no person); screenshots go there too.
const fs=require('fs');
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const mk=async tag=>{const b=await chromium.launch({...(process.env.LIVE?{proxy:{server:process.env.HTTPS_PROXY,bypass:'localhost'}}:{}),args:['--autoplay-policy=no-user-gesture-required']});
  const x=await b.newContext({locale:'he-IL',viewport:{width:390,height:844},hasTouch:true,isMobile:true});const p=await x.newPage();
  const pics=Object.fromEntries(['red','red_dim','blue','none'].map(n=>[n,'data:image/png;base64,'+fs.readFileSync(`${D}/${n}.png`,'base64')]));
  await p.addInitScript(pics=>{if(!location.href.startsWith('http'))return;const c=document.createElement('canvas');c.width=720;c.height=1280;const g=c.getContext('2d');const im={};for(const n in pics)(im[n]=new Image).src=pics[n];
   window.said=[];speechSynthesis.getVoices=()=>[{name:'Test',lang:'he-IL',localService:true,default:true},{name:'Cloud',lang:'he-IL',localService:false}];Object.defineProperty(SpeechSynthesisUtterance.prototype,'voice',{set(v){this.v=v},get(){return this.v}});speechSynthesis.speak=u=>{if(u.text.trim())said.push(u.text+'|'+u.v.name)};window.cam='red';let k=0;setInterval(()=>{if(im[window.cam].complete){g.drawImage(im[window.cam],0,0);g.fillStyle=k++%2?'#000':'#010101';g.fillRect(0,0,2,2)}},66);
   navigator.mediaDevices.getUserMedia=async()=>c.captureStream(15)},pics);
  p.see=n=>p.evaluate(n=>{window.cam=n},n).then(()=>p.waitForTimeout(1300));p.ext=new Set;p.log=[];
  p.on('console',m=>/error|warn/i.test(m.type())&&!/GL Driver/.test(m.text())&&p.log.push(tag+' '+m.text().slice(0,250)));p.on('pageerror',e=>p.log.push(tag+' PAGEERR '+e.stack));
  x.on('request',r=>{if(/^http/.test(r.url()))p.ext.add(new URL(r.url()).origin)});p.b=b;return p};
 const [a,b]=await Promise.all([mk('A'),mk('B')]);
 const T=(p,s)=>p.textContent(s);
 try{
 await a.goto(BASE);await a.fill('#name','דנה');await a.screenshot({path:D+'/d_home.png'});await a.waitForTimeout(3600);await a.tap('#play');await a.waitForSelector('#lobby:not([hidden])');
 const code=await T(a,'#roomCode');console.log('code',code);
 await b.goto(BASE);await b.waitForTimeout(3600);await b.tap('#openJoin');await b.fill('#code','QQQQ');await b.tap('#join');await b.waitForFunction(()=>/לא נמצא/.test(document.getElementById('joinNote').textContent));
 await b.goto('about:blank');await b.goto(BASE+'#r='+code);await b.fill('#joinName','יואב');await b.screenshot({path:D+'/d_inv.png'});await b.tap('#join');await b.waitForSelector('#lobby:not([hidden])');
 await a.waitForFunction(()=>document.querySelector('#players .foe'),null,{timeout:5000});ok(true,'A sees B join live');await a.screenshot({path:D+'/d_lobby.png'});
 await b.reload();await b.waitForSelector('#lobby:not([hidden])');ok((await T(b,'#roomCode'))===code,'reload keeps the seat');
 const start=async p=>{await p.tap('#start');if(await p.isVisible('#allow')){await p.screenshot({path:D+'/d_perms.png'});await p.tap('#allow')}await p.waitForSelector('#game:not([hidden])',{timeout:60000})};
 await Promise.all([a,b].map(start));
 await a.waitForTimeout(1200);await a.screenshot({path:D+'/d_check.png'});
 ok(!await a.isVisible('#ready'),'no fight before locking on to the rival');
 const lockOn=async p=>{await p.waitForSelector('#lockOn:not([disabled])',{timeout:15000});await p.tap('#lockOn');await p.waitForSelector('#ready:not([hidden])',{timeout:15000})};
 await Promise.all([a,b].map(lockOn));await a.waitForTimeout(700);await a.screenshot({path:D+'/d_locked.png'});
 await a.tap('#ready');await a.waitForTimeout(600);await b.tap('#ready');await b.waitForFunction(()=>/^\d$/.test(document.getElementById('big').textContent));
 await a.screenshot({path:D+'/d_count.png'});
 const go=()=>Promise.all([a,b].map(p=>p.waitForFunction(()=>document.getElementById('big').textContent==='קרב!',null,{timeout:12000,polling:50})));
 await go();await a.waitForFunction(()=>/קרב!/.test(document.getElementById('caption').textContent),null,{timeout:3000});await a.waitForFunction(()=>/קרב!\|Test$/.test(said.join()),null,{timeout:3000}).catch(()=>{});const first=await a.evaluate(()=>said.join());ok(/קרב!\|Test$/.test(first),'the announcer opens the round, with a caption: '+first);await a.screenshot({path:D+'/d_caption.png'});await a.waitForTimeout(900);
 const fire=async p=>{await p.touchscreen.tap(195,600);await p.waitForTimeout(1100)};
 await b.see('blue');await b.touchscreen.tap(195,600);await b.waitForFunction(()=>/לא היריב/.test(document.getElementById('lock').textContent),null,{timeout:4000,polling:30});await b.screenshot({path:D+'/d_other.png'});await b.waitForTimeout(900);
 ok(await T(a,'#myHealth')==='100','someone in another shirt is not a hit');
 await b.see('none');await fire(b);ok(await T(a,'#myHealth')==='100','nobody under the crosshair is not a hit');
 await a.see('red_dim');
 for(let i=0;i<4;i++)await fire(a);
 await b.waitForFunction(()=>document.getElementById('myHealth').textContent==='20',null,{timeout:3000}).catch(()=>{});ok(await T(b,'#myHealth')==='20','4 hits leave B with 20 health: '+await T(b,'#myHealth'));await b.screenshot({path:D+'/d_low.png'});await a.screenshot({path:D+'/d_live.png'});
 await a.touchscreen.tap(195,600);await a.waitForSelector('.banner',{timeout:4000});await a.waitForTimeout(250);await a.screenshot({path:D+'/d_elim.png'});
 await b.waitForSelector('#game.out',{timeout:3000});await b.waitForTimeout(500);await b.screenshot({path:D+'/d_out.png'});
 ok(await T(a,'#mine')==='1'&&await T(b,'#theirs')==='1','5th hit eliminates, both phones show it');
 await fire(a);ok(await T(a,'#mine')==='1','no score while B is out');
 await b.waitForSelector('#game.safe',{timeout:8000});await b.screenshot({path:D+'/d_safe.png'});ok(await T(b,'#myHealth')==='100','B returns protected with full health');
 if(process.env.DATABASE_URL){
  // Local database only: jump to the last seconds instead of waiting three minutes.
  const {Client}=require('pg');const db=new Client({connectionString:process.env.DATABASE_URL});await db.connect();
  await db.query("update game.rooms set ends_at=now()+interval '4 seconds' where code=$1",[code]);await db.end();await a.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
  await Promise.all([a,b].map(p=>p.waitForSelector('#results:not([hidden])',{timeout:14000})));await a.waitForTimeout(1000);
  ok(await a.$eval('#results',e=>e.classList.contains('win'))&&await b.$eval('#results',e=>e.classList.contains('lose')),'A wins and B loses');
  const title=await T(b,'#crownTitle');ok(title.length>3&&title===await T(a,'#crownTitle')&&/יואב/.test(await T(a,'#crownWho')),'both phones show the title of the loser: '+title);
  const score=p=>p.$$eval('#head b',e=>e.map(x=>x.textContent).join('-'));ok(await score(a)==='1-0'&&await score(b)==='0-1','each phone keeps the record');
  ok(await T(b,'#rematch')==='נקמה!'&&await T(a,'#rematch')==='משחק חוזר','the loser is offered revenge');ok(/ניצחון/.test(await a.evaluate(()=>said.join()))&&/תבוסה/.test(await b.evaluate(()=>said.join())),'the announcer calls each side its result');
  await b.tap('#rematch');await a.waitForFunction(()=>/רוצה נקמה/.test(document.getElementById('rematchNote').textContent),null,{timeout:4000});await a.screenshot({path:D+'/d_win.png'});await b.screenshot({path:D+'/d_lose.png'});
  await a.tap('#rematch');await go();ok(await T(a,'#mine')==='0','rematch starts from zero');
 }
 await b.tap('#game .openSettings');await b.waitForTimeout(500);await b.screenshot({path:D+'/d_set.png'});await b.tap('#quit');
 await a.waitForSelector('#check:not([hidden])',{timeout:5000});ok(await T(a,'#foeName')==='','A returns to check when B leaves');
 }catch(e){console.log('FAIL',e.message.slice(0,400));process.exitCode=1;await a.screenshot({path:D+'/d_failA.png'});await b.screenshot({path:D+'/d_failB.png'})}
 console.log([...a.ext],a.log,b.log);await a.b.close();await b.b.close();
})();

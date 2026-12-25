const {chromium}=require('playwright');// Two-browser match. CAMS holds center.y4m (a person) and none.y4m (no person); screenshots go there too.
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const mk=async(cam,tag)=>{const b=await chromium.launch({...(process.env.LIVE?{proxy:{server:process.env.HTTPS_PROXY,bypass:'localhost'}}:{}),args:['--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream',`--use-file-for-fake-video-capture=${D}/${cam}.y4m`]});
  const x=await b.newContext({locale:'he-IL',viewport:{width:390,height:844},hasTouch:true,isMobile:true});const p=await x.newPage();p.ext=new Set;p.log=[];
  p.on('console',m=>/error|warn/i.test(m.type())&&!/GL Driver/.test(m.text())&&p.log.push(tag+' '+m.text().slice(0,250)));p.on('pageerror',e=>p.log.push(tag+' PAGEERR '+e.stack));
  x.on('request',r=>{if(/^http/.test(r.url()))p.ext.add(new URL(r.url()).origin)});p.b=b;return p};
 const [a,b]=await Promise.all([mk('center','A'),mk('none','B')]);
 const T=(p,s)=>p.textContent(s);
 try{
 await a.goto(BASE);await a.fill('#name','דנה');await a.screenshot({path:D+'/d_home.png'});await a.waitForTimeout(3600);await a.tap('#play');await a.waitForSelector('#lobby:not([hidden])');
 const code=await T(a,'#roomCode');console.log('code',code);
 await b.goto(BASE);await b.waitForTimeout(3600);await b.tap('#openJoin');await b.fill('#code','QQQQ');await b.tap('#join');await b.waitForFunction(()=>/לא נמצא/.test(document.getElementById('joinNote').textContent));
 await b.goto('about:blank');await b.goto(BASE+'#r='+code);await b.fill('#joinName','יואב');await b.screenshot({path:D+'/d_inv.png'});await b.tap('#join');await b.waitForSelector('#lobby:not([hidden])');
 await a.waitForFunction(()=>document.querySelector('#players .foe'),null,{timeout:5000});ok(true,'A sees B join live');await a.screenshot({path:D+'/d_lobby.png'});
 await b.reload();await b.waitForSelector('#lobby:not([hidden])');ok((await T(b,'#roomCode'))===code,'reload keeps the seat');
 await Promise.all([a,b].map(p=>p.tap('#start').then(()=>p.waitForSelector('#game:not([hidden])',{timeout:60000}))));
 await a.tap('#debugBtn');await a.waitForTimeout(1200);await a.screenshot({path:D+'/d_check.png'});console.log(await a.$$eval('#debug dt,#debug dd',e=>e.map(x=>x.textContent).join(' ')));await a.tap('#debugBtn');
 await a.tap('#ready');await a.waitForTimeout(600);await b.tap('#ready');await b.waitForFunction(()=>/^\d$/.test(document.getElementById('big').textContent));
 await a.screenshot({path:D+'/d_count.png'});
 await Promise.all([a,b].map(p=>p.waitForFunction(()=>document.getElementById('big').textContent==='קרב!',null,{timeout:9000,polling:50})));await a.waitForTimeout(1300);
 const shotsA=(async()=>{for(let i=0;i<14;i++)await a.screenshot({path:`${D}/f_${String(i).padStart(2,'0')}.jpg`,type:'jpeg',quality:80})})();
 await a.touchscreen.tap(195,650);await shotsA;
 const shotsB=(async()=>{for(let i=0;i<14;i++)await b.screenshot({path:`${D}/h_${String(i).padStart(2,'0')}.jpg`,type:'jpeg',quality:80})})();
 for(let i=0;i<2;i++){await a.touchscreen.tap(195,650);await a.waitForTimeout(1100)}await shotsB;
 await b.touchscreen.tap(195,650);await b.waitForTimeout(1500);
 await a.waitForTimeout(500);
 await a.tap('#swap');await a.waitForTimeout(700);await a.screenshot({path:D+'/d_swap.png'});
 ok(await T(a,'#hits')==='3'&&await T(b,'#foeHits')==='3','3 hits on both phones: '+await T(a,'#hits')+'/'+await T(b,'#foeHits'));
 ok(await T(b,'#hits')==='0','B aimed at no one, 0 hits');
 await b.tap('#exit');await a.waitForSelector('#check:not([hidden])',{timeout:4000});ok(await T(a,'#foeName')==='','A returns to check when B leaves');
 }catch(e){console.log('FAIL',e.message.slice(0,400));process.exitCode=1;await a.screenshot({path:D+'/d_failA.png'});await b.screenshot({path:D+'/d_failB.png'})}
 console.log([...a.ext],a.log,b.log);await a.b.close();await b.b.close();
})();

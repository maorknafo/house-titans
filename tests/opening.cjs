// Opening the game: the second visit works from the phone, updates are not missed, layouts fit.
const {chromium}=require('playwright');const D=process.env.CAMS;const BASE=process.env.BASE??'http://localhost:4180/';
const ok=(v,n)=>{console.log(v?'PASS':'FAIL',n);if(!v)process.exitCode=1};
(async()=>{const b=await chromium.launch(process.env.LIVE?{proxy:{server:process.env.HTTPS_PROXY}}:{});
 const ctx=(w,h,locale)=>b.newContext({locale,viewport:{width:w,height:h},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
 {const x=await ctx(390,844,'he-IL'),p=await x.newPage();const err=[];p.on('pageerror',e=>err.push(e.message));p.on('console',m=>m.type()==='error'&&err.push(m.text()));
  await p.goto(BASE);await p.evaluate(()=>navigator.serviceWorker.ready);await p.waitForFunction(()=>navigator.serviceWorker.controller);
  await p.reload();await p.waitForSelector('#boot.done',{state:'attached'});await p.fill('#name','x');await p.tap('#play');
  await p.waitForFunction(()=>/%/.test(document.getElementById('load').textContent),null,{timeout:30000});ok(true,'loading shows how much is left');
  await p.waitForFunction(async()=>{const n=(await(await caches.open('house-titans-1')).keys()).map(k=>k.url);return n.some(u=>/tflite/.test(u))&&n.some(u=>/\.wasm$/.test(u))},null,{timeout:60000});ok(true,'model and runtime are kept on the phone');
  const urls=await p.evaluate(async()=>(await(await caches.open('house-titans-1')).keys()).map(k=>k.url));ok(urls.every(u=>u.startsWith(BASE)&&!/rpc|realtime/.test(u)),'only files of the game are kept: '+urls.length);
  ok(!err.length,'no errors '+err.join('|'));
  await x.setOffline(true);await p.goto(BASE);await p.waitForSelector('#boot.done',{state:'attached',timeout:20000});ok(await p.isVisible('#play'),'opens without a network');
  await x.close()}
 for(const [tag,w,h,l] of [['en',375,667,'en-US'],['tiny',320,568,'he-IL']]){const x=await ctx(w,h,l),p=await x.newPage();await p.goto(BASE);await p.fill('#name','Alexandra Gree');await p.tap('#play');await p.waitForSelector('#lobby:not([hidden])');await p.waitForTimeout(500);
  const gap=await p.evaluate(()=>document.querySelector('#lobby footer').getBoundingClientRect().top-document.querySelector('.rules').getBoundingClientRect().bottom);ok(gap>=0,`${tag} lobby has room: ${Math.round(gap)}`);await p.screenshot({path:`${D}/o_${tag}.png`});
  await p.tap('#openStations');await p.tap('#stationCount button:last-child');await p.waitForTimeout(700);ok(await p.evaluate(()=>[...document.querySelectorAll('#stationRooms li,#stationRooms select')].every(e=>{const r=e.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth})),tag+' stations fit');await p.screenshot({path:`${D}/o_${tag}_st.png`});await x.close()}
 {const x=await ctx(844,390,'he-IL'),p=await x.newPage();await p.goto(BASE);await p.waitForSelector('#boot.done',{state:'attached'});ok(await p.isVisible('#turn'),'a phone on its side is asked to turn');await p.waitForTimeout(600);await p.screenshot({path:`${D}/o_land.png`});await x.close()}
 await b.close()})().catch(e=>{console.log('FAIL',e.message.slice(0,300));process.exit(1)});

const {chromium}=require('playwright');// The rivalry record on one phone, with saved data in place of played duels. Screenshots go to CAMS.
const D=process.env.CAMS;const BASE=process.env.BASE||'http://localhost:4180/';
const ok=(c,m)=>{console.log((c?'PASS ':'FAIL ')+m);if(!c)process.exitCode=1};
(async()=>{
 const b=await chromium.launch();
 try{for(const [w,h,locale] of [[390,844,'he-IL'],[360,640,'en-US']]){
  const p=await(await b.newContext({locale,viewport:{width:w,height:h},hasTouch:true,isMobile:true,reducedMotion:'reduce'})).newPage();p.setDefaultTimeout(20000);
  const none=async()=>/עוד אין|None yet/.test(await p.textContent('#rivalScore'));
  await p.goto(BASE);await p.waitForSelector('#boot.done');ok(await none(),locale+': starts empty');
  await p.evaluate(()=>localStorage.setItem('house-titans-rivals',JSON.stringify({counted:'x',rivals:[{tag:'a',name:'דנה',won:3,lost:2,drawn:0,last:'lose',at:5},{tag:'b',name:'אלכסנדרה גרין',won:11,lost:14,drawn:1,last:'win',at:3},'junk']})));
  await p.reload();await p.waitForSelector('#boot.done');await p.waitForTimeout(500);await p.screenshot({path:`${D}/r_home${w}.png`});
  ok(await p.isVisible('#rivalName')&&/דנה/.test(await p.textContent('#rivalName'))&&await p.textContent('#rivalScore')==='32',locale+': the last rival is on the home screen');
  await p.tap('#openRivals');await p.waitForTimeout(500);await p.screenshot({path:`${D}/r_sheet${w}.png`});ok(await p.$$eval('#rivalList li',e=>e.length)===2,locale+': all rivals listed, damaged data skipped');
  await p.tap('#forget');ok(!await none(),locale+': one tap does not delete');await p.tap('#forget');ok(await none(),locale+': the second one does');
 }}catch(e){console.log('FAIL',e.message.slice(0,300));process.exitCode=1}
 await b.close();
})();

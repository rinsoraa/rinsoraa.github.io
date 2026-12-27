'use strict';
require('./harness.cjs');
// Native touch input, actual hit testing and event paths. Not physical-device evidence.
const fs=require('node:fs'),path=require('node:path'),cp=require('node:child_process'),assert=require('node:assert/strict');
const arg=k=>{const i=process.argv.indexOf('--'+k);return i<0?null:process.argv[i+1];},BASE=arg('url'),OUT=arg('out');if(!BASE||!OUT)throw Error('--url and --out required');fs.mkdirSync(OUT,{recursive:true});
if(!process.argv.includes('--worker')){require('./harness.cjs').freshOutput(OUT);
 const rows=[],engines=(arg('browsers')||'edge,firefox,webkit').split(','),widths=(arg('widths')||'390,430,768').split(',');
 const jobs=engines.flatMap(engine=>widths.map(width=>({engine,width,round:0})));
 for(const engine of engines.filter(e=>e==='edge'||e==='webkit'))for(let round=1;round<=Number(arg('stress')||0);round++)jobs.push({engine,width:'390',round});
 for(const job of jobs){const name=job.engine+'-'+job.width+'-'+job.round,out=path.join(OUT,name),fd=fs.openSync(out+'.log','w');const args=[__filename,'--worker','--browser',job.engine,'--width',job.width,'--url',BASE,'--out',out];if(process.argv.includes('--all-states')&&!job.round)args.push('--all-states');const run=cp.spawnSync(process.execPath,args,{windowsHide:true,stdio:['ignore',fd,fd],timeout:90000});fs.closeSync(fd);let result;try{result=JSON.parse(fs.readFileSync(path.join(out,'result.json')));}catch{}rows.push({...job,pid:run.pid,exit:run.status,error:run.error?.message,category:result?.category||(run.error?'HARNESS_OBSERVATION_FAILURE':result?.cleanupError?'CLEANUP_FAILURE':result?undefined:'NOT_EXECUTED'),result});fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify({conditions:'Native touchscreen coordinates after visibility/hit observations; sends taps even when navigation is occluded so actual composedPath is preserved. No forced click or CSS animation disable. Safe-area injection is a simulated constraint, not hardware.',rows},null,2));console.log(name,result?.status,run.status);}
 process.exitCode=rows.some(x=>x.exit!==0)?1:0;
}else{
 const H=require('./harness.cjs'),pw=H.playwright(),engine=arg('browser'),width=Number(arg('width')),height=width===768?1024:width===430?932:844,row={engine,width,height,stage:'identity',states:[],inputs:[],errors:[]};let server,b,c,p;
 const save=()=>fs.writeFileSync(path.join(OUT,'result.json'),JSON.stringify(row,null,2));const bound=(promise,ms,label)=>{let t;return Promise.race([promise,new Promise((_,reject)=>t=setTimeout(()=>reject(Error(label)),ms))]).finally(()=>clearTimeout(t));};
 async function snap(label){const s=await p.evaluate(()=>{const rect=e=>e?.getBoundingClientRect().toJSON(),nav=document.querySelector('.mobile-nav'),n=nav.querySelector('[data-target=projects]'),r=n.getBoundingClientRect(),hit=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);return{at:performance.now(),page:RinsoraHome.AppState.currentPage,hash:location.hash,focus:document.activeElement.id||document.activeElement.tagName,body:document.body.className,y:scrollY,nav:rect(nav),button:rect(n),hit:hit?.outerHTML.slice(0,260),lyric:rect(lyricbar),lyricStyle:{pointer:getComputedStyle(lyricbar).pointerEvents,opacity:getComputedStyle(lyricbar).opacity},player:rect(floatingPlayer),pinned:floatingPlayer.classList.contains('pinned'),shell:rect(floatingPlayer.querySelector('.mp-shell')),reserve:document.documentElement.style.getPropertyValue('--mobile-nav-reserve'),navBottom:getComputedStyle(nav).bottom,audio:{same:audio===window.__savedAudio,count:document.querySelectorAll('audio').length,paused:audio.paused,time:audio.currentTime,index:RinsoraMusic.getState().index},pointer:{hoverNone:matchMedia('(hover:none)').matches,maxTouchPoints:navigator.maxTouchPoints},events:window.__touchEvents,overflow:document.documentElement.scrollWidth>innerWidth};});row.states.push({label,...s});return s;}
 async function tap(selector,label){await H.touch(p,selector,label,row.inputs);}
 async function disc(label){
  // A pending width transition can stay at the expanded position for several
  // frames, then move the disc away between hit testing and the native tap.
  await p.waitForFunction(()=>!floatingPlayer.querySelector('.mp-shell').getAnimations()
    .some(a=>a.transitionProperty==='width'&&(a.pending||a.playState==='running')));
  await tap('#floatingPlayer .mp-disc',label);
 }
 async function nav(page,label){await snap('before-'+label);await tap('.mobile-nav [data-target="'+page+'"]',label);await p.waitForFunction(page=>RinsoraHome.AppState.currentPage===page,page,{timeout:1500});const s=await snap(label);assert.equal(s.audio.count,1);assert(s.audio.same&&!s.audio.paused);assert(!s.overflow);return s;}
 async function separated(){await p.waitForFunction(()=>{const n=document.querySelector('.mobile-nav').getBoundingClientRect(),l=lyricbar.getBoundingClientRect();return l.bottom<=n.top-4;},null,{timeout:1500});const s=await snap('separated');assert(s.lyric.bottom<=s.nav.top-4);assert.equal(s.lyricStyle.pointer,'auto','Visible lyric interactions must remain enabled');}
 async function expand(){if(!await p.evaluate(()=>floatingPlayer.classList.contains('pinned')))await disc('expand');await p.waitForFunction(()=>floatingPlayer.classList.contains('pinned'));}
 (async()=>{save();try{
  row.identity=await H.identity(BASE);row.stage='launch';server=await(engine==='edge'?pw.chromium.launchServer({channel:'msedge',headless:true}):pw[engine].launchServer({headless:true}));row.pid=server.process().pid;b=await(engine==='edge'?pw.chromium:pw[engine]).connect(server.wsEndpoint());row.version=b.version();c=await b.newContext({viewport:{width,height},deviceScaleFactor:1,hasTouch:true,serviceWorkers:'block'});p=await c.newPage();p.setDefaultTimeout(8000);await p.route('https://api.github.com/**',r=>r.abort());p.on('pageerror',e=>row.errors.push(e.message));
  await p.addInitScript(()=>{window.__touchEvents=[];for(const event of ['pointerdown','touchstart','click'])document.addEventListener(event,e=>{if(__touchEvents.length<250)__touchEvents.push({event,at:performance.now(),pointer:e.pointerType,path:e.composedPath().slice(0,8).map(x=>x.id||x.className||x.tagName||'window')});},true);});row.stage='navigation';await p.goto(BASE+'?ui02=1&lab=1&memory=1#about',{waitUntil:'domcontentloaded',timeout:8000});await p.waitForFunction(()=>window.RinsoraHome&&window.RinsoraMusic&&app.classList.contains('visible'));await p.evaluate(()=>{window.__savedAudio=audio;RinsoraMusic.playIndex(1);audio.pause();});row.stage='touch-core';await snap('before-play');
  await expand();await p.locator('#floatingPlayer [data-act=play]').waitFor();await tap('#floatingPlayer [data-act=play]','play');await p.waitForFunction(()=>audio.currentTime>.1&&!audio.paused);await snap('playing-expanded');
  await nav('projects','core-native-navigation');await separated();
  if(!process.argv.includes('--all-states')){await expand();await snap('before-explicit-collapse');await disc('core-collapse');await p.waitForFunction(()=>!floatingPlayer.classList.contains('pinned'));await nav('moments','core-collapsed-navigation');await separated();}
  if(process.argv.includes('--all-states')){
   await expand();await disc('collapse');await p.waitForFunction(()=>!floatingPlayer.classList.contains('pinned'));await nav('moments','collapsed-player-navigation');await separated();
   await tap('#miniLyricsBtn','hide-lyrics');await p.waitForFunction(()=>document.body.classList.contains('lyrics-hidden'));await nav('blog','hidden-lyrics-navigation');await tap('#miniLyricsBtn','show-lyrics');await p.waitForFunction(()=>!document.body.classList.contains('lyrics-hidden'));await separated();
   await tap('#lyricbar .lb-view','lyric-region');assert.equal((await snap('lyric-interaction')).page,'blog');
   await expand();await tap('#floatingPlayer [data-act=play]','pause');await p.waitForFunction(()=>audio.paused);await tap('#floatingPlayer [data-act=play]','resume');await p.waitForFunction(()=>!audio.paused&&audio.currentTime>.1);
   await tap('#floatingPlayer [data-act=next]','next');await p.waitForFunction(()=>RinsoraMusic.getState().index===2&&!audio.paused&&audio.currentTime>.1);await snap('next-real-track');
   await p.evaluate(()=>RinsoraHome.setNight(true));await nav('about','night-navigation');await separated();await p.emulateMedia({reducedMotion:'reduce'});await nav('projects','reduced-motion-navigation');await separated();
   await p.mouse.move(5,180);await p.mouse.wheel(0,600);await p.waitForFunction(()=>scrollY>0);await snap('page-wheel-scroll-under-touch-emulation');await nav('about','navigation-after-scroll');
   await p.setViewportSize({width:height,height:width});
   if(height>860){
    // Tablet rotation switches to the desktop header. Tap its real control.
    await tap('.top-links [data-target="projects"]','landscape-navigation');
    await p.waitForFunction(()=>RinsoraHome.AppState.currentPage==='projects');
    const landscape=await snap('landscape-navigation');
    assert(landscape.audio.same&&!landscape.audio.paused&&landscape.audio.count===1);
    assert(!landscape.overflow);
    const header=await p.locator('.topbar').boundingBox();
    assert(landscape.lyric.top>header.y+header.height);
    assert.equal(landscape.lyricStyle.pointer,'auto');
   }else{await nav('projects','landscape-navigation');await separated();}
   await p.setViewportSize({width,height});
   await p.addStyleTag({content:'.mobile-nav{bottom:34px!important}'});await p.setViewportSize({width:width+1,height});await separated();const safe=await snap('simulated-safe-area');assert.equal(parseFloat(safe.navBottom),34);assert(safe.lyric.bottom<=safe.nav.top-4);
  }
  row.final=await snap('final');row.status='PASS';await p.screenshot({path:path.join(OUT,'final.png'),timeout:3000}).catch(e=>row.captureError=String(e));
 }catch(e){row.status='FAIL';row.failureStage=row.stage;row.category=H.classify(row.stage,e);row.error=e.stack;if(p){row.final=await bound(snap('failure'),1000,'snapshot unavailable').catch(e=>({unavailable:String(e)}));await p.screenshot({path:path.join(OUT,'FAIL.png'),timeout:2000}).catch(e=>row.captureError=String(e));}}
 finally{save();try{if(c)await bound(c.close(),5000,'context cleanup timeout');if(server)await bound(server.close(),5000,'browser cleanup timeout');}catch(e){row.cleanupError=String(e);row.cleanupCategory='CLEANUP_FAILURE';await server?.kill().catch(()=>{});}save();if(row.status!=='PASS'||row.cleanupError)process.exitCode=1;}})().catch(e=>{row.fatal=e.stack;save();process.exitCode=1;});
}

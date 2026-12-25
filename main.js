const ready = dy.deferFeedReady();
(function(){
  "use strict";
  var cv = document.getElementById('cv'), ctx = cv.getContext('2d');
  var FONT = '"PingFang SC","Microsoft YaHei","Noto Sans SC",sans-serif';
  var W=0,H=0,DPR=1,safe=null;
  function fallbackSafe(){ return {left:W*0.06, top:H*0.15, right:W*0.94, bottom:H*0.78}; }
  function normSafe(snap){
    try{
      var s=snap&&snap.safeArea; if(!s) return null;
      var l,t,r,b;
      if(typeof s.width==='number'){ l=s.left||s.x||0; t=s.top||s.y||0; r=l+s.width; b=t+s.height; }
      else { l=s.left; t=s.top; r=s.right; b=s.bottom; }
      if([l,t,r,b].some(function(v){return typeof v!=='number'||isNaN(v);})) return null;
      if(r<=l||b<=t||r>W+2||b>H+2) return null;
      return {left:Math.max(0,l),top:Math.max(0,t),right:Math.min(W,r),bottom:Math.min(H,b)};
    }catch(e){ return null; }
  }
  function resize(){
    DPR=Math.min(window.devicePixelRatio||1,2);
    W=window.innerWidth; H=window.innerHeight;
    cv.width=Math.round(W*DPR); cv.height=Math.round(H*DPR);
    ctx.setTransform(DPR,0,0,DPR,0,0);
    if(!safe) safe=fallbackSafe();
  }
  window.addEventListener('resize',resize); resize();
  try{ if(window.dy&&dy.watchSafeArea) dy.watchSafeArea(function(snap){var s=normSafe(snap); if(s)safe=s;}); }catch(e){}

  // ---- 游戏规则 ----
  var STONES=[
    {name:'青石', hp:75,  c1:'#9fb4c0',c2:'#5d7684',c3:'#33454f', speed:0.85},
    {name:'花岗岩',hp:85, c1:'#c9b8a6',c2:'#8a7663',c3:'#4e4034', speed:1.05},
    {name:'金刚石',hp:95, c1:'#bfe3f2',c2:'#5f9db8',c3:'#274b5e', speed:1.25}
  ];
  var MAX_HAMMERS=12;
  var state='ready'; // ready|playing|shattering|done
  var stoneIdx=0, hp=STONES[0].hp, hammers=MAX_HAMMERS, used=0;
  var combo=0, bestCombo=0, perfects=0, broken=0, won=false;
  var power=0, powerDir=1, locked=false, lockUntil=0;
  var swingAt=-9999, shake=0, hitAt=-9999, rings=[], impact=null, stoneDropAt=0;
  var particles=[], floaters=[], muted=false, btnPressAt=0;
  var hint='12 锤砸碎 3 块大石，金色区暴击！';
  var bestUsed=0, archiveLoaded=false, isNewBest=false;

  try{
    if(window.dy&&dy.loadArchive){
      dy.loadArchive().then(function(res){
        if(res&&res.ok){ archiveLoaded=true;
          if(res.exist&&res.data){ var d=JSON.parse(res.data);
            if(d&&typeof d.bestUsed==='number') bestUsed=d.bestUsed|0; } }
      }).catch(function(){});
    }
  }catch(e){}
  function saveBest(){
    if(!archiveLoaded) return;
    try{ if(window.dy&&dy.saveArchive) dy.saveArchive(JSON.stringify({bestUsed:bestUsed})); }catch(e){}
  }

  function makePool(src,n){ var pool=[]; for(var i=0;i<n;i++){ try{pool.push(new Audio(src));}catch(e){} } return {pool:pool,idx:0}; }
  var sndWeak=makePool('audio/weak.mp3',3), sndGood=makePool('audio/good.mp3',4),
      sndPerfect=makePool('audio/perfect.mp3',3), sndShatter=makePool('audio/shatter.mp3',2),
      sndFinish=makePool('audio/finish.mp3',1);
  function play(p){ if(muted||!p.pool.length)return;
    try{ var a=p.pool[p.idx++%p.pool.length]; a.currentTime=0; var r=a.play(); if(r&&r.catch)r.catch(function(){}); }catch(e){} }
  function buzz(ms){ try{ if(window.dy&&dy.vibrateShort)dy.vibrateShort(); else if(navigator.vibrate)navigator.vibrate(ms); }catch(e){} }

  function layout(){
    var s=safe||fallbackSafe(), cx=W*0.5, safeH=s.bottom-s.top;
    var R=Math.min(W*0.34, safeH*0.205, 160);
    var btnW=Math.min(W*0.72,320), btnH=72;
    return { s:s, cx:cx, R:R,
      titleY:s.top+36, subY:s.top+64, hudY:s.top+98,
      cy:s.top+safeH*0.45,
      hpY:s.top+safeH*0.45+R+20,
      meterY:s.top+safeH*0.45+R+64, hintY:s.bottom-96,
      hitBtn:{x:cx-btnW/2,y:s.bottom-btnH-8,w:btnW,h:btnH},
      muteBtn:{x:34,y:s.top+24,r:24} };
  }
  function zoneOf(p){
    if(p>=78&&p<=90) return {k:'perfect',dmg:38,label:'暴击！'};
    if(p>90) return {k:'over',dmg:14,label:'用力过猛'};
    if(p>=45) return {k:'good',dmg:24,label:'好锤！'};
    return {k:'weak',dmg:8,label:'太轻了'};
  }
  function strike(){
    var now=performance.now();
    if(state==='done'||locked||now<lockUntil) return;
    if(state==='ready'){ state='playing'; hint='盯住金色区，点「砸！」'; }
    var z=zoneOf(power);
    used++; hammers--; swingAt=now; hitAt=now; btnPressAt=now; locked=true; lockUntil=now+330;
    var L=layout();
    impact={x:L.cx+(Math.random()*0.5-0.25)*L.R, y:L.cy-L.R*0.55};
    var bonus=(z.k==='perfect')?Math.min(combo*2,6):0;
    hp=Math.max(0,hp-z.dmg-bonus);
    if(z.k==='perfect'){ combo++; perfects++; bestCombo=Math.max(bestCombo,combo); shake=13; play(sndPerfect); buzz(45); }
    else if(z.k==='good'){ combo=0; shake=8; play(sndGood); buzz(25); }
    else { combo=0; shake=4; play(sndWeak); buzz(12); }
    spawnDebris(impact.x,impact.y,z.k);
    rings.push({x:impact.x,y:impact.y,r:8,life:1,gold:z.k==='perfect'});
    floaters.push({x:L.cx,y:L.cy-L.R*0.72,vy:-1.05,life:1.15,
      text:z.label+' 脆度-'+(z.dmg+bonus)+(combo>1?' 连击×'+combo:''),
      gold:z.k==='perfect'});
    if(hp<=0){
      broken++; state='shattering'; lockUntil=now+850;
      play(sndShatter); shake=16; buzz(60);
      spawnDebris(L.cx,L.cy,'shatter');
      setTimeout(function(){
        if(broken>=3){ finish(true); }
        else if(hammers<=0){ finish(false); }
        else { stoneIdx++; hp=STONES[stoneIdx].hp; state='playing'; stoneDropAt=performance.now();
          hint='第 '+(stoneIdx+1)+' 块「'+STONES[stoneIdx].name+'」，更硬了！'; locked=false; }
      },820);
    } else if(hammers<=0){
      setTimeout(function(){ finish(false); },420);
    }
    setTimeout(function(){ if(state==='playing') locked=false; },340);
  }
  function finish(w){
    won=w; state='done'; locked=false; play(sndFinish);
    if(w&&(bestUsed===0||used<bestUsed)){ bestUsed=used; isNewBest=true; saveBest(); }
  }
  function again(){
    stoneIdx=0; hp=STONES[0].hp; hammers=MAX_HAMMERS; used=0;
    combo=0; bestCombo=0; perfects=0; broken=0; won=false;
    particles=[]; floaters=[]; isNewBest=false; state='ready'; locked=false;
    hint='12 锤砸碎 3 块大石，金色区暴击！'; stoneDropAt=performance.now();
  }
  function spawnDebris(x,y,kind){
    var st=STONES[stoneIdx];
    var n=kind==='shatter'?70:(kind==='perfect'?34:(kind==='good'?22:10));
    for(var i=0;i<n;i++){
      var a=Math.random()*Math.PI*2, sp=1+Math.random()*(kind==='shatter'?6:4);
      particles.push({x:x,y:y,vx:Math.cos(a)*sp,vy:Math.sin(a)*sp-2.4,
        r:2+Math.random()*6,rot:Math.random()*3,vr:(Math.random()-0.5)*0.4,
        life:1,c:[st.c1,st.c2,st.c3,'#ffffff'][(Math.random()*4)|0]});
    }
  }
  function titleFor(){
    if(won&&used<=9) return ['大石碎胸口本尊','9 锤以内全碎，这手劲评论区没几个！'];
    if(won) return ['碎石匠','3 块全碎！你几锤碎的？评论区比一比'];
    if(broken===2) return ['就差一块','最后一块太硬了，再来一局盯金色区！'];
    if(broken===1) return ['石匠学徒','碎了一块，暴击区才是关键'];
    return ['锤子都抡冒烟了','别乱砸，等指针进金色区再点！'];
  }
  function posterLayout(){
    var L=layout(),s=L.s,cw=Math.min(W*0.86,360),ch=Math.min((s.bottom-s.top)*0.92,520);
    var x=L.cx-cw/2,y=s.top+((s.bottom-s.top)-ch)/2;
    return {x:x,y:y,w:cw,h:ch,againBtn:{x:x+22,y:y+ch-86,w:cw-44,h:64}};
  }
  cv.addEventListener('pointerdown',function(e){
    e.preventDefault();
    var rect=cv.getBoundingClientRect(),x=e.clientX-rect.left,y=e.clientY-rect.top;
    var L=layout(),m=L.muteBtn;
    if((x-m.x)*(x-m.x)+(y-m.y)*(y-m.y)<=(m.r+8)*(m.r+8)){ muted=!muted; return; }
    if(state==='done'){
      var ab=posterLayout().againBtn;
      if(x>=ab.x&&x<=ab.x+ab.w&&y>=ab.y&&y<=ab.y+ab.h) again();
      return;
    }
    var b=L.hitBtn;
    if(x>=b.x&&x<=b.x+b.w&&y>=b.y&&y<=b.y+b.h){ strike(); return; }
    var dx=x-L.cx,dy2=y-L.cy;
    if(dx*dx+dy2*dy2<L.R*L.R*1.3) strike();
  });

  function roundRect(x,y,w,h,r){
    ctx.beginPath(); ctx.moveTo(x+r,y); ctx.arcTo(x+w,y,x+w,y+h,r);
    ctx.arcTo(x+w,y+h,x,y+h,r); ctx.arcTo(x,y+h,x,y,r); ctx.arcTo(x,y,x+w,y,r); ctx.closePath();
  }
  function pill(cx,cy,text){
    ctx.font='700 16px '+FONT;
    var w=Math.max(104,ctx.measureText(text).width+34),h=36;
    roundRect(cx-w/2,cy-h/2,w,h,h/2);
    ctx.fillStyle='rgba(8,18,28,.6)'; ctx.fill();
    ctx.lineWidth=2; ctx.strokeStyle='rgba(255,209,102,.75)'; ctx.stroke();
    ctx.fillStyle='#ffe9c9'; ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.fillText(text,cx,cy+1); ctx.textBaseline='alphabetic';
  }
  // 确定性伪随机（纹理/裂纹每帧一致，不闪烁）
  function rnd(seed){ var x=Math.sin(seed*127.1+311.7)*43758.5453; return x-Math.floor(x); }

  function drawStone(L,now){
    var st=STONES[stoneIdx],R=L.R;
    var drop=Math.min(1,(now-stoneDropAt)/380);
    var ease=1-Math.pow(1-drop,3);
    var cy=L.cy-(1-ease)*130;
    var dmgRatio=1-hp/st.hp;
    var shrink=state==='shattering'?Math.max(0.25,1-(now-(lockUntil-850))/850*0.75):1;
    ctx.save();
    ctx.translate(L.cx+(shake?(Math.random()-0.5)*shake:0),cy);
    var sq=Math.max(0,1-(now-hitAt)/180)*0.07;
    ctx.scale(shrink*(1+sq),shrink*(1-sq));
    // 木架
    ctx.fillStyle='#6b4423';
    ctx.fillRect(-R*0.95,R*0.72,R*1.9,12);
    ctx.save(); ctx.rotate(0.5); ctx.fillRect(-R*0.85,R*0.62,14,R*0.62); ctx.restore();
    ctx.save(); ctx.rotate(-0.5); ctx.fillRect(R*0.85-14,R*0.62,14,R*0.62); ctx.restore();
    // 石体：不规则多边形
    var pts=[],N=11;
    for(var i=0;i<N;i++){
      var a=i/N*Math.PI*2-Math.PI/2;
      var rr=R*(0.86+rnd(stoneIdx*40+i)*0.24);
      pts.push([Math.cos(a)*rr,Math.sin(a)*rr*0.94]);
    }
    function path(){ ctx.beginPath(); ctx.moveTo(pts[0][0],pts[0][1]);
      for(var j=1;j<N;j++)ctx.lineTo(pts[j][0],pts[j][1]); ctx.closePath(); }
    var g=ctx.createRadialGradient(-R*0.4,-R*0.5,R*0.15,0,0,R*1.25);
    g.addColorStop(0,st.c1); g.addColorStop(0.55,st.c2); g.addColorStop(1,st.c3);
    path(); ctx.fillStyle=g; ctx.fill();
    ctx.lineWidth=3; ctx.strokeStyle='rgba(0,0,0,.35)'; ctx.stroke();
    // 切面
    for(var f=0;f<5;f++){
      ctx.beginPath();
      var fx=(rnd(stoneIdx*90+f*3)-0.5)*R*0.95, fy=(rnd(stoneIdx*90+f*3+1)-0.5)*R*0.9;
      ctx.moveTo(fx,fy); ctx.lineTo(fx+R*0.42,fy+R*0.16); ctx.lineTo(fx+R*0.12,fy+R*0.46); ctx.closePath();
      ctx.fillStyle=f%2?'rgba(255,255,255,.10)':'rgba(0,0,0,.12)'; ctx.fill();
    }
    // 纹理斑点
    for(var s2=0;s2<46;s2++){
      var sx=(rnd(stoneIdx*200+s2*2)-0.5)*R*1.55, sy=(rnd(stoneIdx*200+s2*2+1)-0.5)*R*1.45;
      if((sx*sx)/(R*R*0.72)+(sy*sy)/(R*R*0.62)>1) continue;
      ctx.beginPath(); ctx.arc(sx,sy,1.5+rnd(s2)*3.5,0,Math.PI*2);
      ctx.fillStyle=s2%3?'rgba(0,0,0,.16)':'rgba(255,255,255,.22)'; ctx.fill();
    }
    // 高光
    ctx.beginPath(); ctx.ellipse(-R*0.38,-R*0.5,R*0.34,R*0.16,-0.6,0,Math.PI*2);
    ctx.fillStyle='rgba(255,255,255,.26)'; ctx.fill();
    // 裂纹：随损伤生长，从顶部落点放射
    if(dmgRatio>0.08){
      var branches=Math.floor(2+dmgRatio*7);
      ctx.strokeStyle='rgba(12,16,20,.85)'; ctx.lineCap='round';
      for(var b2=0;b2<branches;b2++){
        var ba=Math.PI*(0.15+rnd(stoneIdx*300+b2)*0.7); // 向下放射
        var len=R*(0.35+dmgRatio*0.95)*(0.6+rnd(b2*7)*0.55);
        var x0=(rnd(b2*13)-0.5)*R*0.4, y0=-R*0.72;
        ctx.lineWidth=1.6+dmgRatio*2.6;
        ctx.beginPath(); ctx.moveTo(x0,y0);
        var seg=4;
        for(var q=1;q<=seg;q++){
          var t=q/seg;
          ctx.lineTo(x0+Math.cos(ba)*len*t+(rnd(b2*31+q)-0.5)*R*0.16,
                     y0+Math.sin(ba)*len*t);
        }
        ctx.stroke();
      }
    }
    // 名字刻字
    ctx.fillStyle='rgba(255,255,255,.85)';
    ctx.font='900 '+Math.min(30,R*0.26)+'px '+FONT;
    ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.shadowColor='rgba(0,0,0,.5)'; ctx.shadowBlur=5; ctx.shadowOffsetY=2;
    ctx.fillText(st.name,0,R*0.08);
    ctx.shadowBlur=0; ctx.shadowOffsetY=0; ctx.textBaseline='alphabetic';
    ctx.restore();
  }
  function drawHammer(L,now){
    var t=(now-swingAt)/330;
    var ang;
    if(t>=0&&t<1){ ang=-0.9+Math.sin(t*Math.PI)*1.25; } // 抡下再抬起
    else ang=-0.9+Math.sin(now*0.0022)*0.07;           // 待机摆动
    ctx.save();
    ctx.translate(L.cx+L.R*1.30,L.cy-L.R*1.34);
    ctx.rotate(ang);
    // 锤柄
    ctx.fillStyle='#8a5a2b'; roundRect(-7,0,14,L.R*1.15,7); ctx.fill();
    ctx.fillStyle='#6b4423'; roundRect(-7,L.R*0.8,14,L.R*0.35,7); ctx.fill();
    // 锤头
    var hw=L.R*0.88,hh=L.R*0.40;
    var g=ctx.createLinearGradient(-hw/2,0,hw/2,0);
    g.addColorStop(0,'#5a6b78'); g.addColorStop(0.5,'#aebfc9'); g.addColorStop(1,'#42525e');
    roundRect(-hw/2,-hh/2,hw,hh,10); ctx.fillStyle=g; ctx.fill();
    ctx.lineWidth=2.5; ctx.strokeStyle='rgba(0,0,0,.4)'; ctx.stroke();
    ctx.fillStyle='rgba(255,255,255,.45)'; roundRect(-hw/2+6,-hh/2+5,hw-12,hh*0.3,6); ctx.fill();
    ctx.restore();
  }
  function drawMeter(L){
    var w=Math.min(W*0.8,340),x=L.cx-w/2,y=L.meterY,h=26;
    ctx.font='700 14px '+FONT; ctx.fillStyle='#ffe9c9'; ctx.textAlign='center';
    ctx.fillText(hint,L.cx,y-12);
    var zones=[[0,45,'#54626e'],[45,78,'#3f9d63'],[78,90,'#ffd166'],[90,100,'#c0392b']];
    for(var i=0;i<zones.length;i++){
      var zx=x+w*zones[i][0]/100,zw=w*(zones[i][1]-zones[i][0])/100;
      ctx.fillStyle=zones[i][2];
      roundRect(zx+1,y,zw-2,h,7); ctx.fill();
    }
    ctx.lineWidth=2; ctx.strokeStyle='rgba(255,255,255,.65)';
    roundRect(x,y,w,h,8); ctx.stroke();
    var px=x+w*power/100;
    ctx.beginPath();
    ctx.moveTo(px,y-7); ctx.lineTo(px-9,y-19); ctx.lineTo(px+9,y-19); ctx.closePath();
    ctx.fillStyle='#ffffff'; ctx.fill();
    ctx.fillRect(px-2,y,4,h);
  }
  function wrapText(text,cx,y,maxW,lineH){
    var chars=text.split(''),line='',lines=[];
    for(var i=0;i<chars.length;i++){
      if(ctx.measureText(line+chars[i]).width>maxW&&line){lines.push(line);line=chars[i];}
      else line+=chars[i];
    }
    if(line)lines.push(line);
    for(var j=0;j<lines.length;j++)ctx.fillText(lines[j],cx,y+j*lineH);
  }
  function drawPoster(){
    ctx.fillStyle='rgba(6,12,20,.6)'; ctx.fillRect(0,0,W,H);
    var P=posterLayout(),cx=P.x+P.w/2;
    var grad=ctx.createLinearGradient(0,P.y,0,P.y+P.h);
    grad.addColorStop(0,'#fdf6e3'); grad.addColorStop(1,'#f3dfba');
    roundRect(P.x,P.y,P.w,P.h,24); ctx.fillStyle=grad; ctx.fill();
    ctx.lineWidth=4; ctx.strokeStyle='#8a5a2b'; ctx.stroke();
    ctx.textAlign='center';
    ctx.fillStyle='#5d4037'; ctx.font='900 25px '+FONT;
    ctx.fillText(won?'🏆 三块全碎！':'💥 还差一点',cx,P.y+52);
    ctx.fillStyle='#c0392b'; ctx.font='900 54px '+FONT;
    ctx.fillText(used+' 锤',cx,P.y+122);
    ctx.fillStyle='#5d4037'; ctx.font='700 17px '+FONT;
    ctx.fillText('碎了 '+broken+'/3 块 · 暴击 '+perfects+' 次 · 最高连击 ×'+Math.max(bestCombo,1),cx,P.y+160);
    var t=titleFor();
    ctx.fillStyle='#8a5a2b'; ctx.font='900 24px '+FONT;
    ctx.fillText('称号：'+t[0],cx,P.y+208);
    ctx.fillStyle='#7a5c3e'; ctx.font='600 15px '+FONT;
    wrapText(t[1],cx,P.y+242,P.w-56,23);
    for(var si=0;si<3;si++){
      var sx2=cx+(si-1)*74, sy2=P.y+322;
      ctx.beginPath(); ctx.arc(sx2,sy2,27,0,Math.PI*2);
      ctx.fillStyle=si<broken?'#b9c6cd':'#5d7684'; ctx.fill();
      ctx.lineWidth=2.5; ctx.strokeStyle='#8a5a2b'; ctx.stroke();
      ctx.fillStyle='#33454f'; ctx.font='900 17px '+FONT; ctx.textBaseline='middle';
      ctx.fillText(si<broken?'碎':'石',sx2,sy2+1); ctx.textBaseline='alphabetic';
      if(si<broken){ ctx.strokeStyle='#33454f'; ctx.lineWidth=2;
        ctx.beginPath(); ctx.moveTo(sx2-14,sy2-16); ctx.lineTo(sx2-2,sy2-2);
        ctx.lineTo(sx2-10,sy2+14); ctx.moveTo(sx2-2,sy2-2); ctx.lineTo(sx2+15,sy2+8); ctx.stroke(); }
    }
    ctx.fillStyle='#b3541e'; ctx.font='700 14px '+FONT;
    ctx.fillText(isNewBest?('🎉 新纪录！最少 '+bestUsed+' 锤全碎'):
      (bestUsed?('历史最佳 '+bestUsed+' 锤全碎 · 截图发评论区比一比'):'截图发评论区，你几锤碎的？'),
      cx,P.y+P.h-108);
    var ab=P.againBtn;
    roundRect(ab.x,ab.y+6,ab.w,ab.h,ab.h/2); ctx.fillStyle='#5d4037'; ctx.fill();
    var g2=ctx.createLinearGradient(0,ab.y,0,ab.y+ab.h);
    g2.addColorStop(0,'#f5a623'); g2.addColorStop(1,'#e07b1f');
    roundRect(ab.x,ab.y,ab.w,ab.h,ab.h/2); ctx.fillStyle=g2; ctx.fill();
    ctx.fillStyle='#fff6e3'; ctx.font='900 26px '+FONT; ctx.textBaseline='middle';
    ctx.fillText('再 砸 一 局',cx,ab.y+ab.h/2+1);
    ctx.textBaseline='alphabetic';
  }
  function draw(now){
    ctx.clearRect(0,0,W,H);
    var bg=ctx.createLinearGradient(0,0,0,H);
    bg.addColorStop(0,'#2c4a63'); bg.addColorStop(0.55,'#1b2a3a'); bg.addColorStop(1,'#101a26');
    ctx.fillStyle=bg; ctx.fillRect(0,0,W,H);
    var L=layout();
    // 夜空：星点+月亮+远山（确定性，不闪烁）
    for(var st2=0;st2<42;st2++){
      ctx.globalAlpha=0.25+rnd(st2*3)*0.55;
      ctx.fillStyle='#cfe6f5';
      ctx.beginPath(); ctx.arc(rnd(st2*3+1)*W,rnd(st2*3+2)*H*0.42,1+rnd(st2)*1.6,0,Math.PI*2); ctx.fill();
    }
    ctx.globalAlpha=1;
    ctx.beginPath(); ctx.arc(W*0.86,H*0.085,26,0,Math.PI*2);
    ctx.fillStyle='#f7e8bd'; ctx.fill();
    ctx.beginPath(); ctx.arc(W*0.86-11,H*0.078,22,0,Math.PI*2);
    ctx.fillStyle='#2c4a63'; ctx.fill();
    ctx.fillStyle='rgba(16,30,44,.75)';
    ctx.beginPath(); ctx.moveTo(0,H*0.62);
    ctx.lineTo(W*0.22,H*0.47); ctx.lineTo(W*0.42,H*0.60); ctx.lineTo(W*0.63,H*0.45);
    ctx.lineTo(W*0.84,H*0.59); ctx.lineTo(W,H*0.50); ctx.lineTo(W,H); ctx.lineTo(0,H);
    ctx.closePath(); ctx.fill();
    var glow=ctx.createRadialGradient(L.cx,L.cy,10,L.cx,L.cy,L.R*2.4);
    glow.addColorStop(0,'rgba(255,209,102,.30)'); glow.addColorStop(1,'rgba(255,209,102,0)');
    ctx.fillStyle=glow; ctx.fillRect(0,0,W,H);
    // 地面
    ctx.fillStyle='rgba(0,0,0,.28)';
    ctx.beginPath(); ctx.ellipse(L.cx,L.cy+L.R*1.02,L.R*1.35,L.R*0.16,0,0,Math.PI*2); ctx.fill();

    ctx.textAlign='center';
    ctx.fillStyle='#ffd166'; ctx.font='900 '+Math.min(44,W*0.11)+'px '+FONT;
    ctx.shadowColor='rgba(0,0,0,.5)'; ctx.shadowBlur=8; ctx.shadowOffsetY=3;
    ctx.fillText('一锤碎大石',L.cx,L.titleY);
    ctx.shadowBlur=0; ctx.shadowOffsetY=0;
    ctx.fillStyle='#ffe9c9'; ctx.font='600 '+Math.min(17,W*0.045)+'px '+FONT;
    ctx.fillText(state==='ready'?'点一下，砸碎它！':'金色区落锤，脆度掉得最快',L.cx,L.subY);
    pill(L.cx-82,L.hudY,'🔨 还剩 '+hammers+' 锤');
    pill(L.cx+68,L.hudY,'第 '+(Math.min(stoneIdx+1,3))+'/3 块');

    var m=L.muteBtn;
    ctx.beginPath(); ctx.arc(m.x,m.y,m.r,0,Math.PI*2);
    ctx.fillStyle='rgba(8,18,28,.6)'; ctx.fill();
    ctx.lineWidth=2; ctx.strokeStyle='rgba(255,209,102,.8)'; ctx.stroke();
    ctx.font='20px '+FONT; ctx.textAlign='center'; ctx.textBaseline='middle';
    ctx.fillStyle='#ffe9c9'; ctx.fillText(muted?'🔇':'🔊',m.x,m.y+1);
    ctx.textBaseline='alphabetic';

    drawStone(L,now);
    drawHammer(L,now);

    // 脆度条
    var st=STONES[stoneIdx],bw=Math.min(W*0.72,300),bx=L.cx-bw/2;
    ctx.font='700 14px '+FONT; ctx.fillStyle='#ffe9c9'; ctx.textAlign='center';
    ctx.fillText(st.name+' 脆度 '+hp+'/'+st.hp,L.cx,L.hpY-8);
    roundRect(bx,L.hpY,bw,14,7); ctx.fillStyle='rgba(255,255,255,.18)'; ctx.fill();
    var ratio=Math.max(0,hp/st.hp);
    if(ratio>0){ roundRect(bx,L.hpY,Math.max(14,bw*ratio),14,7);
      ctx.fillStyle=ratio>0.5?'#3f9d63':(ratio>0.25?'#f5a623':'#e74c3c'); ctx.fill(); }

    // 碎屑
    for(var j=particles.length-1;j>=0;j--){
      var p=particles[j]; p.x+=p.vx; p.y+=p.vy; p.vy+=0.28; p.rot+=p.vr; p.life-=0.02;
      if(p.life<=0){particles.splice(j,1);continue;}
      ctx.save(); ctx.globalAlpha=Math.max(p.life,0);
      ctx.translate(p.x,p.y); ctx.rotate(p.rot);
      ctx.fillStyle=p.c; ctx.fillRect(-p.r/2,-p.r/2,p.r,p.r*0.75);
      ctx.restore();
    }
    ctx.globalAlpha=1;
    for(var ri=rings.length-1;ri>=0;ri--){
      var rg=rings[ri]; rg.r+=3.4; rg.life-=0.07;
      if(rg.life<=0){rings.splice(ri,1);continue;}
      ctx.globalAlpha=Math.max(rg.life,0)*0.85;
      ctx.beginPath(); ctx.arc(rg.x,rg.y,rg.r,0,Math.PI*2);
      ctx.lineWidth=3.5; ctx.strokeStyle=rg.gold?'#ffd166':'#ffffff'; ctx.stroke();
    }
    ctx.globalAlpha=1;
    for(var k=floaters.length-1;k>=0;k--){
      var f=floaters[k]; f.y=Math.max(f.y+f.vy,L.hudY+36); f.life-=0.018;
      if(f.life<=0){floaters.splice(k,1);continue;}
      ctx.globalAlpha=Math.max(f.life,0);
      ctx.font='900 '+(f.gold?29:23)+'px '+FONT;
      ctx.fillStyle=f.gold?'#ffd166':'#fff6e3';
      ctx.strokeStyle='rgba(16,26,38,.9)'; ctx.lineWidth=4; ctx.textAlign='center';
      ctx.strokeText(f.text,f.x,f.y); ctx.fillText(f.text,f.x,f.y);
    }
    ctx.globalAlpha=1;

    if(state!=='done'){
      drawMeter(L);
      var b=L.hitBtn,pressed=(now-btnPressAt<120)?5:0;
      roundRect(b.x,b.y+8,b.w,b.h,b.h/2); ctx.fillStyle='#8a4d12'; ctx.fill();
      var grad=ctx.createLinearGradient(0,b.y+pressed,0,b.y+b.h+pressed);
      grad.addColorStop(0,'#ffd166'); grad.addColorStop(1,'#f08c1e');
      roundRect(b.x,b.y+pressed,b.w,b.h,b.h/2); ctx.fillStyle=grad; ctx.fill();
      ctx.fillStyle='#4a2405'; ctx.font='900 34px '+FONT; ctx.textBaseline='middle';
      ctx.fillText('砸 ！',L.cx,b.y+pressed+b.h/2+1);
      ctx.textBaseline='alphabetic';
    } else drawPoster();
  }
  var last=performance.now(),readySent=false;
  function loop(now){
    var dt=Math.min((now-last)/1000,0.05); last=now;
    if(!locked&&state!=='done'){
      power+=powerDir*dt*95*STONES[stoneIdx].speed;
      if(power>=100){power=100;powerDir=-1;}
      if(power<=0){power=0;powerDir=1;}
    }
    if(shake>0) shake=Math.max(0,shake-dt*46);
    draw(now);
    if(!readySent){readySent=true; try{ready();}catch(e){}}
    requestAnimationFrame(loop);
  }
  stoneDropAt=performance.now();
  requestAnimationFrame(loop);
  // QA 钩子（本地真玩验证用，不影响玩法）
  window.__qa={
    state:function(){return {state:state,hp:hp,hammers:hammers,used:used,broken:broken,
      stoneIdx:stoneIdx,power:power,combo:combo,perfects:perfects,won:won};},
    setPower:function(p){power=p;},
    strike:strike, again:again
  };
})();

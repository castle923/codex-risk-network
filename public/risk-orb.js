import icons from './vendor/risk-icons.js'

// Reuse the list's service icons as vector paths at any canvas pixel ratio.
const glyphs=new Map()
function glyph(name){
  if(glyphs.has(name))return glyphs.get(name)
  const path=new Path2D()
  for(const [tag,a] of icons[name]??icons.waypoints){
    if(tag==='path')path.addPath(new Path2D(a.d))
    if(tag==='rect')path.roundRect(+a.x,+a.y,+a.width,+a.height,+a.rx)
    if(tag==='circle'||tag==='ellipse'){
      const rx=+(a.rx??a.r), ry=+(a.ry??a.r)
      path.moveTo(+a.cx+rx,+a.cy)
      path.ellipse(+a.cx,+a.cy,rx,ry,0,0,TAU)
    }
  }
  glyphs.set(name,path)
  return path
}

// The globe is an animated 3D point cloud. Seven interactive markers and
// their dependency paths are rendered separately, outside the globe.
const TAU=Math.PI*2, {cos,sin,sqrt}=Math
const palette={normal:'#61d7bc',warning:'#ffbd63',critical:'#ff6b83',unknown:'#a0acc1'}
const globeR=.565
function generator(seed){
  return ()=>((seed=Math.imul(seed,1664525)+1013904223>>>0)/4294967296)
}
function surface(){
  const rand=generator(413)
  function polar(a,h,r){
    const k=sqrt(Math.max(0,1-h*h))*r
    return [cos(a)*k,h*r,sin(a)*k]
  }
  const vertices=[],dust=[],links=[],loops=[]
  for(let i=0;i<292;i++){
    const angle=rand()*TAU
    const h=rand()*2-1
    vertices.push(polar(angle,h,1-rand()**2*.19))
  }
  for(let i=0;i<vertices.length;i++){
    const a=vertices[i], near=[]
    for(let j=0;j<vertices.length;j++){
      if(i===j)continue
      const b=vertices[j]
      const d=(a[0]-b[0])**2+(a[1]-b[1])**2+(a[2]-b[2])**2
      near.push([j,d])
    }
    near.sort((a,b)=>a[1]-b[1])
    near.slice(0,5).forEach(([j,d])=>{if(j>i&&d<.21)links.push([i,j])})
    if(i%6===0)links.push([i,near[18][0]])
  }
  // A fine, tilted weave, broken into patches so it remains translucent.
  for(let row=1;row<96;row++){
    const lat=(row/96-.5)*Math.PI, count=Math.ceil(cos(lat)*210)
    for(let j=0;j<count;j++){
      const a=j*TAU/count
      const coverage=sin(4*a+2*lat)+cos(6*a-8*lat)+.7*sin(11*lat-3*a)
      if(coverage<.1+rand()*1.35)continue
      dust.push(polar(a,sin(lat),.989))
    }
  }
  for(let j=0;j<900;j++)dust.push(polar(TAU*rand(),rand()*2-1,.18+rand()**.46*.85))
  for(let i=0;i<23;i++){
    const a=i*2.4, tilt=.38+rand()*1.09, ct=cos(tilt),st=sin(tilt)
    const length=i<6?1.04+.045*i:.87+rand()*.15
    const line=[]
    for(let k=0;k<=104;k++){
      const t=k*TAU/104
      line.push([length*(cos(t)*cos(a)-sin(t)*sin(a)*ct),length*(cos(t)*sin(a)+sin(t)*cos(a)*ct),length*sin(t)*st])
    }
    loops.push({line,offset:rand(),speed:.026+rand()*.066})
  }
  return {vertices,dust,links,loops}
}
function mist(ctx,x,y,r,stops){
  const g=ctx.createRadialGradient(x,y,0,x,y,r)
  for(const [k,c] of stops)g.addColorStop(k,c)
  ctx.fillStyle=g
  ctx.fillRect(x-r,y-r,2*r,2*r)
}
function backdrop(ctx,w,h,r){
  ctx.translate(w/2,h/2)
  const rand=generator(103)
  mist(ctx,0,0,r*1.64,[[0,'#2459db42'],[.63,'#1950b718'],[1,'#0f327300']])
  for(let k=0;k<Math.min(1400,w*h/450);k++){
    const x=(rand()-.5)*w, y=(rand()-.5)*h
    const size=.4+rand()**3*1.3
    ctx.fillStyle=size>1.4?'#8ab5fc60':'#88b7ff35'
    ctx.fillRect(x,y,size,size)
  }
  ctx.lineWidth=.78
  for(const [ratio,ink,pattern] of [[1.055,'#789bea2a',[1,6]],[.849,'#729cf23a',[]],[.784,'#849dff40',[2,5]]]){
    ctx.strokeStyle=ink
    ctx.setLineDash(pattern)
    ctx.beginPath();ctx.arc(0,0,r*ratio,0,TAU);ctx.stroke()
  }
  ctx.setLineDash([])
  const radius=r*globeR
  mist(ctx,0,0,radius*1.48,[[0,'#071c4b'],[.54,'#0d3172'],[.65,'#2251aa'],[.682,'#517eff74'],[.8,'#276dff23'],[1,'#1968fc00']])
  ctx.save()
  ctx.beginPath();ctx.arc(0,0,radius,0,TAU);ctx.clip()
  mist(ctx,radius*.26,radius*.2,radius*1.32,[[0,'#051434'],[.48,'#071e4cef'],[.78,'#143e92d9'],[1,'#135abb55']])
  mist(ctx,-radius*.55,-radius*.77,radius*.94,[[0,'#6ad6ff60'],[.6,'#2278ff21'],[1,'#2278ff00']])
  mist(ctx,radius*.68,radius*.72,radius*.82,[[0,'#785bff55'],[1,'#6448ff00']])
  ctx.restore()
  const rim=ctx.createLinearGradient(-radius,-radius,radius,radius)
  rim.addColorStop(0,'#5ba3ff33');rim.addColorStop(.18,'#9de7ffee');rim.addColorStop(.42,'#528aff77')
  rim.addColorStop(.7,'#6386ff55');rim.addColorStop(.89,'#9eaeffff');rim.addColorStop(1,'#5881ff44')
  ctx.strokeStyle=rim;ctx.lineWidth=1.15
  ctx.beginPath();ctx.arc(0,0,radius,0,TAU);ctx.stroke()
}

// Satellites share one low-density sphere. Keep the mesh sparse enough that
// its edges are visible under a service glyph even at a 38 px diameter.
const satelliteTones={
  normal:  {deep:'#051845',mid:'#0c55b7',line:'#58b6ff',light:'#91f7ff'},
  warning: {deep:'#261833',mid:'#a0441e',line:'#ffab4a',light:'#ffea9c'},
  critical:{deep:'#280e32',mid:'#a81850',line:'#ff5477',light:'#ffc2c3'},
  unknown: {deep:'#101a31',mid:'#3c4c68',line:'#829cbe',light:'#d0e0f5'}
}
function satelliteMesh(){
  const rand=generator(2031)
  const points=Array.from({length:76},(_,i)=>{
    const lat=(i+.5)/76*2-1, lon=i*2.399963+(rand()-.5)*.26
    const width=sqrt(1-lat*lat)
    return [width*cos(lon),lat,width*sin(lon)]
  })
  const links=[]
  points.forEach(([x,y,z],i)=>{
    // For unit vectors, a larger dot product means a shorter connection.
    const nearby=points.map(([a,b,c],j)=>({j,dot:a*x+b*y+c*z}))
    nearby.sort((a,b)=>b.dot-a.dot)
    for(const {j} of nearby.slice(1,7))if(j>i)links.push([i,j])
  })
  return {points,links}
}

export function createRiskOrb(canvas, onSelect = () => {}, onExperiment) {
  const ctx = canvas.getContext('2d');
  const background=document.createElement('canvas')
  const mesh=surface()
  let w = 0, h = 0, r = 1, scale = 1, dpr = 1, marker = 12;
  let active = 1, hover = 0, pointer = null, drag = null, yaw = 0, pitch = .12, clock = 0;
  let frame = 0, previous = null, paused = false, visible = true, destroyed = false;
  let targets = [], nodes = [];
  let lastTap = null, touched = 0, touchTimer, changed = null;
  const canExperiment = typeof onExperiment === 'function';
  const labels = {normal:'정상', warning:'주의', critical:'위험', unknown:'미확인'};
  const numeric = new Intl.NumberFormat('ko-KR', {maximumSignificantDigits:8});
  const colors=palette;
  const family = getComputedStyle(canvas).fontFamily || '"Malgun Gothic", sans-serif';
  const previousCursor = canvas.style.cursor, previousTouch = canvas.style.touchAction;
  // Leave vertical scrolling available on small touch screens.
  canvas.style.touchAction = 'pan-y';

  function circle(x, y, size) {
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TAU);
  }
  const star=document.createElement('canvas')
  star.width=star.height=64
  mist(star.getContext('2d'),32,32,32,[[0,'#ffffff'],[.075,'#dcfaff'],[.16,'#73d5ffcb'],[.38,'#3486ff60'],[1,'#1265ff00']])
  function shine(x,y,radius,alpha){
    ctx.globalAlpha=alpha
    ctx.drawImage(star,x-radius,y-radius,radius*2,radius*2)
    ctx.globalAlpha=1
  }
  function drawSurface(){
    const a=yaw+.105*clock, b=pitch+.2*sin(clock*.13)
    const ca=cos(a),sa=sin(a),cb=cos(b),sb=sin(b),cr=.914,sr=-.406
    const radius=r*globeR
    function project(p){
      const u=p[0]*ca-p[2]*sa, depth=p[2]*ca+p[0]*sa
      const v=p[1]*cb-depth*sb, z=depth*cb+p[1]*sb
      return {x:(u*cr-v*sr)*radius,y:(v*cr+u*sr)*radius,z}
    }
    ctx.save()
    ctx.globalCompositeOperation='lighter'
    ctx.fillStyle='#73bfffa6'
    for(const p of mesh.dust){
      const q=project(p)
      if(q.z<-.1)continue
      const side=scale*(.85+.5*q.z)
      ctx.fillRect(q.x,q.y,side,side)
    }
    const pts=mesh.vertices.map(project)
    const tracks=mesh.loops.map(o=>o.line.map(project))
    const strokes=Array.from({length:6},()=>new Path2D())
    function segment(a,b,weight=0){
      const index=Math.max(0,Math.min(5,Math.floor(2.2+1.65*(a.z+b.z)+weight)))
      const line=strokes[index]
      line.moveTo(a.x,a.y)
      line.lineTo(b.x,b.y)
    }
    for(const [i,j] of mesh.links)segment(pts[i],pts[j],.1)
    tracks.forEach((path,i)=>{
      for(let j=1;j<path.length;j++)segment(path[j-1],path[j],sin(j*.10+i+clock*.26)*.98-.48)
    })
    const inks=['#385eba22','#3b70d535','#468dff51','#489cff69','#58adff7a','#78ceff9c']
    strokes.forEach((path,i)=>{
      ctx.lineWidth=(.5+i*.065)*scale
      ctx.strokeStyle=inks[i]
      ctx.stroke(path)
    })
    pts.forEach(({x,y,z},i)=>{
      if(z<-.2&&i%2)return
      const hot=i%7===0, pulse=.5+.5*sin(i*1.32+clock*1.41)
      if(hot)shine(x,y,scale*(7+pulse*7),.63+z*.33)
      ctx.fillStyle=z<-.2?'#599aff75':hot?'#ceffff':'#8ad4ffdc'
      circle(x,y,scale*(hot?1.48+.4*pulse:.56+pulse*.55))
      ctx.fill()
    })
    tracks.forEach((path,i)=>{
      const loop=mesh.loops[i], pos=((loop.offset+clock*loop.speed)%1)*104
      const n=Math.floor(pos), frac=pos-n
      const first=path[n],next=path[n+1]
      const x=first.x+(next.x-first.x)*frac,y=first.y+(next.y-first.y)*frac
      if(first.z<-.4)return
      ctx.beginPath();ctx.moveTo(x,y)
      for(let j=0;j<4;j++){
        const p=path[(n-j+104)%104]
        ctx.lineTo(p.x,p.y)
      }
      ctx.lineWidth=1.05*scale
      ctx.strokeStyle=first.z>0?'#65cfffad':'#508dff59'
      ctx.stroke()
      shine(x,y,scale*(10+first.z*6),.68+first.z*.25)
    })
    ctx.restore()
  }
  function locate(node) {
    const i=node.id-1
    const theta=-TAU/4+i*TAU/7
    const radius=r*.849
    return {...node,theta,radius,x:radius*cos(theta),y:radius*sin(theta),
      color:colors[node.severity]||colors.unknown}
  }

  const satellite=satelliteMesh()
  function drawShell(id,radius,tone){
    const angle=id*2.4+yaw+clock*(.20+.019*id)
    const tilt=pitch+id*.58+.17*sin(clock*.4+id)
    const ca=cos(angle),sa=sin(angle),cb=cos(tilt),sb=sin(tilt)
    const points=satellite.points.map(([x,y,z])=>{
      const u=x*ca-z*sa, d=z*ca+x*sa
      return {x:radius*u,y:radius*(y*cb-d*sb),z:d*cb+y*sb}
    })
    // The faint rear hemisphere shows through as a second, moving layer.
    const front=new Path2D(), back=new Path2D()
    for(const [i,j] of satellite.links){
      const a=points[i],b=points[j], path=a.z+b.z>0?front:back
      path.moveTo(a.x,a.y)
      path.lineTo(b.x,b.y)
    }
    ctx.save()
    ctx.globalCompositeOperation='lighter'
    ctx.lineWidth=Math.max(.48,radius*.022)
    ctx.strokeStyle=tone.line+'27'
    ctx.stroke(back)
    ctx.strokeStyle=tone.light+'70'
    ctx.stroke(front)
    ctx.fillStyle=tone.light
    const size=Math.max(1.1,radius*.053)
    points.forEach(({x,y,z},i)=>{
      if(z<-.15||z>.94)return
      ctx.fillRect(x-size/2,y-size/2,size,size)
      if(i%6===0)shine(x,y,radius*.32,.68+.3*sin(clock*1.7+i+id))
    })
    ctx.restore()
  }

  function drawMarker(hub){
    const {x,y,id,color}=hub
    const selected=active===id, lit=hover===id||selected
    const radius=marker*(lit?1.045:1)
    const tone=satelliteTones[hub.severity]||satelliteTones.unknown
    if(!paused && selected && changed?.id===id){
      const t=(clock-changed.time)/.85
      if(t>=1)changed=null
      else{
        circle(x,y,radius+4+t*22*scale)
        ctx.lineWidth=1.5
        ctx.strokeStyle=color
        ctx.globalAlpha=(1-t)**2
        ctx.stroke()
        ctx.globalAlpha=1
      }
    }
    ctx.save()
    ctx.translate(x,y)
    mist(ctx,0,0,radius*2.02,[[0,tone.mid+'a8'],[.45,tone.line+(lit?'85':'4e')],[.57,tone.mid+'55'],[1,tone.mid+'00']])
    circle(0,0,radius)
    // Offset the shadow to match the central globe's upper-left light.
    const body=ctx.createRadialGradient(radius*.24,radius*.28,0,0,0,radius)
    body.addColorStop(0,tone.deep)
    body.addColorStop(.45,tone.deep)
    body.addColorStop(.93,tone.mid)
    body.addColorStop(1,tone.line)
    ctx.fillStyle=body
    ctx.fill()
    ctx.save()
    ctx.clip()
    mist(ctx,-radius*.48,-radius*.68,radius*.87,[[0,tone.light+'63'],[.6,tone.line+'21'],[1,tone.mid+'00']])
    ctx.restore()
    drawShell(id,radius,tone)

    // A slanted arc and traveling highlight just above the surface.
    const slant=-.63+.29*sin(id*3.7)
    const phase=id*1.76+clock*.47
    ctx.save()
    ctx.rotate(slant)
    ctx.beginPath()
    ctx.ellipse(0,0,radius*1.19,radius*.67,0,0,TAU)
    ctx.lineWidth=.8
    ctx.strokeStyle=tone.light+'85'
    ctx.stroke()
    ctx.beginPath()
    ctx.ellipse(0,0,radius*1.19,radius*.67,0,phase-.53,phase)
    ctx.strokeStyle=tone.light
    ctx.lineWidth=1.1
    ctx.stroke()
    ctx.globalCompositeOperation='lighter'
    shine(radius*1.19*cos(phase),radius*.67*sin(phase),radius*.36,.98)
    ctx.restore()

    const rim=ctx.createLinearGradient(-radius,-radius,radius,radius)
    rim.addColorStop(0,tone.line+'80')
    rim.addColorStop(.16,'#e2fbff')
    rim.addColorStop(.41,tone.line+'50')
    rim.addColorStop(.74,color+'96')
    rim.addColorStop(.88,tone.light)
    rim.addColorStop(1,tone.line+'5c')
    circle(0,0,radius)
    ctx.lineWidth=.93
    ctx.strokeStyle=rim
    ctx.stroke()
    if(lit){
      ctx.lineCap='round'
      ctx.strokeStyle=selected?color:tone.light
      ctx.lineWidth=selected?1.8:1
      for(const side of [0,Math.PI]){
        ctx.beginPath()
        ctx.arc(0,0,radius+5.3,side-.96,side+.96)
        ctx.stroke()
      }
    }
    // Keep the service symbol upright, readable and free from mesh shimmer.
    mist(ctx,0,0,radius*.89,[[0,tone.deep+'c0'],[.5,tone.deep+'9a'],[.79,tone.deep+'41'],[1,tone.deep+'00']])
    const glyphScale=radius*.94/24
    ctx.scale(glyphScale,glyphScale)
    ctx.translate(-12,-12)
    ctx.lineCap='round'
    ctx.lineJoin='round'
    ctx.strokeStyle=tone.deep+'e0'
    ctx.lineWidth=4
    ctx.stroke(glyph(hub.icon))
    ctx.strokeStyle='#f3fbff'
    ctx.lineWidth=Math.max(1.8,1.56/glyphScale)
    ctx.stroke(glyph(hub.icon))
    ctx.restore()
  }
  function shorten(text,max){
    if(ctx.measureText(text).width<=max)return text
    const chars=Array.from(text)
    while(chars.length && ctx.measureText(chars.join('')+'…').width>max)chars.pop()
    return chars.join('')+'…'
  }
  function read(hub){
    return Number.isFinite(hub.value)?numeric.format(hub.value)+hub.unit:'미수신'
  }
  function labelSize(){ return Math.round(Math.min(16,Math.max(12,r*.064))) }
  function drawLabel(hub) {
    const {name,id,color,x,y}=hub, lit=active===id||hover===id
    const top=id===1, bottom=id===4||id===5
    const font=labelSize()
    const small=font-1, line=font+4
    const number=String(id).padStart(2,'0')
    const heading='620 '+font+'px '+family, secondary='550 '+small+'px '+family
    const tag='650 '+(font-2)+'px Manrope,Arial,sans-serif'
    // Keep both pairs on the same layout even when their names differ.
    const compact=w<345
    const outside=!top&&!bottom&&w/2-r*(y<0 ? .666 : .83)-marker>font*6.6+14
    const single=top||(!outside&&h<334&&w>=345)
    const room=top?w-28:outside?w/2-Math.abs(x)-marker-21:
      Math.min(w/2-18,(bottom?r*.91:r*.67)+Math.max(0,w/2-r))
    const indent=!top&&compact?0:font*1.56
    ctx.font=heading
    const title=shorten(name,Math.max(25,room-indent))
    const mainWidth=Math.ceil(ctx.measureText(title).width)+indent
    ctx.font=secondary
    const reading=read(hub)
    const metric=hub.metric+' '
    const numberWidth=Math.ceil(ctx.measureText(reading).width)
    const fullWidth=ctx.measureText(metric).width+numberWidth
    const showMetric=!single&&!compact&&fullWidth<=room*1.08&&numberWidth<room*.68
    const caption=(showMetric?metric:'')+reading
    const secondWidth=Math.min(Math.ceil(ctx.measureText(caption).width),room)
    const inline=single && mainWidth+numberWidth+9<=room
    const width=single?mainWidth+(inline?9+numberWidth:0):Math.max(mainWidth,secondWidth)
    const height=line*(single?1:2)
    const side=x<0?-1:1
    const offset=outside ? width/2+marker+13 : bottom ? 0 : marker+7
    const column=Math.min(w/2-width/2-8,Math.max(width/2+5,Math.abs(x)+offset))
    const center=top?0:side*column
    const left=Math.round(center-width/2)
    const position=y+(y<0?-1:1)*(outside?3:marker+8+height/2)
    const start=Math.round(Math.max(-h/2+4,Math.min(h/2-height-4,position-height/2)))
    hub.box={left:left-5,top:start-4,width:width+10,height:height+8}
    ctx.textAlign='left'
    ctx.textBaseline='middle'
    ctx.lineJoin='round'
    ctx.strokeStyle='#09132a'
    ctx.lineWidth=3.4
    function text(str,dx,dy,ink,style,max=room){
      ctx.font=style
      ctx.strokeText(str,dx,dy,max)
      ctx.fillStyle=ink
      ctx.fillText(str,dx,dy,max)
    }
    const first=outside?(side>0?left:left+width-mainWidth):single?left:left+(width-mainWidth)/2
    const baseline=start+line/2
    if(indent)text(number,first,baseline,'#97b0d4',tag)
    text(title,first+indent,baseline,lit?color:'#f0f5ff',heading)
    if(inline)text(reading,first+mainWidth+9,baseline,color,secondary)
    if(!single){
      const second=outside?(side>0?left:left+width-secondWidth):left+(width-secondWidth)/2
      if(showMetric)text(metric,second,baseline+line,'#acc0dc',secondary,Math.max(1,secondWidth-numberWidth))
      text(reading,second+secondWidth-Math.min(secondWidth,numberWidth),baseline+line,color,secondary,secondWidth)
    }
  }

  // Render user-entered strings as canvas text, never as markup. Keep the
  // popup inside the ring, away from the marker under the pointer or finger.
  function drawTip(hub) {
    if (!hub || w < 138 || h < 104) return;
    const {name,color,score,value,severity}=hub
    const width=Math.min(w-12,Math.max(186,Math.min(236,r*1.16)))
    const history=hub.history
    const chart=history.length>1&&Number.isFinite(value)&&h>248
    const height=66+(chart?36:0)+(canExperiment?26:0)
    const left=Math.round(-width/2), top=Math.round(-height/2)
    ctx.save()
    ctx.translate(left,top)
    ctx.beginPath()
    ctx.roundRect(.5,.5,width,height,12)
    ctx.fillStyle='#0d182cf7'
    ctx.shadowColor='#020919ad';ctx.shadowBlur=16
    ctx.fill()
    ctx.shadowBlur=0
    ctx.lineWidth=1;ctx.strokeStyle=color+'85';ctx.stroke()
    ctx.textBaseline='middle';ctx.textAlign='left'
    ctx.font='620 14px '+family
    ctx.fillStyle='#f3f6ff'
    ctx.fillText(shorten(name,width-96),14,19)
    ctx.textAlign='right'
    ctx.fillStyle=color;ctx.font='600 12px '+family
    ctx.fillText((labels[severity]||labels.unknown)+(Number.isFinite(score)?' · '+score+'점':''),width-14,19)
    ctx.textAlign='left';ctx.fillStyle='#aec3de';ctx.font='500 12px '+family
    ctx.fillText(shorten(hub.metric,width*.47),14,45)
    ctx.textAlign='right';ctx.font='650 15px '+family;ctx.fillStyle='#fff'
    ctx.fillText(read(hub),width-14,45,width*.53-32)
    if(chart){
      const hi=Math.max(...history),lo=Math.min(...history)
      const y=v=>hi===lo?73:86-26*(v-lo)/(hi-lo)
      ctx.beginPath()
      history.forEach((v,i)=>ctx.lineTo(14+(width-28)*i/(history.length-1),y(v)))
      ctx.lineJoin='round';ctx.lineWidth=1.75;ctx.strokeStyle=color;ctx.stroke()
      circle(width-14,y(value),2.8)
      ctx.fillStyle=color;ctx.fill()
    }
    if(canExperiment){
      ctx.fillStyle='#283750';ctx.fillRect(14,height-29,width-28,1)
      ctx.textAlign='center';ctx.font='500 11.5px '+family;ctx.fillStyle='#adc1e2'
      ctx.fillText(touched?'두 번 탭으로 가상 실험':'더블클릭으로 가상 실험',width/2,height-14)
    }
    ctx.restore()
  }

  // Ordered edges represent real upstream → downstream relationships.
  // A polar arc routed around the core leaves both ends visible.
  function drawFlow(source,target,focus) {
    const angle = Math.atan2(sin(target.theta-source.theta),cos(target.theta-source.theta));
    const color = source.severity==='normal'?'#7fbcff':source.color;
    const direct = focus===source.id || focus===target.id;
    const bend = (angle > 0 ? .28 : .18) * r * Math.min(1,Math.abs(angle)*.65);
    function at(t) {
      const a=source.theta+angle*t;
      const d=source.radius*(1-t)+target.radius*t-bend*sin(Math.PI*t);
      return {x:d*cos(a),y:d*sin(a)};
    }
    ctx.beginPath();
    ctx.moveTo(source.x,source.y);
    for (let k=1;k<=36;k++){
      const p=at(k/36);
      ctx.lineTo(p.x,p.y);
    }
    if(direct){
      ctx.lineWidth=5*scale
      ctx.strokeStyle=color+'25'
      ctx.stroke()
    }
    ctx.lineWidth=direct?1.8:1;
    ctx.strokeStyle=color+(direct?'ff':'80')
    ctx.stroke()
    if(!direct)return
    // Leave the arrow visible even when paused in reduced-motion mode.
    const margin=Math.min(.4,(marker+10)/(r*.58*Math.abs(angle)));
    const progress=margin + (1-2*margin)*((clock*.3 + source.id*.18 + target.id*.43)%1);
    const head=at(progress);
    const next=at(progress+.01);

    ctx.save();
    ctx.translate(head.x,head.y);
    ctx.rotate(Math.atan2(next.y-head.y,next.x-head.x));
    ctx.scale(scale,scale);
    ctx.shadowColor=color;ctx.shadowBlur=7;
    ctx.beginPath();
    ctx.moveTo(-4,-4);
    ctx.lineTo(4,0);
    ctx.lineTo(-4,4);
    ctx.lineWidth = 2.1;
    ctx.strokeStyle='#f1f8ff';
    ctx.stroke();
    ctx.restore();
  }

  function draw() {
    if (!w || !h || destroyed) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(background, 0,0,w,h);
    ctx.translate(w / 2, h / 2);
    drawSurface()
    targets = nodes.map(locate);
    const index = new Map(targets.map(t=>[t.id,t]));
    const focus = active;
    for (const highlighted of [false,true]) {
      for (const target of targets) for (const id of target.dependsOn) {
        const source = index.get(id);
        if (!source || source===target || (id===focus || target.id===focus)!==highlighted) continue;
        drawFlow(source,target,focus);
      }
    }
    targets.forEach(drawLabel);
    targets.forEach(drawMarker);
    if (pointer) updateHover();
    if (!drag) drawTip(index.get(hover || touched));
  }
  function update(now) {
    frame = 0;
    if (!visible || document.hidden || destroyed || !w || !h) return;
    if (previous === null || now - previous >= 32) {
      if (previous !== null) clock += Math.min(now - previous, 100) / 1000;
      previous = now;
      draw();
    }
    if (!paused && !drag) frame = requestAnimationFrame(update);
  }
  function refresh() {
    if (destroyed) return;
    cancelAnimationFrame(frame);
    previous = null;
    frame = requestAnimationFrame(update);
  }
  function clearTouch() {
    clearTimeout(touchTimer);
    touched = 0;
  }
  function resize() {
    lastTap = null;
    clearTouch();
    pointer = null;
    hover = 0;
    if (!drag) canvas.style.cursor = 'grab';
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = background.width = Math.round(w*dpr);
    canvas.height = background.height = Math.round(h*dpr);
    r = Math.min(w * .435, h * .47, Math.max(5,(h * .5 - 52) / .849));
    scale = Math.max(.78, Math.min(1.34, r / 225));
    const topRoom=h/2-r*.849-labelSize()-10
    marker=Math.min(35,Math.max(19,r*.123),r*.16,Math.max(1,topRoom/1.045))
    const bg = background.getContext('2d');
    bg.scale(dpr,dpr);
    backdrop(bg,w,h,r);
    // Assigning canvas.width clears its pixels. Paint in this same resize
    // cycle, even when paused or waiting for a new visibility observation.
    draw();
    refresh();
  }
  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * w / rect.width - w / 2;
    const y = (e.clientY - rect.top) * h / rect.height - h / 2;
    return {x,y};
  }
  function hit({x,y}) {
    return targets.find(p => Math.hypot(x-p.x,y-p.y) <= marker + 8)?.id ||
      targets.find(({box:b}) => b && x>=b.left && x<=b.left+b.width &&
          y>=b.top && y<=b.top+b.height)?.id || 0;
  }
  function updateHover() {
    const next = pointer ? hit(pointer) : 0;
    if (next !== hover) {
      hover = next;
      canvas.style.cursor = hover ? 'pointer' : 'grab';
      return true;
    }
    return false;
  }
  function pointDown(e) {
    if (e.button !== 0 || e.isPrimary === false || drag) return;
    clearTouch();
    canvas.setPointerCapture(e.pointerId);
    pointer = null;
    hover = 0;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, start:hit(localPoint(e)), moved:false};
    canvas.style.cursor = 'grabbing';
    refresh();
  }
  function pointMove(e) {
    if (drag) {
      if (e.pointerId !== drag.id) return;
      const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
      if (Math.hypot(dx,dy) > (e.pointerType === 'touch' ? 9 : 5)) drag.moved = true;
      if (!drag.moved) return;
      yaw = drag.yaw - dx/r;
      pitch = drag.pitch - dy/r;
      hover = 0;
      refresh();
      return;
    }
    if (e.pointerType === 'touch') return;
    if (touched) { clearTouch(); refresh(); }
    pointer = e.type === 'pointerleave' ? null : localPoint(e);
    if (updateHover()) refresh();
  }
  function pointUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const touch = e.pointerType === 'touch';
    const choice = !drag.moved && e.type === 'pointerup' &&
      Math.hypot(e.clientX-drag.x,e.clientY-drag.y) <= (touch ? 9 : 5) && drag.start;
    drag = null;
    canvas.style.cursor = 'grab';
    hover = 0;
    refresh();
    if (!choice) {
      lastTap = null;
      return;
    }
    const double = canExperiment && lastTap?.id === choice && lastTap.type === e.pointerType &&
      e.timeStamp-lastTap.time <= 440 &&
      Math.hypot(e.clientX-lastTap.x,e.clientY-lastTap.y) <= (touch ? 28 : 12);
    lastTap = double ? null : {id:choice, type:e.pointerType, time:e.timeStamp, x:e.clientX, y:e.clientY};
    if (!double && touch) {
      touched = choice;
      touchTimer = setTimeout(() => { touched = 0; refresh(); }, 3400);
    } else if (!double) {
      pointer = localPoint(e);
      updateHover();
    }
    active = choice;
    onSelect(choice);
    if (double) onExperiment(choice);
  }
  const listeners = {
    pointerdown:pointDown, pointermove:pointMove, pointerleave:pointMove,
    pointerup:pointUp, pointercancel:pointUp, lostpointercapture:pointUp
  };
  for (const [event, fn] of Object.entries(listeners)) canvas.addEventListener(event, fn);
  const sizing = new ResizeObserver(resize);
  const visibility = new IntersectionObserver(entries => {
    visible = entries.at(-1).isIntersecting;
    refresh();
  });
  sizing.observe(canvas);
  visibility.observe(canvas);
  canvas.addEventListener('contextrestored',resize);
  background.addEventListener('contextrestored',resize);
  document.addEventListener('visibilitychange',refresh);
  resize();
  return {
    update(items) {
      const old = nodes.find(node=>node.id===active);
      nodes = items.map(({id,name,severity,score,value,unit,dependsOn,metric,history,icon})=>({
        id,name:String(name),severity,score,value,unit:String(unit??''),metric:String(metric??''),history:history??[],icon,
        dependsOn:Array.isArray(dependsOn)?[...dependsOn]:[]
      }));
      const next = nodes.find(node=>node.id===active);
      if (!paused && old && next && (old.value!==next.value || old.severity!==next.severity)) {
        changed = {id:active, time:clock};
      }
      refresh();
    },
    reset() {
      yaw=0;
      pitch=.12;
      clock=0;
      changed=lastTap=null;
      clearTouch();
      hover=0;
      pointer=null;
      drag=null;
      canvas.style.cursor='grab';
      refresh();
    },
    select(id) {
      if (Number.isInteger(id) && id >= 1 && id <= 7) {
        if (id !== active) {
          lastTap = changed = null;
          clearTouch();
        }
        active = id;
        refresh();
      }
    },
    pause(value) {
      paused = Boolean(value);
      if (paused) changed = null;
      refresh();
    },
    destroy() {
      destroyed = true;
      clearTouch();
      cancelAnimationFrame(frame);
      sizing.disconnect();
      visibility.disconnect();
      canvas.removeEventListener('contextrestored',resize);
      background.removeEventListener('contextrestored',resize);
      document.removeEventListener('visibilitychange',refresh);
      for (const [event, fn] of Object.entries(listeners)) canvas.removeEventListener(event, fn);
      canvas.style.cursor = previousCursor;
      canvas.style.touchAction = previousTouch;
      ctx.setTransform(1,0,0,1,0,0);
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }
  };
}

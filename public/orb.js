// Perspective projection keeps the network usable on systems without WebGL.
const TAU = Math.PI * 2;
const { sin, cos, sqrt } = Math;
const mul = (v, n) => v.map(x => x * n);
const plus = (a, b) => a.map((x, i) => x + b[i]);
const dot = (a, b) => a.reduce((s, x, i) => s + x * b[i], 0);
const unit = a => mul(a, 1 / Math.hypot(...a));
const sphere = (a, h) => [cos(a) * sqrt(1 - h * h), h, sin(a) * sqrt(1 - h * h)];

// Subdivide an icosahedron into a faceted core and a coarser surrounding cage.
function crystal() {
  const v = [[0, -1, 0], [0, 1, 0]];
  for (let i = 0; i < 10; i++) v.push(sphere(i * TAU / 10, (i % 2 ? 1 : -1) / sqrt(5)));
  let faces = [];
  for (let i = 0; i < v.length; i++) for (let j = 0; j < i; j++) {
    for (let k = 0; k < j; k++) {
      if (Math.min(dot(v[i], v[j]), dot(v[j], v[k]), dot(v[k], v[i])) > .44) {
        faces.push([i, j, k]);
      }
    }
  }
  const cache = new Map();
  function mid(i, j) {
    const key = Math.min(i, j) * 1000 + Math.max(i, j);
    if (!cache.has(key)) cache.set(key, v.push(unit(plus(v[i], v[j]))) - 1);
    return cache.get(key);
  }
  function subdivide([a, b, c]) {
    const d = mid(a, b), e = mid(b, c), f = mid(c, a);
    return [[a,d,f], [d,b,e], [f,e,c], [d,e,f]];
  }
  const cage = faces.flatMap(subdivide);
  return { v, cage, faces: cage.flatMap(subdivide) };
}

// Reproducible spatial graph. Concentrate stars into filaments around the sphere.
function geometry() {
  let seed = 2707;
  const rand = () => ((seed = Math.imul(1664525, seed) + 1013904223 >>> 0) / 4294967296);
  const delta = () => rand() - .5;
  const cloud = Array.from({length: 560}, () => [delta(), delta(), rand()]);
  const vertices = [], links = [];
  for (let i = 0; i < 270; i++) {
    const a = rand() * TAU;
    const h = i < 110 ? delta() * 2 : .57 * sin(a * 2 + (i % 3) * 2.1) + delta() * .42;
    const size = rand();
    vertices.push({
      p: mul(sphere(a, h), .99 - rand() ** 2 * .26),
      size: .32 + size ** 5 * 2.45,
      phase: rand() * TAU
    });
  }
  // Nearest neighbours make irregular local triangles. Add a few long bridges.
  vertices.forEach(({p}, i) => {
    const near = [];
    for (let j = i + 1; j < vertices.length; j++) {
      const d = plus(p, mul(vertices[j].p, -1));
      const dist = dot(d,d);
      if (dist < .145) near.push({j, dist});
    }
    near.sort((a,b) => a.dist - b.dist);
    near.slice(0, 3).forEach(({j}, k) => links.push([i, j, k]));
    if (i % 8 === 0) links.push([i, Math.floor(rand() * vertices.length), 3]);
  });
  const orbits = Array.from({length: 18}, (_, i) => {
    const tilt = i < 4 ? i * .085 : delta() * 2.4;
    const angle = i * 2.41;
    const major = [cos(angle), sin(angle), 0];
    const minor = [-sin(angle) * cos(tilt), cos(angle) * cos(tilt), sin(tilt)];
    const radius = i < 4 ? 1 + i * .014 : .55 + .5 * rand();
    const points = Array.from({length: 128}, (_, n) => {
      const a = n / 128 * TAU;
      return mul(plus(mul(major, cos(a)), mul(minor, sin(a))), radius);
    });
    return { points, offset: rand(), speed: .018 + rand() * .045 };
  });
  return { cloud, vertices, links, orbits, core: crystal() };
}

function glow(ctx, x, y, radius, colors) {
  const g = ctx.createRadialGradient(x, y, 0, x, y, radius);
  for (const [stop, color] of colors) g.addColorStop(stop, color);
  ctx.fillStyle = g;
  ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
}

function backdrop(ctx, w, h, r, stars) {
  ctx.translate(w / 2, h / 2);
  glow(ctx, 0, 0, r * 1.42, [[0,'#0e61b156'], [.68,'#084a9636'], [1,'#03378700']]);
  for (const [x, y, a] of stars) {
    ctx.fillStyle = a > .83 ? '#80cfff8c' : '#5e9ce84a';
    const size = a * 1.15 + .25;
    ctx.fillRect(x * w, y * h, size, size);
  }
  ctx.lineWidth = .7;
  for (const radius of [.4, .59, 1.09, 1.14, 1.36]) {
    ctx.setLineDash(radius === 1.14 || radius === .59 ? [2, 5] : []);
    ctx.strokeStyle = radius === 1.09 ? '#4899e044' : '#4899e026';
    ctx.beginPath();
    ctx.arc(0, 0, r * radius, 0, TAU);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  for (let i = 0; i < 180; i++) {
    const major = !(i % 15);
    ctx.fillStyle = major ? '#8deaffba' : '#4f9ce356';
    ctx.fillRect(-.5, r * 1.09, 1, major ? 8 : i % 5 ? 2 : 4);
    if (major) {
      ctx.fillStyle = '#58a9fc69';
      ctx.fillRect(-3.5, r * .59, 7, 1);
      ctx.fillRect(-.5, r * .59 - 3, 1, 7);
    }
    ctx.rotate(TAU / 180);
  }
}

export function createOrb(canvas, onSelect = () => {}) {
  const ctx = canvas.getContext('2d');
  const { cloud, vertices, links, orbits, core } = geometry();
  const layer = () => document.createElement('canvas');
  const background = layer(), spark = layer();
  spark.width = spark.height = 96;
  glow(spark.getContext('2d'), 48, 48, 48, [
    [0,'#dcffff'], [.07,'#83eaffee'], [.2,'#3bc8ff8c'], [.46,'#107dff44'], [1,'#005aff00']
  ]);

  let w = 0, h = 0, r = 1, scale = 1, dpr = 1, marker = 12;
  let active = 1, hover = 0, pointer = null, drag = null, yaw = 0, pitch = .12, clock = 0;
  let frame = 0, previous = null, paused = false, visible = true, destroyed = false;
  let targets = [];
  const previousCursor = canvas.style.cursor, previousTouch = canvas.style.touchAction;
  // Leave vertical scrolling available on small touch screens.
  canvas.style.touchAction = 'pan-y';

  function flare(x, y, size, alpha) {
    ctx.globalAlpha = alpha;
    ctx.drawImage(spark, x - size, y - size, 2 * size, 2 * size);
    ctx.globalAlpha = 1;
  }
  function circle(x, y, size) {
    ctx.beginPath();
    ctx.arc(x, y, size, 0, TAU);
  }
  function line(a, b) {
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  function drawCore(project) {
    const phase = clock * .16, c = cos(phase), s = sin(phase);
    const points = core.v.map(([x, y, z]) => project([x*c-z*s, y, z*c+x*s], .27));
    // Draw from back to front. Reflect a fixed cool key light from each facet.
    const order = core.faces.map(([a,b,c]) => {
      const A = points[a], B = points[b], C = points[c];
      return {A,B,C, depth: A.z + B.z + C.z};
    }).sort((a,b) => a.depth - b.depth);
    const palette = ['#052857','#083d79','#07539e','#0869c4','#158ae4','#22b9ff','#58dcff','#a2f4ff','#efffff'];
    ctx.lineWidth = .58;
    for (const {A,B,C,depth} of order) {
      if (depth < -.12) continue;
      const x = (A.x+B.x+C.x) / (.81*r), y = (A.y+B.y+C.y) / (.81*r);
      const light = -.47*x - .58*y + .73*depth/.81;
      const fleck = sin(A.key * 48 + B.key * 9 + C.key) * .17;
      const i = Math.max(0, Math.min(palette.length-1, Math.floor(2.3 + 5.5*(light+fleck))));
      ctx.beginPath();
      ctx.moveTo(A.x,A.y);
      ctx.lineTo(B.x,B.y);
      ctx.lineTo(C.x,C.y);
      ctx.closePath();
      ctx.fillStyle = palette[i];
      ctx.fill();
      ctx.strokeStyle = i > 4 ? '#d1ffffad' : '#72dfffab';
      ctx.stroke();
    }
    const shell = points.map(({x,y}) => ({x:x*1.18, y:y*1.18}));
    ctx.beginPath();
    for (const [a,b,c] of core.cage) if (points[a].z > -.08) {
      line(shell[a], shell[b]);
      ctx.lineTo(shell[c].x,shell[c].y);
    }
    ctx.strokeStyle = '#84e9ff94';
    ctx.stroke();
    ctx.fillStyle = '#c6feff';
    for (let i = 0; i < 42; i++) if (points[i].z > 0) {
      circle(shell[i].x, shell[i].y, 1.18 * scale);
      ctx.fill();
    }
    flare(-r * .1, -r * .13, r * .28, .54);
  }
  function drawMarker({x,y,id}) {
    const selected = active === id, lit = hover === id || selected;
    const radius = marker * (lit ? 1.14 : 1);
    flare(x, y, radius * (lit ? 3.8 : 2.8), lit ? 1 : .8);
    ctx.lineWidth = lit ? 1.2 : .85;
    ctx.strokeStyle = lit ? '#9cf6ff' : '#47c4ff';
    circle(x, y, radius + 3);
    ctx.stroke();
    if (lit) {
      const offset = clock * 1.1;
      ctx.lineWidth = 2.2;
      ctx.strokeStyle = '#56dfff';
      for (let i = 0; i < 3; i++) {
        const a = offset + i * TAU / 3;
        ctx.beginPath();
        ctx.arc(x, y, radius + 7, a, a + 1.23);
        ctx.stroke();
      }
    }
    circle(x, y, radius);
    ctx.fillStyle = lit ? '#a5f6ff' : '#06203a';
    ctx.fill();
    ctx.lineWidth = 1.35;
    ctx.strokeStyle = lit ? '#f1ffff' : '#83e8ff';
    ctx.stroke();
    ctx.font = 'bold ' + Math.round(marker * .92) + 'px Consolas, monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = lit ? '#001832' : '#d4faff';
    ctx.fillText('0' + id, x, y + .6);
  }

  function draw() {
    if (!w || !h || destroyed) return;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0,0,w,h);
    ctx.drawImage(background, 0,0,w,h);
    ctx.translate(w / 2, h / 2);
    const yAngle = yaw + clock * .095, xAngle = pitch + .18 * sin(clock * .19);
    const cy = cos(yAngle), sy = sin(yAngle), cx = cos(xAngle), sx = sin(xAngle);
    function project([x,y,z], size = 1) {
      const u = x*cy - z*sy, v = z*cy + x*sy;
      const depth = (y*sx + v*cx) * size;
      const k = r * size / (1 - depth * .19);
      return {x:u*k, y:(y*cx-v*sx)*k, z:depth, key:x+y*5+z*3};
    }

    ctx.globalCompositeOperation = 'lighter';
    const points = vertices.map(v => project(v.p));
    const arcs = orbits.map(o => o.points.map(p => project(p)));
    const strokes = Array.from({length: 6}, () => []);
    for (const [i,j,k] of links) {
      const a = points[i], b = points[j];
      const bucket = Math.max(0, Math.min(5, Math.floor(2 + 1.6*(a.z+b.z) - k*.43)));
      strokes[bucket].push(a,b);
    }
    arcs.forEach((orbit,i) => orbit.forEach((a,j) => {
      const b = orbit[(j + 1) % orbit.length];
      const bright = .7 * sin(j / 128 * TAU * 3 + i + clock * .28) + .3;
      const bucket = Math.max(0, Math.min(5, Math.floor(2.4 + 2*a.z + bright)));
      strokes[bucket].push(a,b);
    }));
    const inks = ['#307ad42c','#307cee4d','#3daaff69','#4fc1ff85','#71dbffad','#9aefffcc'];
    function wires(low, high) {
      for (let i = low; i <= high; i++) {
        const set = strokes[i];
        ctx.beginPath();
        for (let j = 0; j < set.length; j += 2) line(set[j],set[j + 1]);
        ctx.strokeStyle = inks[i];
        ctx.lineWidth = (.48 + .075*i) * scale;
        ctx.stroke();
      }
    }
    wires(0,2);
    glow(ctx, 0,0, r*.81, [[0,'#56dbff'], [.32,'#0373e6ad'], [.58,'#0348b03c'], [1,'#0233a500']]);
    ctx.globalCompositeOperation = 'source-over';
    drawCore(project);
    ctx.globalCompositeOperation = 'lighter';
    wires(3,5);

    points.forEach(({x,y,z},i) => {
      if (z < 0 && x*x + y*y < r*r*.08) return;
      const v = vertices[i];
      const radius = v.size * scale * (.93 + .28*z + .18*sin(clock*1.6 + v.phase));
      if (radius > 1) flare(x, y, radius * 6.8, .56);
      ctx.fillStyle = z < -.16 ? '#287bc7bd' : radius > 1.55 ? '#c8ffff' : '#51c7ffdd';
      circle(x, y, radius);
      ctx.fill();
    });
    // Packets travel along true orbits, with short glowing tails.
    arcs.forEach((path,i) => {
      const {offset,speed} = orbits[i];
      const pos = ((offset + clock * speed) % 1) * path.length;
      const n = Math.floor(pos), f = pos - n;
      const a = path[n], b = path[(n+1)%path.length];
      const x = a.x + (b.x-a.x)*f, y = a.y + (b.y-a.y)*f;
      if (a.z < 0 && x*x + y*y < r*r*.09) return;
      ctx.beginPath();
      ctx.moveTo(x,y);
      for (let j = 0; j < 4; j++) {
        const p = path[(n-j+path.length)%path.length];
        ctx.lineTo(p.x,p.y);
      }
      ctx.lineWidth = 1.2 * scale;
      ctx.strokeStyle = a.z > 0 ? '#7edbffdc' : '#308fff80';
      ctx.stroke();
      flare(x, y, (16 + a.z*5)*scale, a.z < 0 ? .48 : .86);
    });

    // Constrain the hubs to separate angular sectors so their hit regions never cross.
    targets = Array.from({length: 7}, (_, i) => {
      const a = (i - 2.32) * TAU / 7 + sin(clock * .22 + i * 7.7) * .11 + yaw;
      const d = r * (.7 + .1 * cos(i * 4.2 + clock * .25 + pitch));
      const hub = {id:i + 1, x:d*cos(a), y:d*sin(a)};
      ctx.beginPath();
      line(hub,{x:r*.31*cos(a+.18), y:r*.31*sin(a+.18)});
      // Connect to nearby points along the projected shell.
      let best = Infinity, nearest;
      for (const p of points) {
        const dist = (p.x-hub.x)**2 + (p.y-hub.y)**2;
        if (dist < best && dist > (marker * 2.8)**2 && p.z > 0) {
          nearest = p;
          best = dist;
        }
      }
      if (nearest) line(hub,nearest);
      ctx.lineWidth = active === hub.id ? 1.25 : .8;
      ctx.strokeStyle = active === hub.id ? '#89efffe3' : '#42bbff99';
      ctx.stroke();
      return hub;
    });
    ctx.globalCompositeOperation = 'source-over';
    if (pointer) updateHover();
    targets.forEach(drawMarker);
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
  function resize() {
    pointer = null;
    hover = 0;
    if (!drag) canvas.style.cursor = 'grab';
    w = canvas.clientWidth;
    h = canvas.clientHeight;
    if (!w || !h) return;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = background.width = Math.round(w*dpr);
    canvas.height = background.height = Math.round(h*dpr);
    r = Math.min(w * .448, h * .433);
    scale = Math.max(.78, Math.min(1.34, r / 225));
    marker = Math.min(Math.max(10.8, 13.5 * scale), r * .15);
    const bg = background.getContext('2d');
    bg.scale(dpr,dpr);
    backdrop(bg,w,h,r,cloud);
    refresh();
  }
  function localPoint(e) {
    const rect = canvas.getBoundingClientRect();
    const x = (e.clientX - rect.left) * w / rect.width - w / 2;
    const y = (e.clientY - rect.top) * h / rect.height - h / 2;
    return {x,y};
  }
  function hit({x,y}) {
    return targets.find(p => Math.hypot(x-p.x,y-p.y) <= marker + 8)?.id || 0;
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
    if (e.button !== 0 || drag) return;
    canvas.setPointerCapture(e.pointerId);
    pointer = null;
    drag = {id:e.pointerId, x:e.clientX, y:e.clientY, yaw, pitch, start:hit(localPoint(e)), moved:false};
    canvas.style.cursor = 'grabbing';
    refresh();
  }
  function pointMove(e) {
    if (drag) {
      if (e.pointerId !== drag.id) return;
      const dx = e.clientX-drag.x, dy = e.clientY-drag.y;
      if (Math.hypot(dx,dy) > 4) drag.moved = true;
      if (!drag.moved) return;
      yaw = drag.yaw - dx/r;
      pitch = drag.pitch - dy/r;
      hover = 0;
      refresh();
      return;
    }
    pointer = e.type === 'pointerleave' ? null : localPoint(e);
    if (updateHover()) refresh();
  }
  function pointUp(e) {
    if (!drag || e.pointerId !== drag.id) return;
    const choice = !drag.moved && e.type === 'pointerup' && drag.start;
    drag = null;
    canvas.style.cursor = 'grab';
    hover = 0;
    refresh();
    if (choice) {
      active = choice;
      onSelect(choice);
    }
  }
  const listeners = {
    pointerdown:pointDown, pointermove:pointMove, pointerleave:pointMove,
    pointerup:pointUp, pointercancel:pointUp, lostpointercapture:pointUp
  };
  for (const [event, fn] of Object.entries(listeners)) canvas.addEventListener(event, fn);
  const sizing = new ResizeObserver(resize);
  const visibility = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    refresh();
  });
  sizing.observe(canvas);
  visibility.observe(canvas);
  document.addEventListener('visibilitychange',refresh);
  resize();
  return {
    select(id) {
      if (Number.isInteger(id) && id >= 1 && id <= 7) {
        active = id;
        refresh();
      }
    },
    pause(value) { paused = Boolean(value); refresh(); },
    destroy() {
      destroyed = true;
      cancelAnimationFrame(frame);
      sizing.disconnect();
      visibility.disconnect();
      document.removeEventListener('visibilitychange',refresh);
      for (const [event, fn] of Object.entries(listeners)) canvas.removeEventListener(event, fn);
      canvas.style.cursor = previousCursor;
      canvas.style.touchAction = previousTouch;
      ctx.setTransform(1,0,0,1,0,0);
      ctx.clearRect(0,0,canvas.width,canvas.height);
    }
  };
}

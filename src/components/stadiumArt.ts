import * as THREE from 'three';

// Bake detail and the four light pools once. No per-pixel noise work in the frame loop.
export function paintGrass(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number) {
  const { width, height } = ctx.canvas;
  let seed = 0x464953;
  const random = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  ctx.save();
  ctx.fillStyle = '#124535';
  ctx.fillRect(0, 0, width, height);
  for (let i = 0; i < 16; i++) {
    const y0 = y + i * h / 16;
    const stripe = ctx.createLinearGradient(0, y0, 0, y0 + h / 16);
    stripe.addColorStop(0, i % 2 ? '#22854e' : '#197548');
    stripe.addColorStop(1, i % 2 ? '#268b50' : '#1e7b49');
    ctx.fillStyle = stripe;
    ctx.fillRect(x, y0, w, h/16 + 1);
  }
  for (let i = 0; i < 10; i += 2) {
    ctx.fillStyle = 'rgba(1,29,22,.06)';
    ctx.fillRect(x + i * w / 10, y, w / 10, h);
  }
  const grain = document.createElement('canvas');
  grain.width = grain.height = 192;
  const g = grain.getContext('2d')!;
  for (let i = 0; i < 4000; i++) {
    g.fillStyle = random() < .5 ? 'rgba(213,246,144,.12)' : 'rgba(2,31,26,.16)';
    g.fillRect(random()*192,random()*192,1.25,1 + random()*4);
  }
  ctx.fillStyle = ctx.createPattern(grain, 'repeat')!;
  ctx.fillRect(0,0,width,height);
  const pool = (cx:number, cy:number, rx:number, ry:number, inner:string, outer:string) => {
    ctx.save();
    ctx.translate(cx,cy);
    ctx.scale(rx,ry);
    const light = ctx.createRadialGradient(0,0,0,0,0,1);
    light.addColorStop(0,inner);
    light.addColorStop(1,outer);
    ctx.fillStyle = light;
    ctx.fillRect(-1,-1,2,2);
    ctx.restore();
  };
  for (const sx of [.15,.85]) for (const sy of [.19,.81]) {
    pool(x+w*sx,y+h*sy,w*.5,h*.29,'rgba(207,252,149,.115)','rgba(176,236,166,0)');
  }
  for (const side of [-1,1]) {
    const spotY = y+h/2 + side*(h/2-24);
    pool(width/2,spotY,137,51,'rgba(185,151,73,.32)','rgba(130,114,45,0)');
    for(let i=0;i<760;i++) {
      ctx.fillStyle = i%3 === 0 ? '#543a1425' : '#d1b37530';
      ctx.fillRect(width/2+(random()-random())*125,spotY+(random()-random())*45,2+random()*3,2);
    }
    const shade = ctx.createLinearGradient(side < 0 ? 0 : width,0,width/2,0);
    shade.addColorStop(0, 'rgba(3,20,35,.55)');
    shade.addColorStop(.37, 'rgba(3,20,35,0)');
    ctx.fillStyle = shade;
    ctx.fillRect(0,0,width,height);
  }
  ctx.restore();
}

function texture(size: number, paint: (ctx: CanvasRenderingContext2D) => void) {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  paint(canvas.getContext('2d')!);
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

export function contactShade() {
  return texture(64, ctx => {
    const grad = ctx.createRadialGradient(32,32,0,32,32,32);
    grad.addColorStop(0,'rgba(0,8,14,1)');
    grad.addColorStop(.55,'rgba(0,8,14,.75)');
    grad.addColorStop(1,'rgba(0,8,14,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,64,64);
  });
}

// Two shared, camera-facing markers avoid relying on kit or ring colour.
export function playerMarker(receiver: boolean) {
  const map = texture(128, ctx => {
    ctx.lineJoin = ctx.lineCap = 'round';
    for (const offset of receiver ? [0, 38] : [16]) {
      ctx.beginPath();
      ctx.moveTo(21, 27+offset); ctx.lineTo(64, 61+offset); ctx.lineTo(107, 27+offset);
      ctx.lineWidth = 31;
      ctx.strokeStyle = '#051326';
      ctx.stroke();
      ctx.lineWidth = 17;
      ctx.strokeStyle = receiver ? '#ffdc58' : '#ffffff';
      ctx.stroke();
    }
  });
  const marker = new THREE.Sprite(new THREE.SpriteMaterial({
    map, transparent:true, depthWrite:false, depthTest:false, toneMapped:false, fog:false,
  }));
  marker.scale.set(34,34,1);
  marker.center.set(.5,-.38);
  marker.renderOrder = 20;
  marker.visible = false;
  return marker;
}

export function floodGlow() {
  const map = texture(128, ctx => {
    const grad = ctx.createRadialGradient(64,64,0,64,64,64);
    grad.addColorStop(0,'#f0fdff');
    grad.addColorStop(.18,'#a5deff9e');
    grad.addColorStop(.48,'#659fff33');
    grad.addColorStop(1,'#3090ff00');
    ctx.fillStyle = grad;
    ctx.fillRect(0,0,128,128);
  });
  return new THREE.SpriteMaterial({ map, blending:THREE.AdditiveBlending, transparent:true,
    depthWrite:false, toneMapped:false, fog:false });
}

// Shared stadium canopy with bright linear strips, expansion seams and trusses.
export function roofTexture() {
  const map = texture(256, ctx => {
    ctx.fillStyle = '#1a304a';
    ctx.fillRect(0,0,256,256);
    for(let x=0;x<256;x+=16) {
      ctx.fillStyle = '#314969';
      ctx.fillRect(x,0,3,256);
    }
    for (const y of [10,237]) {
      ctx.shadowColor = '#47a3ff';
      ctx.shadowBlur = 22;
      ctx.fillStyle = '#b1e8ff';
      ctx.fillRect(0,y,256,7);
    }
    ctx.shadowBlur = 0;
    ctx.lineWidth = 8;
    ctx.strokeStyle = '#08192e';
    ctx.beginPath(); ctx.moveTo(0,25);ctx.lineTo(128,230);ctx.lineTo(256,25);ctx.stroke();
  });
  map.wrapS = THREE.RepeatWrapping;
  map.repeat.x = 9;
  return map;
}

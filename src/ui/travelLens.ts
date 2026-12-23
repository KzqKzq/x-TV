import { cleanup, effect, reduceMotion, signal, type Bounds, type GestureResponderEvent, type ViewRef } from "nsh";
import { stepSpring } from "./glassSpring";

/** Apple Designing Fluid Interfaces exponential deceleration projection. */
function projectMomentum(velocityPxPerSec: number, decelerationRate = 0.992): number {
  return (velocityPxPerSec / 1000) * decelerationRate / (1 - decelerationRate);
}

/** Progressive edge resistance when dragging past the tab strip ends. */
function rubberband(overshoot: number, dimension: number, constant = 0.45): number {
  return (overshoot * dimension * constant) / (dimension + constant * Math.abs(overshoot));
}

// Motion constants and branching thresholds from glass-lens.tsx (MIT).
const slide = { omega: 14, zeta: 0.78 }, drag = { omega: 40, zeta: 0.999 }, press = { omega: 16, zeta: 0.68 };
export function createTravelLens(selected: () => string, choose: (key: string) => void) {
  const boxes = new Map<string, Bounds>();
  const frame = signal<{left:number; top:number; width:number; height:number} | null>(null);
  const x = {x:0,v:0}, width = {x:0,v:0}, swell = {x:0,v:0}, bud = {x:1,v:0};
  let key = selected(), ready = false, held = false, moved = false, finger = -1;
  let down = 0, targetX: number | null = null, pageLeft = 0, node: ViewRef | undefined;
  let request = 0, previous = 0, timer: ReturnType<typeof setTimeout> | undefined;
  let samples: Array<{ x: number; t: number }> = [];
  const center = (b: Bounds) => b.origin.x + b.size.width / 2;
  function nearest(px:number) {
    return [...boxes].sort((a,b) => Math.abs(center(a[1])-px)-Math.abs(center(b[1])-px))[0];
  }
  function releaseVelocity(): number {
    if (samples.length < 2) return 0;
    const last = samples[samples.length - 1];
    const cutoff = last.t - 80;
    const anchor = samples.find((s) => s.t >= cutoff) ?? samples[0];
    const dt = (last.t - anchor.t) / 1000;
    if (dt < 0.008) return 0;
    return Math.max(-2400, Math.min(2400, (last.x - anchor.x) / dt));
  }
  function tick(now:number) {
    request = 0;
    const active = boxes.get(key);
    if (!active || reduceMotion()) { ready = false; frame.set(null); return; }
    const box = targetX === null ? active : nearest(targetX)[1];
    const goal = targetX ?? center(active);
    const dt = Math.min(1/30, previous ? Math.max(0,(now-previous)/1000) : 1/60);
    previous = now;
    const spring = targetX === null ? slide : drag;
    const a = stepSpring(x,goal,spring,dt);
    const b = stepSpring(width,box.size.width,spring,dt);
    const c = stepSpring(swell,held || Math.abs(x.x-goal)>box.size.width*.06 ? 1 : 0,press,dt);
    const d = stepSpring(bud,1,press,dt);
    const p = Math.max(-.12,Math.min(1.15,swell.x));
    const w = width.x*(1+.12*p)*bud.x, h = box.size.height*(1+.35*p)*bud.x;
    frame.set({left:x.x-w/2,top:box.origin.y+(box.size.height-h)/2,width:w,height:h});
    if (a || b || c || d) request = requestAnimationFrame(tick);
    else if (!held) frame.set(null);
  }
  function wake() {
    if (!request && ready && !reduceMotion()) { previous = 0; request = requestAnimationFrame(tick); }
  }
  function place(box:Bounds) { x.x=center(box); width.x=box.size.width; x.v=width.v=0; ready=true; }
  effect(() => {
    const next=selected();
    const from=boxes.get(key);
    if (key === next) return;
    if (from && !request && !held) place(from);
    if (key !== next) { key=next; wake(); }
  });
  function follow(px:number) {
    const centers=[...boxes.values()].map(center);
    const minC = Math.min(...centers), maxC = Math.max(...centers);
    const span = Math.max(48, maxC - minC);
    if (px < minC) targetX = minC - rubberband(minC - px, span * 0.25);
    else if (px > maxC) targetX = maxC + rubberband(px - maxC, span * 0.25);
    else targetX = px;
    samples.push({ x: targetX, t: Date.now() });
    if (samples.length > 6) samples.shift();
    held=true; wake();
  }
  function finish(cancel:boolean) {
    clearTimeout(timer);
    if (!cancel && moved && targetX !== null) {
      const v = releaseVelocity();
      const projected = targetX + projectMomentum(v, 0.992);
      x.v = v;
      choose(nearest(projected)[0]);
    }
    finger=-1; targetX=null; held=false; samples=[]; wake();
  }
  cleanup(() => { clearTimeout(timer); cancelAnimationFrame(request); });
  return {
    frame,
    measure: (id:string,b:Bounds) => { boxes.set(id,b); if (id===key && !frame()) place(b); },
    ref: (el:ViewRef) => { node=el; },
    layout: () => { void node?.measure().then(m => { if(m) pageLeft=m.pagePosition.x; }); },
    down: (e:GestureResponderEvent) => {
      if (finger!==-1 || !boxes.size || reduceMotion()) return;
      finger=e.identifier; down=e.pageX-pageLeft; moved=false; samples=[{ x: down, t: Date.now() }];
      if(nearest(down)[0]===key) {held=true;wake();}
      else timer=setTimeout(() => {place(nearest(down)[1]);bud.x=0;bud.v=0;swell.x=1;follow(down);},100);
    },
    move: (e:GestureResponderEvent) => {
      if(e.identifier!==finger || (!moved && Math.abs(e.pageX-pageLeft-down)<4)) return;
      clearTimeout(timer); moved=true; follow(e.pageX-pageLeft);
    },
    up: (e:GestureResponderEvent) => {if(e.identifier===finger) finish(false);},
    cancel: () => finish(true),
  };
}

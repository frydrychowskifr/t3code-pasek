/**
 * Desktop dock (local addition): goo-filtered SVG shapes that melt into each other and the
 * screen edge. Frames run at ~30 fps and only while something moves; with motion off the
 * drifting blobs freeze, to spare the battery.
 */
export const LIQUID_SVG_DEFS = String.raw`
  <defs>
    <filter id="goo" x="-30%" y="-30%" width="160%" height="160%" color-interpolation-filters="sRGB">
      <feGaussianBlur in="SourceGraphic" stdDeviation="9" result="blur"/>
      <feColorMatrix in="blur" mode="matrix"
        values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -11"/>
    </filter>
  </defs>
`;

export const LIQUID_SCRIPT = String.raw`
  const SVG_NS = "http://www.w3.org/2000/svg";
  const svgEl = (tag, parent) => {
    const el = document.createElementNS(SVG_NS, tag);
    parent.append(el);
    return el;
  };
  const setAttrs = (el, attrs) => {
    for (const key in attrs) el.setAttribute(key, String(attrs[key]));
  };

  const Liquid = (() => {
    const springs = new Map();
    let render = () => {};
    let lively = () => false;
    let motion = true;
    let running = false;
    let last = 0;
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)");

    const spring = (key, target, stiffness = 0.16, damping = 0.72) => {
      let s = springs.get(key);
      if (!s) {
        s = { v: target, t: target, vel: 0, k: stiffness, d: damping };
        springs.set(key, s);
      }
      if (s.t !== target) {
        s.t = target;
        wake();
      }
      return s;
    };
    const value = (key) => springs.get(key)?.v ?? 0;
    const kick = (key, velocity) => {
      const s = springs.get(key);
      if (!s) return;
      s.vel += velocity;
      wake();
    };
    const settled = () => {
      for (const s of springs.values()) {
        if (Math.abs(s.vel) > 0.02 || Math.abs(s.t - s.v) > 0.05) return false;
      }
      return true;
    };
    const moving = () => motion && !reduce.matches;
    const frame = (now) => {
      if (last !== 0 && now - last < 30) {
        requestAnimationFrame(frame);
        return;
      }
      const steps = last === 0 ? 1 : Math.min(4, Math.round((now - last) / 16.7));
      last = now;
      for (const s of springs.values()) {
        for (let i = 0; i < steps; i++) {
          s.vel = (s.vel + (s.t - s.v) * s.k) * s.d;
          s.v += s.vel;
        }
      }
      render(moving() ? now : null);
      if (settled() && !(moving() && lively())) {
        running = false;
        last = 0;
        return;
      }
      requestAnimationFrame(frame);
    };
    function wake() {
      if (running) return;
      running = true;
      requestAnimationFrame(frame);
    }
    return {
      spring,
      value,
      kick,
      wake,
      setRender: (fn) => { render = fn; wake(); },
      setLively: (fn) => { lively = fn; },
      setMotion: (on) => { motion = on; wake(); },
    };
  })();

  /** A blob that drifts around an anchor while motion is on, and stays put when it is off. */
  let frozenTime = 0;
  const drift = (now, speed, phase, amplitude) => {
    const t = (now === null ? frozenTime : (frozenTime = now)) * speed + phase;
    return { x: Math.sin(t) * amplitude, y: Math.cos(t * 1.27) * amplitude, r: Math.sin(t * 0.7) * 2 };
  };
`;

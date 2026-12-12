(() => {
  const HOME_ASK = 'Draw the approval flow for the app: home, the approval sheet and the approved state. Use our tokens.';
  const CANVAS_ASK = ' Put these two side by side, Decline on the left.';
  const STEP_MS = [5600, 8600, 10200, 7600];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  function demo(root) {
    const stage = root.querySelector('.stage');
    const cam = stage.querySelector('.cam');
    const tabs = [...root.querySelectorAll('.tab')];
    const blank = cam.innerHTML;
    let token = 0, paused = false, fast = false, focusEl = null;
    const $ = (s) => cam.querySelector(s);
    const win = () => cam.querySelector('.win');

    const wait = (ms, t) => new Promise((res, rej) => {
      if (fast) return t === token ? res() : rej(0);
      let left = ms, last = performance.now();
      (function tick() {
        if (t !== token) return rej(0);
        const now = performance.now();
        if (!paused) left -= now - last;
        last = now;
        left <= 0 ? res() : setTimeout(tick, Math.min(left, 40));
      })();
    });

    // An element's box in another element's own CSS px, whatever scales sit between them or around both.
    function rel(el, ref) {
      const r = el.getBoundingClientRect(), p = ref.getBoundingClientRect(), k = ref.offsetWidth / p.width;
      return { x: (r.left - p.left) * k, y: (r.top - p.top) * k, w: r.width * k, h: r.height * k };
    }

    function fit() {
      const W = stage.clientWidth, H = stage.clientHeight;
      if (W >= 700 || !focusEl) {
        const s = Math.min((W - 104) / 1440, (H - 104) / 900);
        cam.style.transform = `translate(${(W - 1440 * s) / 2}px,${(H - 900 * s) / 2}px) scale(${s})`;
        return;
      }
      // Narrow stages follow the focus at a readable scale instead of fitting the whole window.
      const b = rel(focusEl, win()), pad = 20;
      const s = Math.max(0.42, Math.min(0.62, (W - pad * 2) / b.w, (H - pad * 2) / b.h));
      const clamp = (v, room) => (room >= 0 ? room / 2 : Math.min(0, Math.max(room, v)));
      const tx = clamp(W / 2 - (b.x + b.w / 2) * s, W - 1440 * s);
      const ty = clamp(H / 2 - (b.y + b.h / 2) * s, H - 900 * s);
      cam.style.transform = `translate(${tx}px,${ty}px) scale(${s})`;
    }
    const focus = (sel) => { focusEl = typeof sel === 'string' ? $(sel) : sel; fit(); };

    async function move(target, ms, t, dx = 0, dy = 0) {
      const c = $('.mk-cursor');
      const b = rel(typeof target === 'string' ? $(target) : target, win());
      c.classList.add('on');
      c.style.transition = fast ? 'none' : `transform ${ms}ms cubic-bezier(.45,0,.2,1), opacity .3s`;
      c.style.transform = `translate(${b.x + b.w / 2 + dx}px,${b.y + b.h / 2 + dy}px)`;
      await wait(ms + 60, t);
    }
    async function click(el, t, cls = 'press') {
      const c = $('.mk-cursor');
      c.classList.remove('click'); void c.offsetWidth; c.classList.add('click');
      if (el) { el.classList.add(cls); await wait(170, t); el.classList.remove(cls); }
      await wait(140, t);
    }
    async function type(el, text, t, speed = 14) {
      if (fast) { el.textContent += text; return; }
      for (const ch of text) {
        el.textContent += ch;
        await wait(speed + (ch === ' ' ? 6 : 0) + Math.random() * 8, t);
      }
    }
    const show = (sel) => $(sel).classList.add('in');
    const layer = (name) => cam.querySelectorAll('.mk-layer').forEach((l) => l.classList.toggle('on', l.classList.contains(name)));
    function mark(el) {
      const m = $('.L-canvas .mk-mark');
      if (!el) { m.classList.remove('on'); return; }
      const b = rel(el, m.parentElement);
      Object.assign(m.style, { left: b.x + 'px', top: b.y + 'px', width: b.w + 'px', height: b.h + 'px' });
      $('.L-canvas .mk-dims').textContent = `${el.offsetWidth} × ${el.offsetHeight}`;
      m.classList.remove('on'); void m.offsetWidth; m.classList.add('on');
    }

    function setTab(i) {
      tabs.forEach((tb, k) => {
        tb.classList.toggle('done', k < i);
        tb.classList.remove('on');
        tb.style.setProperty('--d', STEP_MS[k] + 'ms');
      });
      if (i >= 0) { void tabs[i].offsetWidth; tabs[i].classList.add('on'); }
    }

    const steps = [
      async (t) => { // Ask: Home composer
        layer('L-home'); focus('.L-home .home-composer');
        await wait(500, t);
        const field = $('.L-home .composer-input');
        await move(field, 900, t, -200, 0);
        await click(null, t);
        field.removeAttribute('data-empty'); field.classList.add('mk-focus');
        $('.L-home .composer-card').classList.add('mk-focused');
        const send = $('.L-home .mk-send'); send.removeAttribute('disabled');
        await type(field.querySelector('.typed'), HOME_ASK, t);
        await wait(250, t);
        await move(send, 600, t);
        await click(send, t);
      },
      async (t) => { // Draw: the project conversation; its canvas card hands off
        layer('L-over'); focus('.L-over .thread');
        show('.mk-b1');
        await wait(500, t); show('.mk-cnew');
        await wait(600, t); show('.mk-a1');
        await wait(900, t); show('.mk-a2'); show('.mk-card'); win().classList.add('drawn');
        await wait(1500, t); $('.mk-card').dataset.s = '2';
        await wait(700, t); show('.mk-r1');
        await wait(900, t); $('.mk-card').dataset.s = '3'; win().classList.add('handed');
        const open = $('.mk-open');
        await move(open, 900, t);
        await click(open, t);
      },
      async (t) => { // Point: the canvas page; select, refine
        layer('L-canvas'); focus('.L-canvas .doan-canvas-panel');
        await wait(900, t);
        const sheet = $('.L-canvas .hb-m-approve'), actions = sheet.querySelector('.mk-actions');
        await move(actions, 1000, t, 0, 28);
        await click(null, t);
        $('.L-canvas .mk-f2').classList.add('selected');
        mark(actions);
        await wait(450, t);
        const field = $('.L-canvas .mk-dock .composer-input'), dock = $('.L-canvas .mk-dock');
        const shape = dock.dataset.shape;
        field.removeAttribute('data-empty'); field.classList.add('mk-chip-on', 'mk-focus');
        dock.dataset.shape = 'box';
        focus('.L-canvas .doan-conv-panel');
        await move(field, 700, t, 60, 10);
        const send = $('.L-canvas .mk-send'); send.removeAttribute('disabled');
        await type(field.querySelector('.typed'), CANVAS_ASK, t, 12);
        await wait(200, t);
        await move(send, 500, t);
        await click(send, t);
        field.classList.remove('mk-chip-on', 'mk-focus'); field.querySelector('.typed').textContent = '';
        field.setAttribute('data-empty', ''); dock.dataset.shape = shape; send.setAttribute('disabled', '');
        show('.mk-b2'); mark(null);
        await wait(500, t); show('.mk-a3');
        await wait(1600, t);
        sheet.classList.add('mk-h');
        await wait(700, t);
        $('.mk-a3').classList.add('done'); show('.mk-r2');
        mark(actions);
        await wait(1300, t);
      },
      async (t) => { // Play: the prototype window
        const play = $('.L-canvas [data-mk="play"]');
        await move(play, 900, t);
        await click(play, t);
        mark(null);
        $('.mk-pwin').classList.add('on'); focus('.mk-pwin .pw-box');
        await wait(700, t);
        const ap = $('.mk-pwin .mk-pa .hb-approve-btn');
        await move(ap, 1000, t);
        await click(ap, t, 'is-pressed');
        $('.mk-pwin').classList.add('next');
        await wait(2600, t);
      },
    ];

    function reset() { cam.innerHTML = blank; focusEl = null; fit(); }

    async function loop(from, t) {
      let i = from;
      for (;;) {
        setTab(i);
        await steps[i](t);
        i += 1;
        if (i === steps.length) {
          setTab(-1); tabs.forEach((tb) => tb.classList.add('done'));
          stage.classList.add('fade'); await wait(600, t);
          reset(); stage.classList.remove('fade'); await wait(300, t);
          i = 0;
        }
      }
    }

    // Snap to the end state of steps 0..last, with no motion.
    async function snap(last, t) {
      fast = true; cam.classList.add('instant');
      try { for (let k = 0; k <= last; k += 1) await steps[k](t); } finally { fast = false; }
      void cam.offsetWidth; cam.classList.remove('instant');
      $('.mk-cursor').classList.remove('on');
    }

    async function start(from) {
      const t = ++token;
      stage.classList.remove('fade');
      reset();
      try {
        if (reduce) { await snap(from, t); setTab(from); tabs[from].classList.add('done'); return; }
        if (from > 0) await snap(from - 1, t);
        await loop(from, t);
      } catch (e) { if (e !== 0) throw e; }
    }

    tabs.forEach((tb, k) => tb.addEventListener('click', () => start(k)));
    new ResizeObserver(fit).observe(stage);
    new IntersectionObserver((es) => { paused = !es[0].isIntersecting; }).observe(stage);
    start(reduce ? 2 : 0);
  }

  document.querySelectorAll('.demo').forEach(demo);
})();

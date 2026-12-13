(() => {
  const ASK = "Add a pricing teaser to the landing page";
  const START = "I’ll read your tokens, add a Pricing teaser frame and check it.";
  const DONE = ["Added frame 03 · Pricing teaser to the landing canvas:", "- three plans with a monthly/yearly toggle", "- colors, type and spacing from your tokens", "- frames 01 and 02 left as they were", "Want me to open it in Doan?"]; // the closing reply, one entry a line
  const STEPS = [["Read", ".doan/ds/tokens.css", "Read 214 lines", 600, []], ["Bash", "doan work start .doan/canvases/web/landing.html", "{\"ok\":true,\"result\":{\"delivered\":true}}", 700, []], ["Update", ".doan/canvases/web/landing.html", "Added frame 03 · Pricing teaser (+96 lines)", 1800, ["212 + <section data-doan-frame=\"pricing-teaser\" data-doan-title=\"Pricing teaser\">", "213 +   <div class=\"billing\"><button>Monthly</button><button>Yearly</button></div>"]], ["Bash", "doan check .doan/canvases/web/landing.html", "no findings", 900, []]]; // [tool, argument, result, running ms, diff lines]
  const T = { empty: 800, key: 30, enter: 240, say: 600, toStep: 400, gap: 300, end: 500, reply: 120, prompt: 300, hold: 3500, fade: 300, spin: 120 };
  const SPIN = ['·', '✢', '✳', '✶', '✻', '✽'];
  const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;

  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; };
  const line = (cls, parts) => { const p = el('p', cls); p.append(...parts); return p; };
  const say = (text) => line('say', [el('b', 'dot'), text]);
  const tool = (s, run) => line('', [el('b', run ? 'dot run' : 'dot'), el('b', '', s[0]), `(${s[1]})`]);
  const out = (s) => [line('o', [`⎿ ${s[2]}`]), ...s[4].map((d) => line('df', [el('span', '', d)]))];
  const ask = () => line('u', ['> ' + ASK]);
  const reply = () => [say(DONE[0]), ...DONE.slice(1).map((t, k) => line(k === DONE.length - 2 ? 'say-c q' : 'say-c', [t]))];

  function term(root) {
    const body = root.querySelector('.pg-term-body');
    const blank = body.innerHTML;
    let paused = false, busy = null, clock = 0, glyph = 0;
    // Follow the output like a terminal: older lines scroll up so the newest line stays in view.
    const add = (p) => {
      body.insertBefore(p, busy);
      root.classList.toggle('scrolled', body.scrollHeight > body.clientHeight);
      body.scrollTo({ top: body.scrollHeight, behavior: 'smooth' });
      return p;
    };
    const wait = (ms) => new Promise((res) => {
      let left = ms, last = performance.now();
      (function tick() {
        const now = performance.now();
        if (!paused) left -= now - last;
        last = now;
        left <= 0 ? res() : setTimeout(tick, Math.min(left, 40));
      })();
    });

    if (reduce) { // The finished card, no spinner and no caret.
      body.replaceChildren(ask(), say(START), ...STEPS.flatMap((s) => [tool(s, false), ...out(s)]), ...reply());
      const end = () => { body.scrollTop = body.scrollHeight; root.classList.add('scrolled'); };
      end(); document.fonts?.ready.then(end); // The mono font's metrics change the wrapping.
      return;
    }

    setInterval(() => {
      if (paused || !busy) return;
      clock += T.spin; glyph = (glyph + 1) % SPIN.length;
      busy.querySelector('.spin').textContent = SPIN[glyph];
      busy.querySelector('span').textContent = `(${Math.floor(clock / 1000)}s · esc to interrupt)`;
    }, T.spin);

    (async () => {
      for (;;) {
        body.innerHTML = blank; body.classList.remove('clear'); root.classList.remove('scrolled'); body.scrollTop = 0; busy = null;
        const typed = body.querySelector('.typed');
        await wait(T.empty);
        for (const ch of ASK) { typed.textContent += ch; await wait(T.key); }
        await wait(T.enter);
        body.querySelector('.caret').remove();
        clock = 0; glyph = 0;
        busy = add(line('busy', [el('i', 'spin', SPIN[0]), ' Drawing… ', el('span', '', '(0s · esc to interrupt)')]));
        await wait(T.say); add(say(START));
        await wait(T.toStep);
        for (let i = 0; i < STEPS.length; i += 1) {
          if (i) await wait(T.gap);
          const p = add(tool(STEPS[i], true));
          await wait(STEPS[i][3]);
          p.firstChild.classList.remove('run');
          out(STEPS[i]).forEach(add);
        }
        await wait(T.end);
        busy.remove(); busy = null;
        for (const [k, p] of reply().entries()) { if (k) await wait(T.reply); add(p); }
        await wait(T.prompt);
        add(line('u next', ['> ', el('i', 'caret')]));
        await wait(T.hold);
        body.classList.add('clear'); await wait(T.fade);
      }
    })();

    new IntersectionObserver((es) => { paused = !es[0].isIntersecting; }).observe(root);
  }

  document.querySelectorAll('.pg-term').forEach(term);
})();

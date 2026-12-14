(() => {
  const isZh = (document.documentElement.lang || '').toLowerCase().startsWith('zh');

  // 1. Live 8-Capability Academic Workflow Indicator Widget
  const widget = document.getElementById('work-widget');
  if (widget) {
    const markEl = document.getElementById('work-mark');
    const statusEl = document.getElementById('work-status');
    const timerEl = document.getElementById('work-timer');
    const dockEl = document.getElementById('work-dock');
    const motionBtns = [...widget.querySelectorAll('.motion-btn[data-motion]')];

    const MODULES = [
      { id: 'texlive', label: 'TeX Live', icon: './icons/texlive.svg', color: '#60A5FA', glow: 'rgba(96,165,250,0.34)', zh: 'latexmk 增量编译 PDF 完成', en: 'latexmk incremental PDF built', motion: 'spin', metricZh: '496ms', metricEn: '496ms' },
      { id: 'pdfjs', label: 'PDF.js', icon: './icons/pdfjs.svg', color: '#FCA5A5', glow: 'rgba(248,113,113,0.30)', zh: 'PDF.js 保位置热更新就绪', en: 'PDF.js scroll-preserving reload', motion: 'breathe', metricZh: '60fps', metricEn: '60fps' },
      { id: 'pandoc', label: 'Pandoc', icon: './icons/pandoc.svg', color: '#34D399', glow: 'rgba(52,211,153,0.32)', zh: 'Pandoc HTML5 并行编译完成', en: 'Pandoc HTML5 parallel build', motion: 'bounce', metricZh: 'HTML5', metricEn: 'HTML5' },
      { id: 'synctex', label: 'SyncTeX', icon: './icons/synctex.svg', color: '#818CF8', glow: 'rgba(129,140,248,0.34)', zh: 'LaTeX ↔ HTML ↔ PDF 三向定位', en: 'LaTeX ↔ HTML ↔ PDF 3-way sync', motion: 'bounce', metricZh: '3-Way', metricEn: '3-Way' },
      { id: 'translate', label: isZh ? '双语翻译' : 'Translate', icon: './icons/translate.svg', color: '#FBBF24', glow: 'rgba(251,191,36,0.30)', zh: '公式保护双语翻译 + KaTeX 渲染', en: 'Math-safe translation + KaTeX', motion: 'breathe', metricZh: 'KaTeX', metricEn: 'KaTeX' },
      { id: 'ai-tab', label: 'AI Tab', icon: './icons/ai-tab.svg', color: '#A78BFA', glow: 'rgba(167,139,250,0.36)', zh: 'AI 上下文虚影与图注标签补全', en: 'AI ghost text & figure captions', motion: 'breathe', metricZh: '0ms Cache', metricEn: '0ms Cache' },
      { id: 'ecdict', label: 'ECDICT', icon: './icons/ecdict.svg', color: '#2DD4BF', glow: 'rgba(45,212,191,0.32)', zh: '内置 5.8 万词频词典 · Frecency', en: 'Bundled 58k ECDICT · Frecency', motion: 'bounce', metricZh: '3.6 MB', metricEn: '3.6 MB' },
      { id: 'agent', label: isZh ? '18 工具' : '18 Tools', icon: './icons/agent.svg', color: '#38BDF8', glow: 'rgba(56,189,248,0.34)', zh: '18 个原生 DSH Agent 协作工具', en: '18 native DSH Agent tools', motion: 'spin', metricZh: 'MCP / DSH', metricEn: 'MCP / DSH' },
    ];

    const svgCache = new Map();
    let idx = 0;
    let lockedMotion = null;
    let rotateTimer = null;

    Promise.all(
      MODULES.map((m) =>
        fetch(m.icon)
          .then((r) => r.text())
          .then((txt) => svgCache.set(m.id, txt))
          .catch(() => svgCache.set(m.id, '')),
      ),
    ).then(() => {
      dockEl.style.gridTemplateColumns = 'repeat(8, minmax(0, 1fr))';
      dockEl.innerHTML = MODULES.map(
        (m, i) =>
          `<button type="button" class="dock-btn" data-idx="${i}" aria-pressed="${i === 0}"><span class="di">${svgCache.get(m.id) || ''}</span><span>${m.label}</span></button>`,
      ).join('');

      const dockBtns = [...dockEl.querySelectorAll('.dock-btn')];
      function render(nextIdx) {
        idx = nextIdx;
        const m = MODULES[idx];
        const motion = lockedMotion || m.motion;
        widget.style.setProperty('--w-glow', m.glow);
        widget.style.setProperty('--w-accent', m.color);
        markEl.setAttribute('data-motion', motion);
        markEl.innerHTML = svgCache.get(m.id) || '';
        statusEl.textContent = isZh ? m.zh : m.en;
        timerEl.textContent = isZh ? m.metricZh : m.metricEn;
        dockBtns.forEach((b, i) => b.setAttribute('aria-pressed', String(i === idx)));
        motionBtns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.motion === motion)));
      }

      function startAuto() {
        clearInterval(rotateTimer);
        rotateTimer = setInterval(() => render((idx + 1) % MODULES.length), 2400);
      }

      dockBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          render(Number(btn.dataset.idx));
          startAuto();
        });
      });

      motionBtns.forEach((btn) => {
        btn.addEventListener('click', () => {
          lockedMotion = btn.dataset.motion;
          render(idx);
        });
      });

      render(0);
      startAuto();
    });
  }

  // 2. Interactive Showcase Tabs
  const tabs = [...document.querySelectorAll('.stage-tab[aria-controls]')];
  const panels = new Map(
    tabs.map((tab) => [tab, document.getElementById(tab.getAttribute('aria-controls'))]),
  );
  const caption = document.getElementById('stage-caption');

  function activate(target) {
    for (const [tab, panel] of panels) {
      const active = tab === target;
      tab.setAttribute('aria-selected', String(active));
      if (panel) panel.hidden = !active;
    }
    if (caption && target.dataset.caption) caption.textContent = target.dataset.caption;
  }

  for (const tab of tabs) tab.addEventListener('click', () => activate(tab));

  // 3. Native Interactive Click-Star CTA Animation Loop
  const starScene = document.getElementById('star-anim-scene');
  if (starScene) {
    const starBtn = starScene.querySelector('.star-btn-live');
    const countEl = starScene.querySelector('.star-count-pill');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let timers = [];
    let loopTimer = null;

    const triggerBurst = () => {
      starScene.classList.remove('is-bursting');
      void starScene.offsetWidth;
      starScene.classList.add('is-bursting');
    };

    const setPhase = (phase) => {
      starScene.setAttribute('data-phase', phase);
      if (countEl) countEl.textContent = phase === 'starred' ? '★ +1' : '★';
    };

    const runCycle = () => {
      timers.forEach(clearTimeout);
      timers = [];
      setPhase('idle');
      starScene.classList.remove('is-bursting');
      timers.push(setTimeout(() => setPhase('aim'), 420));
      timers.push(setTimeout(() => setPhase('press'), 1080));
      timers.push(
        setTimeout(() => {
          setPhase('starred');
          triggerBurst();
        }, 1260),
      );
      timers.push(setTimeout(() => setPhase('idle'), 3200));
    };

    if (!reduced) {
      runCycle();
      loopTimer = setInterval(runCycle, 3700);
      starScene.addEventListener('mouseenter', () => {
        clearInterval(loopTimer);
        timers.forEach(clearTimeout);
        setPhase('starred');
        triggerBurst();
      });
      starScene.addEventListener('mouseleave', () => {
        clearInterval(loopTimer);
        runCycle();
        loopTimer = setInterval(runCycle, 3700);
      });
    } else {
      setPhase('starred');
    }

    if (starBtn) {
      starBtn.addEventListener('click', () => {
        setPhase('starred');
        triggerBurst();
      });
    }
  }

  // 4. Image Zoom Lightbox
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = lightbox?.querySelector('img');
  if (lightbox && lightboxImg) {
    document.querySelectorAll('img[data-zoomable]').forEach((img) => {
      img.addEventListener('click', () => {
        lightboxImg.src = img.src;
        lightboxImg.alt = img.alt;
        lightbox.hidden = false;
      });
    });
    lightbox.addEventListener('click', () => {
      lightbox.hidden = true;
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !lightbox.hidden) lightbox.hidden = true;
    });
  }
})();

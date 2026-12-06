(function () {
  'use strict';

  const STAGE_W = 1280;
  const STAGE_H = 720;

  const slides = Array.from(document.querySelectorAll('.slide'));
  const totalSlides = slides.length;

  const stageViewport = document.getElementById('stageViewport');
  const stageCanvas = document.getElementById('stageCanvas');
  const progressBar = document.getElementById('progressBar');
  const slideCounter = document.getElementById('slideCounter');
  const slideTitleLabel = document.getElementById('slideTitleLabel');

  const btnPrev = document.getElementById('btnPrev');
  const btnNext = document.getElementById('btnNext');
  const btnNotes = document.getElementById('btnNotes');
  const btnOverview = document.getElementById('btnOverview');
  const btnPrint = document.getElementById('btnPrint');
  const btnFullscreen = document.getElementById('btnFullscreen');

  const notesDrawer = document.getElementById('notesDrawer');
  const notesSlideIdx = document.getElementById('notesSlideIdx');
  const notesContent = document.getElementById('notesContent');
  const btnCloseNotes = document.getElementById('btnCloseNotes');

  const overviewModal = document.getElementById('overviewModal');
  const overviewGrid = document.getElementById('overviewGrid');
  const btnCloseOverview = document.getElementById('btnCloseOverview');

  const lightboxModal = document.getElementById('lightboxModal');
  const lightboxImg = document.getElementById('lightboxImg');
  const lightboxCaption = document.getElementById('lightboxCaption');
  const btnCloseLightbox = document.getElementById('btnCloseLightbox');

  let currentIndex = 0;
  let hudRevealTimer = null;

  /* ------------------------------------------------------------------------
     1. 16:9 舞台自适应缩放
  ------------------------------------------------------------------------ */
  function fitStage() {
    const rect = stageViewport.getBoundingClientRect();
    const isFs = document.body.classList.contains('is-fullscreen');
    const padX = isFs ? 0 : 40;
    const padY = isFs ? 0 : 78;
    const availW = Math.max(320, rect.width - padX);
    const availH = Math.max(180, rect.height - padY);
    const scale = Math.min(availW / STAGE_W, availH / STAGE_H);
    stageCanvas.style.transform = `scale(${scale.toFixed(4)})`;
  }

  /* ------------------------------------------------------------------------
     2. 页内步骤（第 5、6 页）与幻灯片统一状态同步
  ------------------------------------------------------------------------ */
  const tabTitleMap = {
    's5-1': '步骤 1：录入产品资料（官网 / 说明书 / 画册）',
    's5-2': '步骤 2：AI 自动生成可编辑“产品画像”与差异化卖点',
    's5-3': '步骤 3：全网 + 社媒 + 地图多渠道自动探索',
    's5-4': '步骤 4：自动按域名去重与 A/B/C 分级评分',
    's6-1': '开发信草稿：结合目标公司背景定制，人工把关再发',
    's6-2': '工作区邮箱（v0.6.4）：按联系人聚合时间线，像微信一样跟进',
  };

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function getSlideTabs(slide) {
    return Array.from(slide.querySelectorAll('[data-tab-group]'));
  }

  function getActiveTabIndex(slide) {
    const tabs = getSlideTabs(slide);
    if (!tabs.length) return -1;
    const idx = tabs.findIndex((el) => el.classList.contains('is-active'));
    return idx >= 0 ? idx : 0;
  }

  function activateTab(btn) {
    if (!btn) return;
    const group = btn.dataset.tabGroup;
    const targetId = btn.dataset.tabTarget;

    document
      .querySelectorAll(`[data-tab-group="${group}"]`)
      .forEach((el) => el.classList.toggle('is-active', el === btn));

    document
      .querySelectorAll(`[data-tab-panel="${group}"]`)
      .forEach((panel) => panel.classList.toggle('is-active', panel.id === targetId));

    const titleEl = document.getElementById(`${group}Title`);
    if (titleEl && tabTitleMap[targetId]) {
      titleEl.textContent = tabTitleMap[targetId];
    }

    syncHudState();
  }

  function syncHudState() {
    const activeSlide = slides[currentIndex];
    const title = activeSlide.dataset.title || `第 ${currentIndex + 1} 页`;
    const note = activeSlide.dataset.note || '本页暂无演讲备注。';
    const tabs = getSlideTabs(activeSlide);
    const tabIdx = getActiveTabIndex(activeSlide);

    const stepSuffix = tabs.length > 1 ? ` · 步骤 ${tabIdx + 1}/${tabs.length}` : '';
    slideCounter.textContent = `${pad2(currentIndex + 1)} / ${pad2(totalSlides)}${stepSuffix}`;
    slideTitleLabel.textContent = title;

    const subProgress = tabs.length > 1 ? (tabIdx + 1) / tabs.length : 1;
    const overallProgress = ((currentIndex + subProgress) / totalSlides) * 100;
    progressBar.style.width = `${overallProgress}%`;

    notesSlideIdx.textContent = `第 ${currentIndex + 1} / ${totalSlides} 页${stepSuffix}`;
    notesContent.textContent = note;

    btnPrev.disabled = currentIndex === 0 && (tabs.length <= 1 || tabIdx <= 0);
    btnNext.disabled = currentIndex === totalSlides - 1 && (tabs.length <= 1 || tabIdx >= tabs.length - 1);
  }

  function goToSlide(index, options = {}) {
    const { updateHash = true, enterFrom = 'start' } = options;
    const target = Math.max(0, Math.min(totalSlides - 1, index));
    currentIndex = target;

    slides.forEach((slide, idx) => {
      slide.classList.toggle('is-active', idx === currentIndex);
    });

    const activeSlide = slides[currentIndex];
    const tabs = getSlideTabs(activeSlide);
    if (tabs.length > 1) {
      const targetTab = enterFrom === 'end' ? tabs[tabs.length - 1] : tabs[0];
      activateTab(targetTab);
    } else {
      syncHudState();
    }

    if (updateHash) {
      history.replaceState(null, '', `#slide-${currentIndex + 1}`);
    }

    syncOverviewActive();
  }

  // 类似 PowerPoint / Keynote：优先推进当前页内步骤，最后一步再翻到下一页
  function nextStep(skipInSlideSteps = false) {
    const activeSlide = slides[currentIndex];
    const tabs = getSlideTabs(activeSlide);
    const tabIdx = getActiveTabIndex(activeSlide);

    if (!skipInSlideSteps && tabs.length > 1 && tabIdx < tabs.length - 1) {
      activateTab(tabs[tabIdx + 1]);
      return;
    }

    if (currentIndex < totalSlides - 1) {
      goToSlide(currentIndex + 1, { enterFrom: 'start' });
    }
  }

  function prevStep(skipInSlideSteps = false) {
    const activeSlide = slides[currentIndex];
    const tabs = getSlideTabs(activeSlide);
    const tabIdx = getActiveTabIndex(activeSlide);

    if (!skipInSlideSteps && tabs.length > 1 && tabIdx > 0) {
      activateTab(tabs[tabIdx - 1]);
      return;
    }

    if (currentIndex > 0) {
      goToSlide(currentIndex - 1, { enterFrom: skipInSlideSteps ? 'start' : 'end' });
    }
  }

  function readInitialHash() {
    const match = window.location.hash.match(/^#slide-(\d+)$/);
    if (match) {
      const idx = parseInt(match[1], 10) - 1;
      if (!Number.isNaN(idx) && idx >= 0 && idx < totalSlides) {
        return idx;
      }
    }
    return 0;
  }

  function setupInteractiveTabs() {
    const triggers = document.querySelectorAll('[data-tab-group]');
    triggers.forEach((btn) => {
      btn.addEventListener('click', () => {
        activateTab(btn);
        btn.blur();
      });
    });
  }

  /* ------------------------------------------------------------------------
     4. 目录总览弹窗 (G)
  ------------------------------------------------------------------------ */
  function buildOverview() {
    overviewGrid.innerHTML = '';
    slides.forEach((slide, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'overview-item';
      btn.dataset.index = String(idx);
      btn.innerHTML = `
        <span class="overview-num">SLIDE ${pad2(idx + 1)}</span>
        <span class="overview-name">${slide.dataset.title || `第 ${idx + 1} 页`}</span>
      `;
      btn.addEventListener('click', () => {
        goToSlide(idx);
        closeOverview();
      });
      overviewGrid.appendChild(btn);
    });
    syncOverviewActive();
  }

  function syncOverviewActive() {
    const items = overviewGrid.querySelectorAll('.overview-item');
    items.forEach((item, idx) => {
      item.classList.toggle('is-current', idx === currentIndex);
    });
  }

  function openOverview() {
    overviewModal.hidden = false;
    btnOverview.classList.add('is-active');
  }

  function closeOverview() {
    overviewModal.hidden = true;
    btnOverview.classList.remove('is-active');
  }

  function toggleOverview() {
    if (overviewModal.hidden) {
      openOverview();
    } else {
      closeOverview();
    }
  }

  /* ------------------------------------------------------------------------
     5. 演讲者备注抽屉 (N)
  ------------------------------------------------------------------------ */
  function toggleNotes(forceState) {
    const shouldOpen = typeof forceState === 'boolean' ? forceState : notesDrawer.hidden;
    notesDrawer.hidden = !shouldOpen;
    btnNotes.classList.toggle('is-active', shouldOpen);
  }

  /* ------------------------------------------------------------------------
     6. 截图点击放大 Lightbox
  ------------------------------------------------------------------------ */
  function openLightbox(src, caption) {
    lightboxImg.src = src;
    lightboxImg.alt = caption || '产品界面放大图';
    lightboxCaption.textContent = caption || '';
    lightboxModal.hidden = false;
  }

  function closeLightbox() {
    lightboxModal.hidden = true;
    lightboxImg.src = '';
  }

  function setupLightbox() {
    const zoomables = document.querySelectorAll('[data-zoom]');
    zoomables.forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const src = el.dataset.zoom || el.getAttribute('src');
        const caption = el.dataset.caption || el.getAttribute('alt') || '';
        if (src) {
          openLightbox(src, caption);
        }
      });
    });

    btnCloseLightbox.addEventListener('click', closeLightbox);
    lightboxModal.addEventListener('click', (e) => {
      if (e.target === lightboxModal) {
        closeLightbox();
      }
    });
  }

  /* ------------------------------------------------------------------------
     7. 全屏模式 (F) 与 HUD 自动隐藏
  ------------------------------------------------------------------------ */
  function toggleFullscreen() {
    if (!document.fullscreenElement) {
      document.documentElement.requestFullscreen?.().catch(() => {});
    } else {
      document.exitFullscreen?.().catch(() => {});
    }
  }

  function syncFullscreenClass() {
    const isFs = Boolean(document.fullscreenElement);
    document.body.classList.toggle('is-fullscreen', isFs);
    btnFullscreen.textContent = isFs ? '退出全屏 (Esc)' : '全屏演示 (F)';
    fitStage();
  }

  function setupFullscreenHudReveal() {
    window.addEventListener('mousemove', (e) => {
      if (!document.body.classList.contains('is-fullscreen')) return;
      if (window.innerHeight - e.clientY < 80) {
        document.body.classList.add('show-hud');
        clearTimeout(hudRevealTimer);
        hudRevealTimer = setTimeout(() => {
          document.body.classList.remove('show-hud');
        }, 2200);
      }
    });
  }

  /* ------------------------------------------------------------------------
     8. 键盘与触控滑动事件
  ------------------------------------------------------------------------ */
  function setupKeyboard() {
    window.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.key === 'Escape') {
        if (!lightboxModal.hidden) {
          closeLightbox();
          return;
        }
        if (!overviewModal.hidden) {
          closeOverview();
          return;
        }
        if (!notesDrawer.hidden) {
          toggleNotes(false);
          return;
        }
        return;
      }

      if (!lightboxModal.hidden || !overviewModal.hidden) {
        if (e.key.toLowerCase() === 'g' && !overviewModal.hidden) {
          closeOverview();
        }
        return;
      }

      switch (e.key) {
        case 'ArrowRight':
        case 'PageDown':
        case ' ':
          e.preventDefault();
          nextStep(e.shiftKey);
          break;
        case 'ArrowLeft':
        case 'PageUp':
          e.preventDefault();
          prevStep(e.shiftKey);
          break;
        case 'Home':
          e.preventDefault();
          goToSlide(0);
          break;
        case 'End':
          e.preventDefault();
          goToSlide(totalSlides - 1);
          break;
        case 'f':
        case 'F':
          e.preventDefault();
          toggleFullscreen();
          break;
        case 'g':
        case 'G':
          e.preventDefault();
          toggleOverview();
          break;
        case 'n':
        case 'N':
          e.preventDefault();
          toggleNotes();
          break;
        default:
          break;
      }
    });
  }

  function setupTouchSwipe() {
    let startX = 0;
    let startY = 0;

    stageViewport.addEventListener(
      'touchstart',
      (e) => {
        if (e.touches.length !== 1) return;
        startX = e.touches[0].clientX;
        startY = e.touches[0].clientY;
      },
      { passive: true }
    );

    stageViewport.addEventListener(
      'touchend',
      (e) => {
        if (e.changedTouches.length !== 1) return;
        const dx = e.changedTouches[0].clientX - startX;
        const dy = e.changedTouches[0].clientY - startY;
        if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.4) {
          if (dx < 0) nextStep();
          else prevStep();
        }
      },
      { passive: true }
    );
  }

  /* ------------------------------------------------------------------------
     9. 初始化绑定
  ------------------------------------------------------------------------ */
  btnPrev.addEventListener('click', () => prevStep());
  btnNext.addEventListener('click', () => nextStep());
  btnNotes.addEventListener('click', () => toggleNotes());
  btnCloseNotes.addEventListener('click', () => toggleNotes(false));
  btnOverview.addEventListener('click', toggleOverview);
  btnCloseOverview.addEventListener('click', closeOverview);
  overviewModal.addEventListener('click', (e) => {
    if (e.target === overviewModal) closeOverview();
  });
  btnFullscreen.addEventListener('click', toggleFullscreen);
  btnPrint.addEventListener('click', () => window.print());

  document.addEventListener('fullscreenchange', syncFullscreenClass);
  window.addEventListener('resize', fitStage);
  window.addEventListener('hashchange', () => {
    goToSlide(readInitialHash(), { updateHash: false });
  });

  buildOverview();
  setupInteractiveTabs();
  setupLightbox();
  setupKeyboard();
  setupTouchSwipe();
  setupFullscreenHudReveal();

  fitStage();
  goToSlide(readInitialHash(), { updateHash: false });
})();

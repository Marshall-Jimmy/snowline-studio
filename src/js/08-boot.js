/* =========================================================================
   08 · boot — wire everything together
   ========================================================================= */
'use strict';

(function bootSnowline() {
  const t0 = performance.now();

  function fatal(err) {
    console.error('[snowline] fatal', err);
    const boot = document.getElementById('boot');
    if (boot) {
      boot.innerHTML = `<div style="max-width:520px;padding:24px;font:13px/1.6 -apple-system,sans-serif;color:#f2f2f5">
        <div style="font-size:17px;font-weight:600;margin-bottom:8px">Snowline 启动失败</div>
        <div style="color:#a2a2ac;white-space:pre-wrap">${String(err?.stack || err)}</div></div>`;
      boot.classList.remove('is-done');
    }
  }

  try {
    const boot = $('#boot');
    const result = Store.bootstrap();

    View.mount($('#scene'));
    UI.init();
    UI.setTool('select', { silent: true });
    InteractionAPI.bind();
    Collab.init();

    const fitNow = (animate = false) => View.fit(docBounds(Store.doc), { padding: 48, animate, maxScale: 56 });
    fitNow(false);

    // if the room is empty locally but the server sends content, frame it
    if (!Store.doc.elements.length) {
      setTimeout(() => {
        if (Store.doc.elements.length) fitNow(true);
      }, 1400);
    }

    setTimeout(() => boot?.classList.add('is-done'), 380);
    setTimeout(() => { if (motionOK()) gsap.fromTo('#scene', { opacity: .0 }, { opacity: 1, duration: .5, ease: 'power2.out' }); }, 360);

    // keep the latency chip honest
    setInterval(async () => {
      if (Collab.mode !== 'server') return;
      const info = await Collab.pingServer();
      if (info) {
        Collab.status = 'online';
        UI.renderSyncState();
      }
    }, 15000);

    addEventListener('beforeunload', () => { try { Store.saveNow(); } catch { /* noop */ } });

    window.SNOWLINE = { Store, View, UI, Collab, InteractionAPI, exampleDoc, docToJSON, docStats, healthCheck };
    console.info(`[snowline] ready in ${Math.round(performance.now() - t0)}ms · ${Store.doc.elements.length} elements · ${Collab.mode}`);
  } catch (err) {
    fatal(err);
  }
})();

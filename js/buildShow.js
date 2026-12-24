/**
 * MODE « PRÉSENTER AU CLIENT » : la maison se construit pendant que le budget monte.
 *
 * Plein écran ouvert depuis l'estimation. Un seul temps `t` (0 à 6) commande la maquette (BuildShowModel),
 * le montant et les textes ; le curseur, la lecture et le clavier ne font que déplacer `t`.
 * Les montants viennent de CostEstimate (tranches de chantier, au m²) et la TVA de PdfIdentity, comme le
 * devis : jamais les prix internes du cabinet.
 */
const BuildShow = (() => {
  const SECONDS = 3.4, PAUSE = 0.8; // durée d'une étape, puis arrêt pour lire le montant
  const TITLES = { fondations: 'Les fondations', elevation: 'Les murs', 'hors-eau': 'Le toit', 'hors-air': 'Portes, fenêtres et réseaux', finitions: 'Les finitions' };
  const SHORT = { fondations: 'Fondations', elevation: 'Murs', 'hors-eau': 'Toit', 'hors-air': 'Ouvertures', finitions: 'Finitions' };
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const pick = range => ({ low: Number(range?.low) || 0, mid: Number(range?.mid) || 0, high: Number(range?.high) || 0 });

  /**
   * Étapes et montants cumulés. Les cinq tranches donnent les travaux seuls ; la dernière étape ajoute
   * imprévus, permis et, s'il y a lieu, la TVA : son total est celui du devis client.
   * @param tax résultat de PdfIdentity.vatAmounts (null si la TVA est déjà dans les prix)
   */
  function timeline(estimate, tax = null) {
    const steps = (estimate.phases || []).map(p => ({
      id: p.id, title: p.id === 'elevation' && (Number(estimate.quantities?.levels) || 1) > 1 ? 'Les murs et l’étage' : TITLES[p.id] || p.label,
      short: SHORT[p.id] || p.label, text: p.milestone, own: pick(p), total: { low: p.cumulLow, mid: p.cumulMid, high: p.cumulHigh }
    }));
    const lot = id => pick((estimate.lots || []).find(l => l.id === id));
    const works = steps.length ? steps[steps.length - 1].total : pick(null);
    const total = pick(tax ? tax.works.ttc : estimate.total);
    const rows = [['Travaux', works.mid], ['Imprévus', lot('imprevus').mid], ['Permis de bâtir', lot('permis').mid]];
    if (tax) rows.push(['TVA 19,25 %', tax.works.vat.mid]);
    const names = { etudes: 'études', exterieurs: 'extérieurs', terrain: 'terrain' };
    const extras = (estimate.annexes || []).map(a => names[a.id] || a.label);
    const listed = extras.length > 1 ? `${extras.slice(0, -1).join(', ')} et ${extras[extras.length - 1]}` : extras[0] || '';
    steps.push({
      id: 'livraison', title: 'Votre maison', short: 'Livraison', text: `Budget des travaux, imprévus${tax ? ', permis et TVA compris' : ' et permis compris'}`,
      own: { low: total.low - works.low, mid: total.mid - works.mid, high: total.high - works.high }, total, rows: rows.filter(([, v]) => v > 0),
      overall: estimate.overall ? { label: `Avec ${listed}`, ...pick(tax?.overall ? tax.overall.ttc : estimate.overall) } : null
    });
    return steps;
  }

  /** Montant affiché à l'instant t : il monte avec les travaux de l'étape en cours. */
  function amountAt(steps, t, key = 'mid') {
    const at = clamp(t, 0, steps.length), i = Math.min(steps.length - 1, Math.floor(at));
    const before = i ? steps[i - 1].total[key] : 0;
    return before + (steps[i].total[key] - before) * (at - i);
  }
  /** Étape montrée à l'instant t : à un arrêt pile, celle qui vient de se terminer. */
  const stepAt = (steps, t) => clamp(Math.ceil(t - 1e-6) - 1, 0, steps.length - 1);

  // ---------- Écran ----------
  function el(tag, attributes, ...children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attributes || {})) if (v !== null && v !== undefined && v !== false) node.setAttribute(k, v === true ? '' : v);
    node.append(...children.filter(c => c !== null && c !== undefined));
    return node;
  }
  const icon = (button, name, text) => { if (window.Icons) Icons.label(button, name, text); else button.textContent = text; };

  function open({ project, estimate, name = 'Projet', tax = null }) {
    const C = CostEstimate, steps = timeline(estimate, tax), N = steps.length;
    const million = v => `${(v / 1e6).toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} M`;
    const plain = v => C.formatXAF(v).replace(/\s*FCFA$/, '');
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const opener = document.activeElement;

    const stage = el('div', { class: 'show-stage', 'aria-hidden': 'true' });
    const close = el('button', { type: 'button', class: 'show-close' });
    icon(close, 'close', 'Quitter');
    const ui = {
      count: el('p', { class: 'show-eyebrow' }), title: el('h3', { class: 'show-title' }), text: el('p', { class: 'show-text' }),
      amount: el('strong'), label: el('p', { class: 'show-label' }), range: el('p', { class: 'show-range' }), recap: el('dl', { class: 'show-recap', hidden: true }),
      live: el('p', { class: 'ed-sr-only', role: 'status', 'aria-live': 'polite' }), play: el('button', { type: 'button', class: 'show-play' }),
      slider: el('input', { type: 'range', min: 0, max: N, step: 0.01, value: 0, 'aria-label': 'Avancement du chantier' })
    };
    const last = steps[N - 1];
    ui.recap.append(...last.rows.map(([label, value]) => el('div', null, el('dt', null, label), el('dd', null, plain(value)))));
    if (last.overall) ui.recap.append(el('div', { class: 'show-overall' }, el('dt', null, last.overall.label), el('dd', null, plain(last.overall.mid))));
    const jumps = steps.map((s, i) => {
      const b = el('button', { type: 'button' }, el('span', null, s.short), el('small', null, i < N - 1 ? `+ ${million(s.own.mid)}` : million(s.total.mid)));
      b.setAttribute('aria-label', `Étape ${i + 1} : ${s.title}, ${C.formatXAF(s.total.mid)} au total`);
      b.onclick = () => goTo(i + 1);
      return b;
    });
    const dialog = el('dialog', { class: 'show', id: 'dlg-build-show', 'aria-labelledby': 'show-name' }, stage,
      el('header', { class: 'show-head' }, el('h2', { id: 'show-name' }, name), close),
      el('section', { class: 'show-panel' }, ui.count, ui.title, ui.text, ui.label, el('p', { class: 'show-amount' }, ui.amount, el('span', null, 'FCFA')), ui.range, ui.recap),
      el('footer', { class: 'show-foot' }, ui.play, el('div', { class: 'show-track' }, ui.slider, el('div', { class: 'show-steps', style: `--n:${N}` }, ...jumps)),
        el('p', { class: 'show-note' }, 'Estimation indicative au m², sans valeur de devis. Arbres et terrain : décor.')),
      ui.live);
    document.body.append(dialog);

    // ---------- Temps ----------
    let t = 0, target = null, playing = false, hold = 0, scrub = 0, frame = 0, before = 0, shown = -1, closed = false;
    let view = null;

    function paint() {
      const i = stepAt(steps, t), s = steps[i], done = t >= N - 1e-6;
      ui.amount.textContent = plain(amountAt(steps, t));
      ui.slider.value = t;
      ui.slider.style.setProperty('--fill', `${t / N * 100}%`);
      ui.slider.setAttribute('aria-valuetext', `${s.title}, ${C.formatXAF(amountAt(steps, t))}`);
      jumps.forEach((b, j) => { b.classList.toggle('is-done', t >= j + 1 - 1e-6); if (j === i) b.setAttribute('aria-current', 'step'); else b.removeAttribute('aria-current'); });
      if (i !== shown) {
        shown = i;
        ui.count.textContent = i < N - 1 ? `Étape ${i + 1} sur ${N - 1}` : 'Maison livrée';
        ui.title.textContent = s.title; ui.text.textContent = s.text;
        ui.label.textContent = i < N - 1 ? `Travaux engagés${tax ? ' hors taxes' : ''}` : `Budget estimé${tax ? ' TTC' : ''}`;
        ui.range.textContent = `Fourchette à la fin de l’étape : ${million(s.total.low)} à ${million(s.total.high)}`;
        if (i === N - 1) ui.range.textContent = `Entre ${million(s.total.low)} et ${million(s.total.high)} FCFA`;
        if (window.Motion) Motion.pop([ui.title, ui.text]);
      }
      ui.recap.hidden = !done;
      if (!playing) playLabel();
      dialog.classList.toggle('is-final', done);
      view?.set(t);
    }
    let label = '';
    function playLabel() {
      const next = playing ? 'Pause' : t >= N - 1e-6 ? 'Revoir' : 'Lancer';
      if (next !== label) { label = next; icon(ui.play, playing ? 'pause' : 'play', next); }
    }
    function setPlaying(on) {
      playing = on; hold = 0;
      playLabel();
      wake();
    }
    const announce = () => { const s = steps[stepAt(steps, t)]; ui.live.textContent = `${s.title}. ${C.formatXAF(amountAt(steps, t))}.`; };
    function goTo(next) {
      target = clamp(next, 0, N);
      if (playing) setPlaying(false);
      if (calm) { t = target; target = null; paint(); announce(); }
      wake();
    }
    function toggle() {
      if (playing) return setPlaying(false);
      target = null;
      if (t >= N - 1e-6) { t = 0; paint(); }
      if (calm) return goTo(Math.floor(t + 1e-6) + 1);
      return setPlaying(true);
    }
    function wake() { if (!frame && !closed) { before = performance.now(); frame = requestAnimationFrame(tick); } }
    function tick(now) {
      frame = 0;
      if (closed) return;
      const dt = Math.min(0.25, Math.max(0, (now - before) / 1000)); before = now;
      let busy = scrub > 0; // curseur en cours de déplacement
      scrub = Math.max(0, scrub - dt);
      if (target !== null) {
        const gap = target - t, move = Math.sign(gap) * Math.max(0.5, Math.abs(gap) * 1.6) * dt;
        if (Math.abs(gap) <= Math.abs(move) || !gap) { t = target; target = null; announce(); } else { t += move; busy = true; }
        paint();
      } else if (playing) {
        busy = true;
        if (hold > 0) hold -= dt;
        else {
          const stop = Math.floor(t + 1e-6) + 1;
          t += dt / SECONDS;
          if (t >= stop - 1e-6) { t = stop; hold = PAUSE; announce(); if (t >= N) { setPlaying(false); busy = false; } }
          paint();
        }
      }
      if (view?.draw(dt, { drift: !calm && (playing || t >= N), busy })) busy = true;
      if (busy && !frame) frame = requestAnimationFrame(tick);
    }

    // ---------- Commandes ----------
    ui.play.onclick = toggle;
    ui.slider.oninput = () => { target = null; if (playing) setPlaying(false); t = Number(ui.slider.value); scrub = 0.25; paint(); wake(); };
    ui.slider.onchange = announce;
    const forward = () => goTo(Math.floor((target ?? t) + 1e-6) + 1), backward = () => goTo(Math.ceil((target ?? t) - 1e-6) - 1);
    dialog.addEventListener('keydown', event => {
      const onSlider = event.target === ui.slider;
      if (['PageDown', ...(onSlider ? [] : ['ArrowRight'])].includes(event.key)) { event.preventDefault(); forward(); }
      else if (['PageUp', ...(onSlider ? [] : ['ArrowLeft'])].includes(event.key)) { event.preventDefault(); backward(); }
      else if (event.key === ' ' && event.target.tagName !== 'BUTTON') { event.preventDefault(); toggle(); }
    });
    const resize = () => { view?.resize(); wake(); };
    const onVisible = () => { if (!document.hidden) wake(); };
    const onFullscreen = () => { if (!document.fullscreenElement) dialog.close(); };
    function cleanup() {
      closed = true;
      cancelAnimationFrame(frame);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisible);
      document.removeEventListener('fullscreenchange', onFullscreen);
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      view?.dispose();
      dialog.remove();
      opener?.focus?.();
    }
    close.onclick = () => dialog.close();
    dialog.addEventListener('close', cleanup, { once: true });
    window.addEventListener('resize', resize);
    document.addEventListener('visibilitychange', onVisible);

    dialog.showModal();
    ui.play.focus();
    try { view = createView(stage, project, { wake, calm }); } catch (error) { console.warn('Maquette indisponible :', error); }
    if (!view) stage.append(el('p', { class: 'show-missing' }, 'La maquette 3D ne peut pas s’afficher sur cet appareil. Les montants restent disponibles.'));
    // L'écoute vient après l'entrée en plein écran : un refus laisse la présentation dans la fenêtre.
    dialog.requestFullscreen?.({ navigationUI: 'hide' }).then(() => { if (!closed) document.addEventListener('fullscreenchange', onFullscreen); }).catch(() => {});
    setPlaying(!calm);
    if (calm) t = N;
    paint();
    if (calm) setPlaying(false);
    return dialog;
  }

  // ---------- Image ----------
  function createView(host, project, { wake, calm }) {
    if (typeof THREE === 'undefined' || typeof BuildShowModel === 'undefined') return null;
    const T = THREE;
    let renderer;
    try { renderer = new T.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' }); } catch { return null; }
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = T.PCFSoftShadowMap;
    renderer.shadowMap.autoUpdate = false;
    renderer.outputEncoding = T.sRGBEncoding;
    renderer.toneMapping = T.ACESFilmicToneMapping;
    host.append(renderer.domElement);

    const scene = new T.Scene(), camera = new T.PerspectiveCamera(32, 1, 0.5, 400), model = BuildShowModel.build(T, project);
    scene.add(model.root);
    // Fond nuit de la charte, un peu plus clair derrière la maison
    const backdrop = document.createElement('canvas'); backdrop.width = 512; backdrop.height = 288;
    const sky = backdrop.getContext('2d'), backdropTexture = new T.CanvasTexture(backdrop);
    backdropTexture.encoding = T.sRGBEncoding;
    scene.background = backdropTexture;
    const mix = (a, b, k) => a.map((v, i) => Math.round(v + (b[i] - v) * k));
    let skyAt = -1;
    function paintSky(evening) {
      if (Math.abs(evening - skyAt) < 0.02 && evening !== 1 && evening !== 0 || evening === skyAt) return;
      skyAt = evening;
      const g = sky.createRadialGradient(300, 170, 20, 300, 170, 330);
      g.addColorStop(0, `rgb(${mix([92, 104, 92], [96, 74, 52], evening)})`);
      g.addColorStop(0.5, `rgb(${mix([46, 57, 50], [38, 42, 42], evening)})`);
      g.addColorStop(1, 'rgb(20,26,22)');
      sky.fillStyle = g; sky.fillRect(0, 0, 512, 288);
      backdropTexture.needsUpdate = true;
    }

    const hemi = new T.HemisphereLight(0xe9f0f2, 0x6b6350, 0.6), sun = new T.DirectionalLight(0xfff0d8, 2.3), fill = new T.DirectionalLight(0xa9c2d6, 0.4);
    const [cx, cz] = model.centre, reach = model.radius + 2;
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    Object.assign(sun.shadow.camera, { left: -reach, right: reach, top: reach, bottom: -reach, near: 1, far: 120 });
    sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.03;
    sun.target.position.set(cx, 0, cz);
    fill.position.set(cx - 20, 14, cz - 18); fill.target.position.set(cx, 0, cz);
    scene.add(hemi, sun, sun.target, fill, fill.target);
    const dayColor = new T.Color(0xfff0d8), duskColor = new T.Color(0xffa869), dayHemi = new T.Color(0xe9f0f2), duskHemi = new T.Color(0x7f96b8);

    // Reflets doux pour le vitrage et le métal
    const pmrem = new T.PMREMGenerator(renderer), studio = new T.Scene();
    studio.add(new T.Mesh(new T.SphereGeometry(40, 24, 12), new T.MeshBasicMaterial({ color: 0x5b6a6c, side: T.BackSide })));
    const lamp = new T.Mesh(new T.PlaneGeometry(50, 18), new T.MeshBasicMaterial({ color: 0xffffff, side: T.DoubleSide }));
    lamp.position.set(0, 24, 20); lamp.lookAt(0, 0, 0); studio.add(lamp);
    const reflections = pmrem.fromScene(studio, 0.035);
    pmrem.dispose();
    studio.traverse(o => { o.geometry?.dispose(); o.material?.dispose(); });
    model.root.traverse(o => { if (o.material?.isMeshStandardMaterial) { o.material.envMap = reflections.texture; o.material.envMapIntensity = o.material.metalness > 0.2 ? 0.9 : 0.16; } });

    // ---------- Caméra : tourne avec le chantier ; la souris ou le doigt s'y ajoute ----------
    let time = 0, turn = 0, tilt = 0, zoom = 1, spin = 0, dirty = true, shadows = true, lost = false;
    const pointers = new Map();
    const canvas = renderer.domElement;
    let pinch = 0;
    canvas.addEventListener('pointerdown', e => { canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, [e.clientX, e.clientY]); pinch = 0; });
    canvas.addEventListener('pointermove', e => {
      const from = pointers.get(e.pointerId);
      if (!from) return;
      pointers.set(e.pointerId, [e.clientX, e.clientY]);
      if (pointers.size > 1) {
        const [a, b] = [...pointers.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]);
        if (pinch) zoom = clamp(zoom * pinch / d, 0.45, 1.6);
        pinch = d;
      } else { turn -= (e.clientX - from[0]) * 0.006; tilt = clamp(tilt + (e.clientY - from[1]) * 0.004, -0.4, 0.95); }
      dirty = true; wake();
    });
    const release = e => { pointers.delete(e.pointerId); pinch = 0; wake(); };
    canvas.addEventListener('pointerup', release); canvas.addEventListener('pointercancel', release);
    canvas.addEventListener('wheel', e => { e.preventDefault(); zoom = clamp(zoom * (e.deltaY > 0 ? 1.08 : 0.93), 0.45, 1.6); dirty = true; wake(); }, { passive: false });
    canvas.addEventListener('webglcontextlost', e => { e.preventDefault(); lost = true; });
    canvas.addEventListener('webglcontextrestored', () => { lost = false; dirty = shadows = true; wake(); });

    // Définition : allégée pendant le mouvement selon la vitesse de l'ordinateur, pleine à l'arrêt.
    let budget = 1.5e6, ratio = 0, slow = 0, frames = 0;
    function sharpness(still) {
      const full = Math.min(window.devicePixelRatio || 1, 1.75);
      const next = still ? full : clamp(Math.sqrt(budget / (width * height)), 0.6, full);
      if (Math.abs(next - ratio) < 0.01) return;
      ratio = next;
      renderer.setPixelRatio(ratio); renderer.setSize(width, height, false);
    }
    function pace(dt) {
      slow += dt; frames++;
      if (frames < 15) return;
      if (slow / frames > 0.04) budget = Math.max(7e5, budget * 0.75);
      slow = frames = 0;
    }

    let width = 1, height = 1, wide = true, ended = false;
    function frameHouse() {
      // La maison se place à droite du texte sur grand écran, au-dessus sur téléphone
      const dx = wide ? -Math.min(width * 0.165, 260) : 0, dy = wide ? height * 0.045 : height * (ended ? 0.25 : 0.17);
      camera.setViewOffset(width, height, dx, dy, width, height);
    }
    function resize() {
      width = Math.max(1, host.clientWidth); height = Math.max(1, host.clientHeight); wide = width >= 900;
      ratio = 0; sharpness(true);
      camera.aspect = width / height;
      frameHouse();
      dirty = true;
    }
    function place() {
      const k = time / BuildShowModel.STAGES, yaw = 0.95 - 0.55 * k + turn + spin, pitch = clamp(0.56 - 0.3 * k + tilt, 0.06, 1.45);
      const free = wide ? Math.min(camera.aspect * 0.68, 0.82) : Math.min(camera.aspect * 0.98, 0.62);
      const distance = model.size * 1.12 / Math.tan(camera.fov * Math.PI / 360) / free * zoom;
      const y = model.height * 0.42;
      camera.position.set(cx + distance * Math.cos(pitch) * Math.sin(yaw), y + distance * Math.sin(pitch), cz + distance * Math.cos(pitch) * Math.cos(yaw));
      camera.lookAt(cx, y, cz);
    }
    function light() {
      const evening = clamp((time - BuildShowModel.STAGE.evening) / 0.8, 0, 1), day = time / BuildShowModel.STAGES;
      const angle = 0.25 + day * 0.95, up = 0.95 - 0.42 * day - 0.2 * evening;
      sun.position.set(cx + 45 * Math.cos(up) * Math.sin(angle), 45 * Math.sin(up), cz + 45 * Math.cos(up) * Math.cos(angle));
      sun.color.lerpColors(dayColor, duskColor, evening); sun.intensity = 2.3 - 1.2 * evening;
      hemi.color.lerpColors(dayHemi, duskHemi, evening); hemi.intensity = 0.6 - 0.15 * evening;
      renderer.toneMappingExposure = 0.98;
      paintSky(evening);
    }
    let lit = -1;
    resize();
    return {
      resize,
      set(t) { if (t === time && lit >= 0) return; time = t; if (model.apply(t)) shadows = true; dirty = true; },
      /** Dessine si besoin ; vrai tant que l'image bouge d'elle-même. */
      draw(dt, { drift, busy }) {
        const moving = drift && !pointers.size && !calm;
        if (moving) { spin += dt * 0.035; dirty = true; }
        if (lost) return false;
        const active = busy || moving || pointers.size > 0;
        if (active) pace(dt); else { slow = frames = 0; if (ratio < Math.min(window.devicePixelRatio || 1, 1.75) - 0.01) dirty = true; }
        if (!dirty) return moving;
        dirty = false;
        sharpness(!active);
        if (ended !== (time >= BuildShowModel.STAGES)) { ended = !ended; frameHouse(); }
        if (lit !== time) { if (Math.abs(lit - time) > 0.03 || time % 1 === 0) { shadows = true; lit = time; light(); } }
        place();
        renderer.shadowMap.needsUpdate = shadows; shadows = false;
        renderer.render(scene, camera);
        return moving;
      },
      dispose() { model.dispose(); reflections.dispose(); backdropTexture.dispose(); renderer.dispose(); renderer.forceContextLoss(); }
    };
  }

  return { timeline, amountAt, stepAt, open };
})();

if (typeof window !== 'undefined') window.BuildShow = BuildShow;
if (typeof module !== 'undefined') module.exports = BuildShow;

/**
 * FILM DE LA VISITE — rendu image par image, à l'instant exact de chaque image.
 *
 * Filmé en temps réel, le parcours saccadait sur une carte graphique modeste. Ici chaque image prend le temps qu'il
 * lui faut : la durée, la cadence et le nombre d'images du film ne dépendent plus du poste. Le serveur assemble
 * ensuite le MP4 (server/routes/film.js).
 */
const FilmExport = (() => {
  const BLUR_SAMPLES = 4; // instants moyennés par image, obturateur ouvert la moitié du temps (180°)

  const frameCount = (seconds, fps) => Math.max(2, Math.round(seconds * fps));

  /** Instants (s) à calculer pour l'image k. */
  const sampleTimes = (k, fps, blur) => Array.from({ length: blur ? BLUR_SAMPLES : 1 }, (_, i) => (k + i / BLUR_SAMPLES / 2) / fps);

  const sequenceId = (date = new Date()) => `seq-${date.toISOString().replace(/[-:]/g, '').replace(/\..*$/, '').toLowerCase()}`;

  /** Empreinte de ce qui est filmé : on ne reprend un rendu que si la maison et son aspect n'ont pas changé. */
  function signature(project, hs, pace) {
    const { tourWaypoints, walls, rooms, furniture, canopies, stairwells, config } = project;
    const text = JSON.stringify([tourWaypoints, walls, rooms, furniture, canopies, stairwells, config, pace,
      hs.solarTarget ?? null, hs.nightTarget, hs.explodedTarget, hs.sectionEnabled, hs.livingSceneEnabled, (hs.pbrMaterials || []).map(m => m.color.getHexString())]);
    let h = 2166136261;
    for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16);
  }

  /**
   * Caméra de film. Les images se demandent dans l'ordre : le mouvement est amorti, donc chacune dépend des
   * précédentes ; `skip` rejoue celles déjà rendues sans les dessiner (reprise).
   */
  function camera({ hs, tour, indoors, width, height, fps, seconds, blur = false }) {
    const r = hs.renderer, cam = hs.camera, canvas = r.domElement, frames = frameCount(seconds, fps), length = (frames - 1) / fps;
    const saved = { quality: hs.quality, wind: hs._windTime, ratio: r.getPixelRatio(), aspect: cam.aspect, fit: canvas.style.objectFit };
    if (hs.quality !== 'high') hs.setQuality('high');
    hs.fixedSize = true;
    r.setPixelRatio(1);
    r.setSize(width, height, false);
    canvas.style.objectFit = 'contain';
    cam.aspect = width / height;
    const out = document.createElement('canvas');
    out.width = width; out.height = height;
    const g = out.getContext('2d');
    let last = null;

    const move = (time, draw) => {
      const dt = last === null ? 0 : time - last;
      if (last === null) tour.resetSmoothing();
      last = time;
      if (draw) { hs._windTime = time - dt; hs.updateRealism(dt); }
      tour.update(Math.min(1, time / length), { dt, smooth: true, dwell: true });
      if (!draw) return hs.updateTechnicalAnimations(dt);
      hs.setCeilingsVisible(indoors());
      hs.render(dt);
    };
    return {
      frames,
      skip: k => sampleTimes(k, fps, blur).forEach(t => move(t, false)),
      render(k) {
        if (hs.contextLost) throw new Error('la carte graphique s’est interrompue');
        sampleTimes(k, fps, blur).forEach((t, i) => {
          move(t, true);
          g.globalAlpha = 1 / (i + 1); // moyenne progressive des instants
          g.drawImage(canvas, 0, 0, width, height);
        });
        return out.toDataURL('image/jpeg', 0.93);
      },
      release() {
        hs.fixedSize = false;
        hs._windTime = saved.wind;
        canvas.style.objectFit = saved.fit;
        if (saved.quality !== 'high') hs.setQuality(saved.quality);
        r.setPixelRatio(saved.ratio);
        cam.aspect = saved.aspect;
        hs.onResize();
      }
    };
  }

  const remaining = seconds => (seconds < 90 ? `${Math.max(1, Math.round(seconds))} s` : `${Math.round(seconds / 60)} min`);

  /** Réglages du film. `unfinished` : rendu interrompu encore valable. Résout { fps, width, height, blur, resume } ou null. */
  function ask({ seconds, unfinished }) {
    document.getElementById('film-dialog')?.remove();
    const dialog = document.createElement('dialog');
    dialog.id = 'film-dialog';
    dialog.className = 'book-dialog';
    dialog.setAttribute('aria-labelledby', 'film-title');
    dialog.innerHTML = `<form method="dialog" class="book-form">
      <header class="book-head"><div><p class="book-kicker">Rendu local et gratuit</p><h2 id="film-title">Film de la visite</h2>
        <p class="book-intro">Le parcours est calculé image par image : le film est fluide, même sur un ordinateur modeste. Gardez cet onglet ouvert ; un rendu interrompu peut être repris.</p></div>
        <button type="submit" value="" class="btn-toggle btn-small" aria-label="Fermer">×</button></header>
      <section class="book-block ai-seq-settings">
        <label>Définition <select data-film="size"><option value="1280x720" selected>1280 × 720 (720p)</option><option value="1920x1080">1920 × 1080 (1080p)</option></select></label>
        <label>Images par seconde <select data-film="fps"><option value="30" selected>30 (standard)</option><option value="60">60 (très fluide)</option></select></label>
        <fieldset><legend>Options</legend><label><input type="checkbox" data-film="blur"> Flou de mouvement (rendu 4 fois plus long)</label></fieldset>
      </section>
      <section class="book-block"><p class="book-summary" data-film="summary"></p>
        <div class="book-actions"><button type="submit" value="resume" class="btn-toggle" data-film="resume" hidden></button><button type="submit" value="new" class="btn-toggle book-primary">Rendre le film</button></div></section>
    </form>`;
    const q = name => dialog.querySelector(`[data-film="${name}"]`);
    const settings = () => {
      const [width, height] = q('size').value.split('x').map(Number);
      return { width, height, fps: Number(q('fps').value), blur: q('blur').checked };
    };
    const summarize = () => { q('summary').textContent = `${seconds} s de film, ${frameCount(seconds, settings().fps)} images à calculer.`; };
    dialog.addEventListener('change', summarize);
    summarize();
    if (unfinished) {
      const [s] = unfinished.segments;
      q('resume').hidden = false;
      q('resume').textContent = `Reprendre le film commencé (${Math.floor(s.rendered / s.frames * 100)} %)`;
    }
    document.body.append(dialog);
    return new Promise(resolve => {
      dialog.addEventListener('close', () => {
        const choice = dialog.returnValue, chosen = settings();
        dialog.remove();
        if (choice === 'resume' && unfinished) resolve({ fps: unfinished.fps, width: unfinished.width, height: unfinished.height, blur: unfinished.blur, resume: unfinished });
        else resolve(choice === 'new' ? { ...chosen, resume: null } : null);
      });
      dialog.showModal();
    });
  }

  return { frameCount, sampleTimes, sequenceId, signature, camera, remaining, ask };
})();

if (typeof window !== 'undefined') window.FilmExport = FilmExport;
if (typeof module !== 'undefined') module.exports = FilmExport;

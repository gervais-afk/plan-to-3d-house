/**
 * PONT ARCHICAD dans l'éditeur : « Envoyer vers Archicad », « Contrôler la maquette » et « Dossier de plans ».
 * Les boutons restent masqués tant que le serveur n'annonce pas de pont installé sur ce poste.
 * Le serveur (server/routes/archicad.js) fait le travail ; ici : vérifier, confirmer, afficher.
 */
(() => {
  const E = window.EditorAPI;
  const $ = id => document.getElementById(id);
  const dialog = $('dlg-archicad');
  if (!E || !dialog) return;
  const title = $('dlg-archicad-title'), status = $('archicad-status'), body = $('archicad-body');
  const go = $('archicad-go'), close = $('archicad-close'), cabinetRow = $('archicad-cabinet-row'), cabinet = $('archicad-cabinet');
  const number = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 2 });
  let working = false, timer = null, next = null;

  const el = (tag, text, className) => { const n = document.createElement(tag); if (text !== undefined) n.textContent = text; if (className) n.className = className; return n; };
  const paragraph = (text, className) => body.append(el('p', text, className));
  function say(text, tone = '') { status.textContent = text; status.className = `ed-note${tone ? ` ed-advanced-${tone}` : ''}`; }
  function offer(label, action) { go.hidden = !label; go.textContent = label || ''; next = action || null; }

  /** Affiche le temps écoulé : Archicad peut demander jusqu'à une minute sur une grande maison. */
  function wait(text) {
    const start = Date.now();
    const tick = () => say(`${text} ${Math.round((Date.now() - start) / 1000)} s`);
    clearInterval(timer); tick(); timer = setInterval(tick, 1000);
  }

  async function call(slug, payload) {
    let response;
    try {
      response = await fetch(`api/projects/${encodeURIComponent(slug)}/archicad`, payload
        ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) }
        : { cache: 'no-store' });
    } catch { throw new Error('Le serveur de l’atelier ne répond pas.'); }
    const data = await response.json().catch(() => null);
    if (!response.ok || !data) throw new Error(data?.error || `Le serveur a refusé la demande (${response.status}).`);
    return data;
  }

  /** Une seule action à la fois ; toute erreur s'affiche dans la fenêtre, avec « Réessayer ». */
  async function guarded(action) {
    if (working) return;
    working = true;
    body.replaceChildren(); offer(); cabinetRow.hidden = true; close.disabled = true;
    try { await action(); } catch (error) { say(error.message, 'error'); offer('Réessayer', () => guarded(action)); } finally {
      clearInterval(timer); working = false; close.disabled = false;
    }
  }

  function open(name) { title.textContent = name; if (!dialog.open) dialog.showModal(); }

  /** Le pont lit le plan enregistré : les modifications en cours sont d'abord enregistrées. */
  async function savedSlug() {
    if (!E.S.dirty && E.S.p.meta.slugLocked) return E.S.p.meta.slug;
    say('Enregistrement du plan…');
    const slug = await E.save();
    if (!slug) throw new Error($('ed-save-state')?.textContent || 'Le plan n’a pas pu être enregistré.');
    return slug;
  }

  function prepareSending() {
    open('Envoyer vers Archicad');
    return guarded(async () => {
      const slug = await savedSlug();
      say('Recherche d’Archicad…');
      const state = await call(slug);
      if (!state.connecte) throw new Error(state.message);
      say('Archicad est prêt.', 'success');
      paragraph(`Destination : ${state.fichier ? `« ${state.fichier} »` : 'le projet sans titre'}, ouvert dans Archicad.`);
      const others = state.projets.filter(p => p !== slug);
      if (state.elementsDuPont) {
        paragraph(`La maquette déjà envoyée (${others.length ? `projet « ${state.projets.join(' », « ')} », ` : ''}${state.elementsDuPont} éléments) sera remplacée. Les retouches faites à la main sur ces éléments seront perdues.`, 'ed-advanced-warning');
        paragraph('Ce que vous avez dessiné vous-même dans Archicad est conservé.');
      } else if (state.fichier) {
        paragraph('Ce fichier ne contient encore rien venu d’ArchiCam : la maison sera ajoutée à ce qu’il contient déjà.', 'ed-advanced-warning');
      }
      cabinet.replaceChildren(...state.cabinets.map(c => { const o = el('option', c.nom); o.value = c.slug; return o; }));
      if (state.cabinets.some(c => c.slug === state.envoi?.cabinet)) cabinet.value = state.envoi.cabinet;
      cabinetRow.hidden = state.cabinets.length < 2;
      offer(state.elementsDuPont ? 'Remplacer la maquette' : 'Envoyer la maison', () => send(slug, state, cabinet.value || undefined));
    });
  }

  function send(slug, state, profile) {
    return guarded(async () => {
      wait('Construction dans Archicad…');
      let result;
      try { result = await call(slug, { action: 'envoyer', cabinet: profile, fichier: state.fichier, elementsDuPont: state.elementsDuPont }); }
      catch (error) { // la destination doit être relue avant tout nouvel essai
        say(error.message, 'error'); offer('Vérifier et recommencer', prepareSending); return;
      }
      if (result.refuses) say(`Maison envoyée, mais Archicad a refusé ${result.refuses} élément${result.refuses > 1 ? 's' : ''}.`, 'warning');
      else say('Maison construite dans Archicad, sans aucun refus.', 'success');
      const list = el('ul', undefined, 'ed-archicad-list');
      for (const step of result.etapes) list.append(el('li', `${step.nom} : ${step.crees} sur ${step.prevus}${step.raisons.length ? ` — ${step.raisons.join(' ; ')}` : ''}`, step.crees < step.prevus ? 'ed-advanced-error' : ''));
      body.append(list);
      result.alertes.forEach(a => paragraph(a, 'ed-advanced-warning'));
      if (!state.fichier) paragraph('Pensez à enregistrer le fichier dans Archicad.');
      offer('Contrôler la maquette', runControl);
    });
  }

  /** Bouton « Voir » : montre sur le plan le premier mur concerné, si le plan n'a pas changé depuis l'envoi. */
  function seeButton(walls) {
    const wall = E.toProjectJson().walls[walls[0]];
    if (!wall) return null;
    const button = el('button', 'Voir', 'ed-archicad-see');
    button.type = 'button';
    button.addEventListener('click', () => {
      dialog.close();
      E.switchLevel(wall.level || 0);
      E.focusWorldPoint((wall.from[0] + wall.to[0]) / 2, (wall.from[1] + wall.to[1]) / 2);
    });
    return button;
  }

  function runControl() {
    open('Contrôler la maquette');
    return guarded(async () => {
      const slug = E.S.p.meta.slug;
      if (!slug) throw new Error('Ce plan n’a pas encore été enregistré ni envoyé dans Archicad.');
      wait('Contrôle de la maquette ouverte dans Archicad…');
      const result = await call(slug, { action: 'controler' });
      const count = result.constats.reduce((n, c) => n + c.fois, 0);
      const outdated = result.planModifie || E.S.dirty;
      if (count) say(`${count} point${count > 1 ? 's' : ''} à revoir sur ${result.elements} éléments contrôlés.`, 'warning');
      else say(`Aucun défaut trouvé sur ${result.elements} éléments contrôlés.`, 'success');
      if (outdated) paragraph('Votre plan a changé depuis le dernier envoi : ce contrôle porte sur l’ancienne maquette.', 'ed-advanced-warning');
      if (count) {
        const list = el('ul', undefined, 'ed-archicad-list');
        for (const point of result.constats) {
          const item = el('li', point.fois > 1 ? `${point.texte} (${point.fois} fois)` : point.texte);
          const see = !outdated && point.murs.length ? seeButton(point.murs) : null;
          if (see) item.append(' ', see);
          list.append(item);
        }
        body.append(list);
      }
      result.sansArticle.forEach(a => paragraph(`${a.nom} : ${a.nombre} élément${a.nombre > 1 ? 's' : ''} sans article de devis, à choisir par le cabinet.`));
      result.alertes.filter(a => !/a changé depuis/.test(a)).forEach(a => paragraph(a, 'ed-advanced-warning'));
      if (result.metre.length) {
        const table = el('table', undefined, 'ed-archicad-table');
        table.append(el('caption', 'Quantités mesurées par Archicad'));
        const rows = el('tbody');
        for (const m of result.metre) {
          const row = el('tr'), head = el('th', m.nom);
          head.scope = 'row';
          row.append(head, el('td', `${number.format(m.quantite)} ${m.unite}`));
          rows.append(row);
        }
        table.append(rows); body.append(table);
      }
      paragraph('Ce contrôle porte sur la géométrie. Il ne remplace pas la vérification de l’architecte ni de l’ingénieur.');
    });
  }

  function prepareSheets() {
    open('Dossier de plans');
    return guarded(async () => {
      const slug = E.S.p.meta.slug;
      if (!slug) throw new Error('Ce plan n’a pas encore été enregistré ni envoyé dans Archicad.');
      say('Recherche d’Archicad…');
      const state = await call(slug);
      if (!state.connecte) throw new Error(state.message);
      const absent = !state.projets.includes(slug);
      if (absent || state.envoi?.planModifie || E.S.dirty) {
        say(absent ? 'Archicad ne contient pas encore la maquette de ce projet.' : 'Votre plan a changé depuis le dernier envoi.', 'warning');
        paragraph('Envoyez d’abord la maison vers Archicad, puis relancez le dossier de plans.');
        offer('Envoyer vers Archicad', prepareSending);
        return;
      }
      say('Archicad est prêt.', 'success');
      paragraph(`Destination : ${state.fichier ? `« ${state.fichier} »` : 'le projet sans titre'}, ouvert dans Archicad.`);
      paragraph('Le dossier contient le plan coté, deux coupes et quatre façades, sur des feuilles A3 avec cartouche, puis un PDF. Comptez une à deux minutes, sans utiliser Archicad pendant ce temps.');
      if (state.dossier) paragraph('Le dossier de plans précédent sera remplacé. Les retouches faites à la main sur ses feuilles seront perdues.', 'ed-advanced-warning');
      offer(state.dossier ? 'Remplacer le dossier' : 'Créer le dossier', () => makeSheets(slug, state));
    });
  }

  function makeSheets(slug, state) {
    return guarded(async () => {
      wait('Création des feuilles dans Archicad…');
      let result;
      try { result = await call(slug, { action: 'dossier', fichier: state.fichier, dossier: Boolean(state.dossier) }); }
      catch (error) { say(error.message, 'error'); offer('Vérifier et recommencer', prepareSheets); return; }
      const count = `${result.feuilles} feuille${result.feuilles > 1 ? 's' : ''} A3 créée${result.feuilles > 1 ? 's' : ''} dans Archicad`;
      if (result.pdf) say(`${count}, PDF prêt.`, 'success'); else say(`${count}, sans PDF.`, 'warning');
      if (result.echelles) paragraph(`Échelles : ${result.echelles}.`);
      if (result.pdf) {
        const line = el('p'), link = el('a', 'Ouvrir le PDF');
        link.href = `api/projects/${encodeURIComponent(slug)}/archicad/dossier.pdf`; link.target = '_blank'; link.rel = 'noopener';
        line.append(link); body.append(line);
      }
      result.alertes.forEach(a => paragraph(a, 'ed-advanced-warning'));
      paragraph('Les cotes du plan suivent les murs si vous les déplacez dans Archicad. Les surfaces écrites dans les pièces et les hauteurs des coupes ne changent pas : relancez le dossier.');
      paragraph('Document d’étude, à vérifier par l’architecte avant exécution.');
    });
  }

  $('btn-archicad-sheets').addEventListener('click', prepareSheets);
  $('btn-archicad-send').addEventListener('click', prepareSending);
  $('btn-archicad-control').addEventListener('click', runControl);
  go.addEventListener('click', () => next?.());
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('cancel', event => { if (working) event.preventDefault(); });

  fetch('api/archicad', { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).then(state => {
    if (state?.installe) document.querySelectorAll('[data-archicad]').forEach(n => { n.hidden = false; });
  }).catch(() => { /* sans serveur, les boutons restent masqués */ });
})();

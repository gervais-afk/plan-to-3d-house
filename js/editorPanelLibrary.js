/**
 * PANNEAU CATALOGUE MOBILIER de l'éditeur (onglet Mobilier / #ed-library) : recherche, filtres
 * par famille, vignettes 2D, aimantation aux murs et ameublement automatique via l'API.
 *
 * Extrait de js/editor.js. Fabrique sans état propre : editor.js lui passe son état et ses
 * fonctions ; il garde des fonctions relais déclarées (buildLibrary, autoFurnishRooms).
 * Comportement couvert par tests/editor-panel.test.cjs.
 */
const EditorPanelLibrary = (() => {
  /**
   * @param {object} deps  S, $, FURNITURE, commit, toProjectJson, refreshPanel, draw, setTool,
   *   toast, [Furniture2D]
   */
  function create(deps) {
    const { S, $, FURNITURE, commit, toProjectJson, refreshPanel, draw, setTool, toast } = deps;

    async function autoFurnishRooms(roomId = null) {
      if (!S.p || !S.p.rooms.length) {
        toast('Créez d’abord au moins une pièce (W, A ou P) avant de meubler automatiquement.', true);
        return;
      }
      toast('Calcul de l’ameublement architectural…');
      try {
        const res = await fetch('api/ai/auto-furnish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            project: toProjectJson(),
            roomId: roomId || undefined,
            level: roomId ? undefined : S.activeLevel,
            useAi: false
          })
        });
        const data = await res.json().catch(() => null);
        if (!res.ok || !data?.ok) throw new Error(data?.error || 'Meublage automatique indisponible.');
        const items = Array.isArray(data.furniture) ? data.furniture : [];
        if (!items.length) {
          toast('Rien à ajouter : pièces déjà meublées, trop petites, ou nom non reconnu (ex. Séjour, Chambre, Cuisine, Salle de bain).', true);
          return;
        }
        commit();
        // Les propositions précédentes restées en place sont remplacées ; tout meuble posé ou déplacé
        // à la main est conservé.
        const f2d = deps.Furniture2D || (typeof Furniture2D !== 'undefined' ? Furniture2D : null);
        const refreshed = new Set(items.map(it => it.room).filter(Boolean));
        if (f2d?.isUntouchedAuto) {
          // Sur place : la liste est partagée avec les niveaux de l'éditeur, la remplacer la couperait de l'enregistrement.
          const kept = S.p.furniture.filter(f => !(refreshed.has(f.room) && (!roomId || f.room === roomId) && f2d.isUntouchedAuto(f)));
          S.p.furniture.splice(0, S.p.furniture.length, ...kept);
        }
        items.forEach(it => {
          if ((Number(it.level) || 0) === S.activeLevel) {
            S.p.furniture.push({ ...it, dims: 'local', elev: it.elev || 0 });
          }
        });
        refreshPanel();
        draw();
        if (window.EditorLive3D && window.EditorLive3D.getMode() === '2d') {
          window.EditorLive3D.setMode('split');
        }
        toast(data.note || `${items.length} meubles placés.`);
      } catch (err) {
        toast(err.message || 'Impossible de meubler automatiquement.', true);
      }
    }

    function buildLibrary() {
      const lib = $('ed-library');
      if (!lib) return;
      const allGroups = ['Tous', ...new Set(FURNITURE.map(f => f.group))];
      const f2d = deps.Furniture2D || (typeof Furniture2D !== 'undefined' ? Furniture2D : undefined);

      const renderList = () => {
        const q = (S.libQuery || '').trim().toLowerCase();
        const filtered = FURNITURE.filter(it => {
          if (S.libGroup !== 'Tous' && it.group !== S.libGroup) return false;
          if (q && !it.name.toLowerCase().includes(q) && !it.group.toLowerCase().includes(q)) return false;
          return true;
        });
        const groups = {};
        filtered.forEach(f => { (groups[f.group] = groups[f.group] || []).push(f); });

        const frag = [];
        const entries = Object.entries(groups);
        if (!entries.length) {
          const emptyNote = document.createElement('p');
          emptyNote.className = 'ed-note';
          emptyNote.textContent = 'Aucun meuble ne correspond à cette recherche.';
          frag.push(emptyNote);
        } else {
          entries.forEach(([g, items]) => {
            const h4 = document.createElement('h4');
            h4.textContent = g;
            const grid = document.createElement('div');
            grid.className = 'ed-lib';
            items.forEach(it => {
              const btn = document.createElement('button');
              btn.type = 'button';
              btn.dataset.lib = String(FURNITURE.indexOf(it));
              if (S.libItem === it) btn.classList.add('active');
              if (f2d && typeof f2d.createThumbnailCanvas === 'function') {
                const thumb = f2d.createThumbnailCanvas(it);
                if (thumb) btn.append(thumb);
              }
              const nameSpan = document.createElement('span');
              nameSpan.className = 'ed-lib-name';
              nameSpan.textContent = it.name;
              const dims = document.createElement('small');
              dims.textContent = `${it.w} × ${it.d} m`;
              btn.append(nameSpan, dims);
              btn.onclick = () => {
                S.libItem = it;
                S.placeRotY = 0;
                if (S.tool !== 'furniture') setTool('furniture');
                else renderList();
                toast(`${it.name} sélectionné — cliquez sur le plan pour poser`);
              };
              grid.append(btn);
            });
            frag.push(h4, grid);
          });
        }
        listHost.replaceChildren(...frag);
      };

      const head = document.createElement('div');
      head.className = 'ed-lib-head';

      const title = document.createElement('h3');
      title.textContent = 'Catalogue mobilier';

      const search = document.createElement('input');
      search.type = 'search';
      search.className = 'ed-lib-search';
      search.placeholder = 'Rechercher (canapé, lit, douche, îlot…)';
      search.value = S.libQuery || '';
      search.oninput = () => { S.libQuery = search.value; renderList(); };

      const cats = document.createElement('div');
      cats.className = 'ed-lib-cats';
      allGroups.forEach(g => {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = g;
        if (S.libGroup === g) b.classList.add('active');
        b.onclick = () => {
          S.libGroup = g;
          cats.querySelectorAll('button').forEach(x => x.classList.toggle('active', x === b));
          renderList();
        };
        cats.append(b);
      });

      const tools = document.createElement('div');
      tools.className = 'ed-lib-tools';
      const snapLbl = document.createElement('label');
      const snapChk = document.createElement('input');
      snapChk.type = 'checkbox';
      snapChk.checked = S.wallSnapFurniture;
      snapChk.onchange = () => { S.wallSnapFurniture = snapChk.checked; };
      const snapText = document.createElement('span');
      snapText.textContent = 'Aimant murs';
      snapLbl.append(snapChk, snapText);

      const autoBtn = document.createElement('button');
      autoBtn.type = 'button';
      autoBtn.className = 'ed-primary';
      autoBtn.textContent = 'Meubler auto';
      autoBtn.title = 'Meubler automatiquement toutes les pièces du niveau actif';
      autoBtn.onclick = () => void autoFurnishRooms();
      tools.append(snapLbl, autoBtn);

      head.append(title, search, cats, tools);
      const listHost = document.createElement('div');
      lib.replaceChildren(head, listHost);
      renderList();
    }

    return { autoFurnishRooms, buildLibrary };
  }

  return { create };
})();

if (typeof window !== 'undefined') window.EditorPanelLibrary = EditorPanelLibrary;
if (typeof module !== 'undefined') module.exports = EditorPanelLibrary;

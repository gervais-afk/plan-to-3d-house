// Compte rendu d'une lecture de structure : une page HTML autonome, plan redessiné et points à voir numérotés.
'use strict';
const esc = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const n1 = v => (+v).toFixed(1);
const COLORS = { semelle: '#2f6f9f', porteur: '#8a6d3b', poteau: '#b3402e', dalle: '#4d7c5b' };
const LABELS = { bloquant: 'À corriger', alerte: 'À confirmer', manque: 'Absent du plan' };

function drawing({ input, lecture: l }) {
  const H = input.h, y = v => n1(H - v), out = [];
  const rect = (b, fill, stroke, extra = '') => `<rect x="${n1(b.x0)}" y="${y(b.y1)}" width="${n1(b.x1 - b.x0)}" height="${n1(b.y1 - b.y0)}" fill="${fill}" stroke="${stroke}" ${extra}/>`;
  const label = (x, v, t, color, size = 7) => `<text x="${n1(x)}" y="${y(v)}" font-size="${size}" text-anchor="middle" dominant-baseline="middle" fill="${color}" stroke="#fff" stroke-width="2" paint-order="stroke" font-weight="600">${esc(t)}</text>`;
  out.push(`<path d="${input.segments.filter(s => s.stroked && !(s.rgb || []).every?.(v => v > 245) || (s.stroked && !s.rgb)).map(s => `M${n1(s.x1)} ${y(s.y1)}L${n1(s.x2)} ${y(s.y2)}`).join('')}${input.curves.map(c => `M${n1(c.p0[0])} ${y(c.p0[1])}C${n1(c.p1[0])} ${y(c.p1[1])} ${n1(c.p2[0])} ${y(c.p2[1])} ${n1(c.p3[0])} ${y(c.p3[1])}`).join('')}" fill="none" stroke="#b9b5ad" stroke-width=".35"/>`);
  l.dalles.forEach(d => { out.push(rect(d, d.tremie ? '#22222222' : '#4d7c5b18', 'none')); if (d.tremie) out.push(label(d.x, d.y, 'Trémie', '#333')); else if (d.repere) out.push(label(d.x, d.y, `${d.repere}${d.sens ? (d.sens === 'horizontal' ? ' ↔' : ' ↕') : ''}`, COLORS.dalle, 10)); });
  l.semelles.forEach(s => { out.push(rect(s, '#2f6f9f22', COLORS.semelle, `stroke-width=".9"${s.repere ? '' : ' stroke-dasharray="3 2"'}`)); out.push(label(s.x1 + 6, s.y0 - 3, s.repere || (s.propose ? `${s.propose} ?` : '?'), COLORS.semelle, 6.5)); });
  l.porteurs.forEach(b => out.push(rect(b, '#8a6d3b30', COLORS.porteur, 'stroke-width=".5"')));
  l.poteaux.forEach(p => out.push(rect(p, COLORS.poteau, 'none')));
  l.axes.forEach(a => out.push(a.dir === 'H' ? label(a.a - 12, a.at, a.label, '#333', 9) : label(a.at, a.a - 10, a.label, '#333', 9)));
  l.inexpliques.forEach(z => out.push(`<rect x="${n1(z.x0 - 5)}" y="${y(z.y1 + 5)}" width="${n1(z.x1 - z.x0 + 10)}" height="${n1(z.y1 - z.y0 + 10)}" fill="none" stroke="#c0186c" stroke-width="1.1"/>`));
  const order = l.controles.filter(c => c.points.length);
  order.forEach((c, i) => c.points.forEach(p => out.push(`<circle cx="${n1(p[0])}" cy="${y(p[1])}" r="5" fill="${c.niveau === 'bloquant' ? '#c0186c' : '#d98a1f'}"/><text x="${n1(p[0])}" y="${y(p[1])}" font-size="6.5" text-anchor="middle" dominant-baseline="central" fill="#fff" font-weight="700">${i + 1}</text>`)));
  return { svg: `<svg viewBox="0 0 ${n1(input.w)} ${n1(H)}" role="img" aria-label="Plan relu">${out.join('')}</svg>`, order };
}

const TITLES = { fondation: 'Fondation', coffrage: 'Coffrage' };
function facts(l) {
  const list = [`${l.axes.length} axes`, `${l.poteaux.length} poteaux`];
  if (l.type === 'fondation') list.push(`${l.semelles.length} semelles`, `${l.porteurs.length} longrines`);
  else list.push(`${l.porteurs.length + l.courbes.length} poutres`, `${new Set(l.dalles.filter(d => d.repere).map(d => d.repere)).size} dalles`, `${l.tremies.length} trémie${l.tremies.length > 1 ? 's' : ''}`);
  return list;
}
const items = (list, order = []) => ['bloquant', 'alerte', 'manque'].map(level => {
  const rows = list.filter(c => c.niveau === level);
  return rows.length ? `<h3 class="${level}">${LABELS[level]}</h3><ul>${rows.map(c => { const n = order.indexOf(c); return `<li>${n >= 0 ? `<b class="n ${level}">${n + 1}</b>` : ''}${esc(c.message)}</li>`; }).join('')}</ul>` : '';
}).join('');

/** others : fiches de sheetChecks sans lecture de structure ; dossier : contrôles entre plans. */
function html(readings, comparison = null, { others = [], dossier = null } = {}) {
  const parts = readings.map(r => { const { svg, order } = drawing(r), l = r.lecture; return `<section><h2>${TITLES[l.type]}</h2><p class="facts">${facts(l).join(' · ')}. ${String(l.explique).replace('.', ',')} % des tracés et textes expliqués.</p><div class="pair"><div class="sheet">${svg}</div><div>${items(l.controles, order) || '<p>Rien à signaler.</p>'}</div></div></section>`; }).join('');
  return `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${dossier ? 'Contrôle du dossier de plans' : 'Lecture des plans de structure'}</title><style>
body{font:16px/1.5 system-ui,sans-serif;color:#222;background:#f6f4f0;margin:0 auto;max-width:1280px;padding:28px 20px}h1{font-size:28px;margin:0 0 4px}h2{font-size:22px;margin:36px 0 2px}h3{font-size:16px;margin:18px 0 6px}h3.bloquant{color:#a01259}h3.alerte{color:#94590a}h3.manque{color:#555}
.facts{margin:0 0 12px;color:#444}.pair{display:grid;grid-template-columns:minmax(0,3fr) minmax(280px,2fr);gap:24px}.sheet{background:#fff;padding:8px}.sheet svg{width:100%;height:auto;display:block}ul{padding:0;margin:0;list-style:none}li{margin:0 0 8px}.n{display:inline-block;min-width:22px;height:22px;line-height:22px;text-align:center;border-radius:11px;color:#fff;font-size:13px;margin-right:8px}.n.bloquant{background:#c0186c}.n.alerte{background:#b56f12}.n.manque{background:#777}
@media(max-width:800px){.pair{grid-template-columns:1fr}}@media print{body{background:#fff}section{break-inside:avoid}}</style></head><body><h1>${dossier ? 'Contrôle du dossier de plans' : 'Lecture des plans de structure'}</h1><p class="facts">L'outil recopie ce qui est dessiné. Il ne calcule ni section ni ferraillage : l'ingénieur valide. « Absent » veut dire « non trouvé dans le texte du plan ».</p>${dossier ? `<section><h2>Les plans entre eux</h2>${items(dossier) || '<p>Rien à signaler.</p>'}</section>` : ''}${comparison ? `<section><h2>Fondation et coffrage comparés</h2><p class="facts">${comparison.superposes} poteaux superposés.</p>${items(comparison.controles) || '<p>Les deux plans concordent.</p>'}</section>` : ''}${others.map(s => `<section><h2>${esc(s.name)}</h2><p class="facts">${esc(s.file)}</p>${items(s.controles) || '<p>Rien à signaler.</p>'}</section>`).join('')}${parts}</body></html>`;
}
module.exports = { html };

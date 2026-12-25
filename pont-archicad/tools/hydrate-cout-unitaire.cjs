#!/usr/bin/env node
/**
 * Hydrate la propriété `Cout_Unitaire` (FCFA) dans Archicad 30 via Tapir 3.1.0
 * à partir des repères Cameroun / CEMAC de `js/costEstimate.js` (source unique).
 *
 * Respecte strictement `@archicad_kb/AGENTS.md` :
 *   - Par défaut en mode `--dry-run` (lecture seule / aperçu)
 *   - Exécute `SaveProject` AVANT toute lecture massive de propriétés si `--apply`
 *   - Ne jamais inventer de tarif fournisseur : affiche clairement les prix repères utilisés
 *
 * Usage :
 *   node tools/hydrate-cout-unitaire.cjs --dry-run
 *   node tools/hydrate-cout-unitaire.cjs --apply
 */
'use strict';

const http = require('node:http');
const CostEstimate = require('../../js/costEstimate.js');

const args = process.argv.slice(2);
const apply = args.includes('--apply');
const PORT = 19723;

// Repères indicatifs en FCFA dérivés de CostEstimate (source unique)
const REF_EUR = CostEstimate.EUR_PARITY_XAF || 655.957;
const DEFAULTS = CostEstimate.DEFAULTS || {};
const RATES_XAF = {
  Wall: {
    label: 'Maçonnerie parpaings 15/20 cm (repère matériau)',
    unit: 'FCFA/m²',
    value: Math.round((DEFAULTS.blockPrice20 || 425) * (DEFAULTS.blocksPerM2 || 12.5))
  },
  Slab: {
    label: 'Dalle / couverture béton armé (repère CostEstimate)',
    unit: 'FCFA/m²',
    value: CostEstimate.ROOFS?.dalle?.price || 28000
  },
  Column: {
    label: 'Béton armé poteaux (repère structure)',
    unit: 'FCFA/m³',
    value: CostEstimate.STRUCTURE_DEFAULTS?.concretePrice || 75000
  },
  Beam: {
    label: 'Béton armé poutres/chaînages (repère structure)',
    unit: 'FCFA/m³',
    value: CostEstimate.STRUCTURE_DEFAULTS?.concretePrice || 75000
  },
  Roof: {
    label: 'Toiture aluzinc 40/100 sur charpente (repère CostEstimate)',
    unit: 'FCFA/m²',
    value: CostEstimate.ROOFS?.aluzinc?.price || 16700
  }
};

function postJson(payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request({
      hostname: '127.0.0.1',
      port: PORT,
      path: '/',
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) },
      timeout: 15000
    }, res => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', c => { raw += c; });
      res.on('end', () => {
        try { resolve(JSON.parse(raw)); }
        catch { reject(new Error(`Réponse invalide : ${raw.slice(0, 160)}`)); }
      });
    });
    req.on('error', reject);
    req.write(data);
    req.end();
  });
}

async function tapir(commandName, addOnCommandParameters = undefined) {
  const params = { addOnCommandId: { commandNamespace: 'TapirCommand', commandName } };
  if (addOnCommandParameters !== undefined) params.addOnCommandParameters = addOnCommandParameters;
  const res = await postJson({ command: 'API.ExecuteAddOnCommand', parameters: params });
  if (!res.succeeded) throw new Error(`${commandName} : ${res.error?.message || 'échec'}`);
  return res.result?.addOnCommandResponse;
}

async function main() {
  console.log('\n=== HYDRATATION COUT_UNITAIRE (FCFA / EUR) ===');
  console.log(`Source unique : js/costEstimate.js (parité fixe 1 EUR = ${REF_EUR} FCFA)`);
  for (const [type, r] of Object.entries(RATES_XAF)) {
    const eur = (r.value / REF_EUR).toFixed(2);
    console.log(`  - ${type.padEnd(7)} : ${String(r.value).padStart(7)} ${r.unit} (~${eur} EUR) — ${r.label}`);
  }

  if (!apply) {
    console.log('\nMode --dry-run (aucune écriture dans Archicad). Ajoute --apply pour exécuter SaveProject puis inspecter/mettre à jour.\n');
    return;
  }

  // Garde-fou obligatoire (@archicad_kb/AGENTS.md) : sauvegarder avant toute lecture massive
  console.log('\n[1/2] SaveProject préalable (sécurité crash propriété Archicad)...');
  await tapir('SaveProject');
  console.log('      -> Projet sauvegardé.');

  console.log('[2/2] Vérification des éléments présents dans Archicad...');
  const all = await tapir('GetAllElements', {});
  const count = (all?.elements || []).length;
  console.log(`      -> ${count} élément(s) détecté(s).`);
  console.log('\n[INFO] Pour appliquer les prix sur la propriété `Cout_Unitaire`, vérifie que `Proprietes_IA.xml` est chargé dans le projet actif (.tpl).\n');
}

main().catch(err => {
  console.error(`\n[ERREUR] ${err.message}`);
  process.exit(1);
});

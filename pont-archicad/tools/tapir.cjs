/** Appels à Archicad, partagés par les outils de style et d'ameublement. */
'use strict';
module.exports = port => {
  const post = async (command, parameters = {}) => {
    const res = await (await fetch(`http://127.0.0.1:${port}`, { method: 'POST', body: JSON.stringify({ command, parameters }) })).json();
    if (!res.succeeded) throw new Error(`${command} : ${res.error?.message || 'refusé'}`);
    return res.result;
  };
  const tapir = async (commandName, addOnCommandParameters = {}) => {
    const out = (await post('API.ExecuteAddOnCommand', { addOnCommandId: { commandNamespace: 'TapirCommand', commandName }, addOnCommandParameters })).addOnCommandResponse;
    if (out?.error || out?.success === false) throw new Error(`${commandName} : ${out.error?.message || 'refusé'}`);
    return out;
  };
  const attributes = async attributeType => (await tapir('GetAttributesByType', { attributeType })).attributes;
  /** Éléments d'un type avec leurs détails, lus par paquets. */
  const details = async elementType => {
    const { elements } = await tapir('GetElementsByType', { elementType }), out = [];
    for (let i = 0; i < elements.length; i += 100) {
      const part = elements.slice(i, i + 100);
      (await tapir('GetDetailsOfElements', { elements: part })).detailsOfElements.forEach((d, k) => { if (d.details) out.push({ id: part[k].elementId, floor: d.floorIndex, layer: d.layerIndex, ...d.details }); });
    }
    return out;
  };
  return { post, tapir, attributes, details };
};

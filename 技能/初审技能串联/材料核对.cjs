'use strict';

function auditMaterials(caseId, required, inventory) {
  if (!Array.isArray(required) || !inventory || inventory.caseId !== caseId ||
      !Array.isArray(inventory.items) || required.some(name => typeof name !== 'string' || !name.trim())) {
    return {missing: [], pending: ['材料清单或影像来源待核']};
  }
  const readable = new Set();
  const unreadable = new Set();
  let unidentified = false;
  for (const item of inventory.items) {
    if (!item || typeof item.type !== 'string' || !item.type.trim()) {
      unidentified = true;
      continue;
    }
    const type = item.type.trim();

    if (item.readable === true) readable.add(type);
    else unreadable.add(type);
  }
  const missing = [], pending = [];
  for (const type of new Set(required.map(name => name.trim()))) {
    if (unreadable.has(type)) pending.push(type + '影像待辨认');
    else if (readable.has(type)) continue;
    else if (inventory.complete !== true || unidentified) pending.push(type + '是否已提供待核');
    else missing.push(type);
  }
  return {missing, pending};
}
module.exports = {auditMaterials};


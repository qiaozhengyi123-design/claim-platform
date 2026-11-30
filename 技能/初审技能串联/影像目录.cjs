'use strict';
const fs = require('node:fs/promises');
const path = require('node:path');
const {createHash} = require('node:crypto');

async function readImageInventory(caseId, directory, manifest) {
  const inventory = {caseId, complete:false, items:[]};
  if (!caseId || caseId !== manifest?.caseId || !Array.isArray(manifest.pages)) return inventory;
  const expected = new Map();
  let intact = manifest.complete === true;
  for (const page of manifest.pages) {
    if (!page || typeof page.file !== 'string' || expected.has(page.file)) {
      return inventory;
    }
    expected.set(page.file,page);
  }
  const seen = new Set();
  async function visit(current, relative) {
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink()) { intact = false; return; }
      if (stat.isDirectory()) {
        for (const name of (await fs.readdir(current)).sort()) {
          await visit(path.join(current,name),relative ? relative+'/'+name : name);
        }
        return;
      }
      const page = expected.get(relative);
      if (!stat.isFile() || !page) { intact = false; return; }
      const hash = createHash('sha256');
      const handle = await fs.open(current,'r');
      try {
        for await (const chunk of handle.createReadStream({autoClose:false})) hash.update(chunk);
      } finally { await handle.close(); }
      if (hash.digest('hex') !== page.sha256) { intact = false; return; }
      seen.add(relative);
      inventory.items.push({file:relative,type:page.type,readable:page.readable === true});
    } catch { intact = false; }
  }
  await visit(directory,'');
  inventory.complete = intact && seen.size === expected.size;
  return inventory;
}
module.exports = {readImageInventory};


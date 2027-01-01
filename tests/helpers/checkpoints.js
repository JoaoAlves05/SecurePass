// The copies of the whole vault that versions before 0.5.0 kept, written and read directly.
async function store(mode, run) {
  const { getDB } = await import('../../src/utils/storage.js');
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('vault', mode);
    const request = run(tx.objectStore('vault'));
    tx.oncomplete = () => { db.close(); resolve(request.result); };
    tx.onerror = tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
export const putCheckpoints = records => store('readwrite', vault => vault.put(records, 'recovery'));
export const storedCheckpoints = async () => await store('readonly', vault => vault.get('recovery')) ?? [];

"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.IndexedDbAdapter = void 0;
const storage_validation_js_1 = require("./storage-validation.js");
/** Browser adapter. One object-store transaction makes read/compare/write atomic. */
class IndexedDbAdapter {
    db;
    // A routed read still returns IndexedDB's private structured copy. The
    // route chooses the current database while holding the restore lock.
    static routed(session) { return new IndexedDbAdapter(undefined,undefined,session); }
    constructor(name = 'fortress-core', factory = globalThis.indexedDB, session) {
        if (session) { this.session=session; return; }
        this.db = new Promise((resolve, reject) => { const req = factory.open(name, 1); req.onupgradeneeded = () => { req.result.createObjectStore('workspace'); }; req.onsuccess = () => { const db = req.result; db.onversionchange = () => db.close(); resolve(db); }; req.onerror = () => reject(req.error); req.onblocked = () => reject(new Error('Database upgrade blocked')); }); }
    async read() {
        if (this.session) return this.session.run(core=>core.read());
        const db = await this.db;
        return new Promise((resolve, reject) => {
            const tx = db.transaction('workspace', 'readonly');
            const records = tx.objectStore('workspace');
            const req = records.get('state');
            let value = null;
            req.onsuccess = () => {
                if (req.result != null) { value = req.result; return; }
                // get() alone cannot distinguish a missing key from stored undefined.
                const key = records.getKey('state');
                key.onsuccess = () => {
                    if (key.result !== undefined)
                        reject(new storage_validation_js_1.DataError('workspace', 'empty record'));
                };
            };
            tx.oncomplete = () => resolve(value);
            tx.onabort = () => reject(tx.error ?? new Error('Read aborted'));
            tx.onerror = e => reject(tx.error ?? e.target.error);
        });
    }
    async compareAndSwap(expected, next) {
        if (this.session) return this.session.run(core=>core.compareAndSwap(expected,next));
        (0, storage_validation_js_1.validateWorkspace)(next);
        const db = await this.db;
        return new Promise((resolve, reject) => {
            const tx = db.transaction('workspace', 'readwrite');
            const store = tx.objectStore('workspace');
            const req = store.get('state');
            let matched = false;
            let failure;
            req.onsuccess = () => {
                try {
                    const old = req.result;
                    if (old !== undefined)
                        (0, storage_validation_js_1.validateWorkspace)(old);
                    if ((old === undefined ? null : old.generation) !== expected)
                        return;
                    matched = true;
                    // A first write must never replace an unreadable existing key.
                    if (expected === null) store.add(next, 'state');
                    else store.put(next, 'state');
                }
                catch (e) {
                    failure = e;
                    tx.abort();
                }
            };
            tx.oncomplete = () => resolve(matched);
            tx.onabort = () => reject(failure ?? tx.error ?? new Error('Write aborted'));
            tx.onerror = e => reject(failure ?? tx.error ?? e.target.error);
        });
    }
    async close() { if (this.db) (await this.db).close(); }
}
exports.IndexedDbAdapter = IndexedDbAdapter;

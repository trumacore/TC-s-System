"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.FortressStore = exports.MemoryAdapter = exports.ConflictError = void 0;
exports.encodeBackup = encodeBackup;
exports.decodeBackup = decodeBackup;
const storage_model_js_1 = require("./storage-model.js");
const storage_validation_js_1 = require("./storage-validation.js");
const { IndexedDbAdapter } = require('./indexeddb.js');
class ConflictError extends Error {
    constructor() { super('Data changed; reload before saving'); this.name = 'ConflictError'; }
}
exports.ConflictError = ConflictError;
class MemoryAdapter {
    data = null;
    async read() { return structuredClone(this.data); }
    async compareAndSwap(expected, next) {
        if ((this.data?.generation ?? null) !== expected)
            return false;
        (0, storage_validation_js_1.validateWorkspace)(next);
        this.data = structuredClone(next);
        return true;
    }
}
exports.MemoryAdapter = MemoryAdapter;
class FortressStore {
    adapter;
    now;
    constructor(adapter, now = () => new Date().toISOString()) {
        this.adapter = adapter;
        this.now = now;
    }
    async readRaw() {
        const raw = await this.adapter.read();
        if (raw === null)
            return null;
        (0, storage_validation_js_1.validateWorkspace)(raw);
        // IDB get returns a private structured copy. Keep defensive copying
        // for custom adapters that may return a reference to their own state.
        return Object.getPrototypeOf(this.adapter) === IndexedDbAdapter.prototype ? raw : structuredClone(raw);
    }
    async read() { return (await this.readRaw()) ?? (0, storage_model_js_1.emptyWorkspace)(); }
    async mutate(expected, fn) {
        const raw = await this.readRaw();
        const draft = raw ?? (0, storage_model_js_1.emptyWorkspace)();
        if (draft.generation !== expected)
            throw new ConflictError();
        fn(draft);
        draft.generation++;
        (0, storage_validation_js_1.validateWorkspace)(draft);
        // A clone failure must not report a committed write as retryable.
        const result = structuredClone(draft);
        if (!await this.adapter.compareAndSwap(raw === null ? null : expected, draft))
            throw new ConflictError();
        return result;
    }
    entry(data, reason, restoredFrom = null) { return { revision: data.project.revision, savedAt: this.now(), reason, restoredFrom, data: structuredClone(data) }; }
    async create(data, expected) {
        const input = structuredClone(data);
        (0, storage_validation_js_1.validateProjectData)(input);
        return this.mutate(expected, w => {
            if ([...w.projects,...(w.deletedProjects??[])].some(p => p.current.project.id === input.project.id))
                throw new storage_validation_js_1.DataError('project.id', 'already exists');
            if (input.project.revision !== 0)
                throw new storage_validation_js_1.DataError('project.revision', 'new project must be revision 0');
            w.projects.push({ current: input, history: [this.entry(input, 'create')] });
        });
    }
    async save(data, expected) {
        const input = structuredClone(data);
        (0, storage_validation_js_1.validateProjectData)(input);
        return this.mutate(expected, w => {
            const r = w.projects.find(p => p.current.project.id === input.project.id);
            if (!r)
                throw new storage_validation_js_1.DataError('project.id', 'not found');
            if (input.project.revision !== r.current.project.revision)
                throw new ConflictError();
            input.project.revision++;
            r.current = input;
            r.history.push(this.entry(input, 'edit'));
        });
    }
    // Move an entire project, including its revision history, in one CAS transaction.
    async deleteProject(projectId, expected) {
        return this.mutate(expected,w=>{
            const i=w.projects.findIndex(p=>p.current.project.id===projectId);
            if(i<0)throw new storage_validation_js_1.DataError('project.id','not found');
            (w.deletedProjects??=[]).push(w.projects.splice(i,1)[0]);
        });
    }
    async restoreProject(projectId,expected) {
        return this.mutate(expected,w=>{
            const i=(w.deletedProjects??[]).findIndex(p=>p.current.project.id===projectId);
            if(i<0)throw new storage_validation_js_1.DataError('project.id','deleted project not found');
            if(w.projects.some(p=>p.current.project.id===projectId))throw new ConflictError();
            w.projects.push(w.deletedProjects.splice(i,1)[0]);
        });
    }
    async restoreRevision(projectId, revision, expected) {
        return this.mutate(expected, w => {
            const r = w.projects.find(p => p.current.project.id === projectId);
            const old = r?.history.find(h => h.revision === revision);
            if (!r || !old)
                throw new storage_validation_js_1.DataError('history', 'revision not found');
            const data = structuredClone(old.data);
            data.project.revision = r.current.project.revision + 1;
            r.current = data;
            r.history.push(this.entry(data, 'restore', revision));
        });
    }
    async upsertMaster(entry, expected) {
        const input = structuredClone(entry);
        (0, storage_validation_js_1.validateMaster)(input);
        return this.mutate(expected, w => {
            const i = w.masters.findIndex(m => m.id === input.id);
            if (i < 0)
                w.masters.push(input);
            else {
                if (w.masters[i].kind !== input.kind)
                    throw new storage_validation_js_1.DataError('master.kind', 'cannot change existing master kind');
                w.masters[i] = input;
            }
        });
    }
    async archiveMaster(id, expected) {
        return this.mutate(expected, w => {
            const m = w.masters.find(m => m.id === id);
            if (!m)
                throw new storage_validation_js_1.DataError('master.id', 'not found');
            m.archived = true;
        });
    }
    async exportBackup() { return encodeBackup(await this.read()); }
    /** No silent overwrite. Replacing a populated store requires explicit opt-in and returns its old backup. */
    async importBackup(json, expected, replace = false) {
        const imported = decodeBackup(json);
        const raw = await this.readRaw();
        const old = raw ?? (0, storage_model_js_1.emptyWorkspace)();
        if (old.generation !== expected)
            throw new ConflictError();
        if (raw !== null && !replace)
            throw new storage_validation_js_1.DataError('backup', 'existing workspace; explicit replacement required');
        const previousBackup = raw === null ? null : encodeBackup(old);
        imported.generation = expected + 1;
        (0, storage_validation_js_1.validateWorkspace)(imported);
        // As in mutate(), finish all fallible snapshot work before committing.
        const result = { workspace: structuredClone(imported), previousBackup };
        if (!await this.adapter.compareAndSwap(raw === null ? null : expected, imported))
            throw new ConflictError();
        return result;
    }
}
exports.FortressStore = FortressStore;
function encodeBackup(workspace) { (0, storage_validation_js_1.validateWorkspace)(workspace); return JSON.stringify({ format: 'fortress-core-backup', version: 1, workspace }, null, 2); }
function decodeBackup(json) {
    let b;
    try {
        b = JSON.parse(json);
    }
    catch {
        throw new storage_validation_js_1.DataError('backup', 'invalid JSON');
    }
    if (!b || typeof b !== 'object' || Array.isArray(b))
        throw new storage_validation_js_1.DataError('backup', 'invalid envelope');
    const o = b;
    if (Object.keys(o).length !== 3 || o.format !== 'fortress-core-backup' || o.version !== 1)
        throw new storage_validation_js_1.DataError('backup', 'unsupported format/version');
    const w = o.workspace;
    (0, storage_validation_js_1.validateWorkspace)(w);
    return w; // JSON.parse already created an isolated graph.
}

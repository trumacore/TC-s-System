"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.newId = exports.emptyCalc = exports.emptyWorkspace = void 0;
exports.newProject = newProject;
exports.snapshotMaterial = snapshotMaterial;
exports.snapshotPrimer = snapshotPrimer;
const emptyWorkspace = () => ({ schemaVersion: 1, generation: 0, projects: [], masters: [] });
exports.emptyWorkspace = emptyWorkspace;
const emptyCalc = () => ({ mode: 'linked', defaults: { depthMm: null, material: null, primer: null }, overrides: [], manualLines: [], costs: [] });
exports.emptyCalc = emptyCalc;
const newId = () => globalThis.crypto.randomUUID();
exports.newId = newId;
function newProject(name, id = (0, exports.newId)()) { return { project: { id, name, revision: 0, schemaVersion: 1 }, groups: [], counters: [], calc: (0, exports.emptyCalc)() }; }
/** Copies the selected values, never creates a live reference to the master. */
function snapshotMaterial(entry) {
    if (entry.archived)
        throw new Error('Archived master');
    return structuredClone(entry.defaults);
}
function snapshotPrimer(entry) {
    if (entry.archived)
        throw new Error('Archived master');
    return structuredClone(entry.defaults);
}

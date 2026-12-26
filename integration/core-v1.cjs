'use strict';

// Non-bundled entry point. Do not import dist/index.js (includes persistence and output).
const { resolveSources, evaluateProject } = require('../_src/dist/connection.js');
const { validateProjectData } = require('../_src/dist/storage-validation.js');

// Existing Core result types and validation errors are preserved.
module.exports = Object.freeze({ resolveSources, evaluateProject, validateProjectData });

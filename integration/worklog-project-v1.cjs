'use strict';

const { entryIssues } = require('../labs/billing/_source/worklog.js');

// Bind FortressStore.read at the composition boundary. Only the reader sees
// workspace internals. Never pass full projects, costs or history to Worklog.
function projectReader(readWorkspace) {
  return async id => {
    const workspace = await readWorkspace();
    const project = workspace.projects.find(p => p.current.project.id === id)?.current.project;
    if (!project) return null;
    return Object.freeze({ id: project.id, revision: project.revision, name: project.name });
  };
}

const review = (reason, fields = []) => ({ status: 'needs_review', reason, fields });

// This is a reference check only. It does not authorize billing or edit an entry.
async function checkLink(entry, projectRevision, readProject) {
  const issues = entryIssues(entry);
  if (issues.length) return review('invalid_entry', issues.map(issue => issue.field));
  // Capture primitive values before awaiting I/O. A caller can keep editing its draft.
  const { id, revision, clientId, kind, projectId } = entry;
  const source = Object.freeze({ id, revision, clientId, kind });
  if (projectId == null) {
    return projectRevision == null ? { status: 'unlinked', source } : review('missing_project_id');
  }
  if (!Number.isSafeInteger(projectRevision) || projectRevision < 0) {
    return review('invalid_project_revision');
  }
  let project;
  try {
    project = await readProject(projectId);
  } catch {
    return review('read_failed');
  }
  if (project === null) return review('project_not_found');
  if (project?.id !== projectId || typeof project.name !== 'string' || !project.name.trim()
      || !Number.isSafeInteger(project.revision) || project.revision < 0) {
    return review('invalid_project');
  }
  if (project.revision !== projectRevision) return review('stale_project');
  return { status: 'linked', source,
    project: Object.freeze({ id: projectId, revision: projectRevision, name: project.name }) };
}

module.exports = Object.freeze({ projectReader, checkLink });

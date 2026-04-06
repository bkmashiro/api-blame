export type ErrorCode =
  | 'PROJECT_NOT_FOUND'
  | 'GIT_REPOSITORY_ERROR'
  | 'ANALYSIS_ERROR'
  | 'REPORT_ERROR';

export class ApiBlameError extends Error {
  readonly code: ErrorCode;

  constructor(message: string, code: ErrorCode, cause?: Error) {
    super(message, { cause });
    this.name = 'ApiBlameError';
    this.code = code;
  }
}

export class ProjectNotFoundError extends ApiBlameError {
  constructor(projectRoot: string, cause?: Error) {
    super(`Project not found: ${projectRoot}`, 'PROJECT_NOT_FOUND', cause);
    this.name = 'ProjectNotFoundError';
  }
}

export class GitRepositoryError extends ApiBlameError {
  constructor(message: string, cause?: Error) {
    super(message, 'GIT_REPOSITORY_ERROR', cause);
    this.name = 'GitRepositoryError';
  }
}

export class AnalysisError extends ApiBlameError {
  constructor(message: string, cause?: Error) {
    super(message, 'ANALYSIS_ERROR', cause);
    this.name = 'AnalysisError';
  }
}

export class ReportError extends ApiBlameError {
  constructor(message: string, cause?: Error) {
    super(message, 'REPORT_ERROR', cause);
    this.name = 'ReportError';
  }
}

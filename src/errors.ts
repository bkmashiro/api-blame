export class ApiBlameError extends Error {
  readonly code: string;
  override readonly cause: Error | undefined;

  constructor(message: string, code: string, cause?: Error) {
    super(message);
    this.name = 'ApiBlameError';
    this.code = code;
    this.cause = cause;
  }
}

export class ProjectNotFoundError extends ApiBlameError {
  constructor(message: string, cause?: Error) {
    super(message, 'PROJECT_NOT_FOUND', cause);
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

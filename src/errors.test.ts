import {
  ApiBlameError,
  ProjectNotFoundError,
  GitRepositoryError,
  AnalysisError,
} from './errors.js';

describe('ApiBlameError', () => {
  it('sets message, code, and name', () => {
    const err = new ApiBlameError('something failed', 'SOME_CODE');
    expect(err.message).toBe('something failed');
    expect(err.code).toBe('SOME_CODE');
    expect(err.name).toBe('ApiBlameError');
  });

  it('is an instance of Error', () => {
    const err = new ApiBlameError('base', 'BASE');
    expect(err).toBeInstanceOf(Error);
  });

  it('preserves cause when provided', () => {
    const root = new Error('root cause');
    const err = new ApiBlameError('wrapped', 'WRAPPED', root);
    expect(err.cause).toBe(root);
  });

  it('has undefined cause when not provided', () => {
    const err = new ApiBlameError('no cause', 'NO_CAUSE');
    expect(err.cause).toBeUndefined();
  });
});

describe('ProjectNotFoundError', () => {
  it('sets code to PROJECT_NOT_FOUND', () => {
    const err = new ProjectNotFoundError('tsconfig.json not found');
    expect(err.code).toBe('PROJECT_NOT_FOUND');
  });

  it('sets name to ProjectNotFoundError', () => {
    const err = new ProjectNotFoundError('missing');
    expect(err.name).toBe('ProjectNotFoundError');
  });

  it('is instanceof ApiBlameError and Error', () => {
    const err = new ProjectNotFoundError('missing');
    expect(err).toBeInstanceOf(ApiBlameError);
    expect(err).toBeInstanceOf(Error);
  });

  it('preserves cause chain', () => {
    const root = new Error('ENOENT');
    const err = new ProjectNotFoundError('tsconfig not found', root);
    expect(err.cause).toBe(root);
    expect(err.cause?.message).toBe('ENOENT');
  });
});

describe('GitRepositoryError', () => {
  it('sets code to GIT_REPOSITORY_ERROR', () => {
    const err = new GitRepositoryError('git log failed');
    expect(err.code).toBe('GIT_REPOSITORY_ERROR');
  });

  it('sets name to GitRepositoryError', () => {
    const err = new GitRepositoryError('git log failed');
    expect(err.name).toBe('GitRepositoryError');
  });

  it('is instanceof ApiBlameError', () => {
    expect(new GitRepositoryError('x')).toBeInstanceOf(ApiBlameError);
  });

  it('preserves cause chain', () => {
    const root = new Error('not a git repo');
    const err = new GitRepositoryError('git operation failed', root);
    expect(err.cause).toBe(root);
  });
});

describe('AnalysisError', () => {
  it('sets code to ANALYSIS_ERROR', () => {
    const err = new AnalysisError('parse failed');
    expect(err.code).toBe('ANALYSIS_ERROR');
  });

  it('sets name to AnalysisError', () => {
    const err = new AnalysisError('parse failed');
    expect(err.name).toBe('AnalysisError');
  });

  it('is instanceof ApiBlameError', () => {
    expect(new AnalysisError('x')).toBeInstanceOf(ApiBlameError);
  });

  it('preserves cause chain through multiple levels', () => {
    const root = new Error('unexpected token');
    const gitErr = new GitRepositoryError('intermediate', root);
    const analysisErr = new AnalysisError('analysis failed', gitErr);

    expect(analysisErr.cause).toBe(gitErr);
    expect((analysisErr.cause as GitRepositoryError).cause).toBe(root);
  });
});

describe('error instanceof checks across types', () => {
  it('can distinguish error types at runtime', () => {
    const errors = [
      new ProjectNotFoundError('p'),
      new GitRepositoryError('g'),
      new AnalysisError('a'),
    ];

    for (const err of errors) {
      expect(err).toBeInstanceOf(ApiBlameError);
      expect(err).toBeInstanceOf(Error);
    }

    expect(errors[0]).toBeInstanceOf(ProjectNotFoundError);
    expect(errors[0]).not.toBeInstanceOf(GitRepositoryError);
    expect(errors[1]).toBeInstanceOf(GitRepositoryError);
    expect(errors[1]).not.toBeInstanceOf(AnalysisError);
    expect(errors[2]).toBeInstanceOf(AnalysisError);
    expect(errors[2]).not.toBeInstanceOf(ProjectNotFoundError);
  });
});

export function privateConnectionFailed(error: unknown) {
  return error instanceof TypeError || error instanceof Error && error.name === 'TimeoutError'
    || !!error && typeof error === 'object' && 'status' in error
      && typeof error.status === 'number' && error.status >= 500;
}

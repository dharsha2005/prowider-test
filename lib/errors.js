export class ApiError extends Error {
  constructor(status, message, code = 'REQUEST_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}
export function ensure(condition, message, status = 400, code) {
  if (!condition) throw new ApiError(status, message, code);
}

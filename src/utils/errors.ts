export class AppError extends Error {
  readonly code: string;
  readonly userMessage: string;

  constructor(message: string, options: { code?: string; userMessage?: string; cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = options.code ?? 'APP_ERROR';
    this.userMessage = options.userMessage ?? message;
  }
}

export class ValidationError extends AppError {
  constructor(message: string, userMessage = message) {
    super(message, { code: 'VALIDATION_ERROR', userMessage });
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, userMessage = message) {
    super(message, { code: 'NOT_FOUND', userMessage });
  }
}

export class PermissionDeniedError extends AppError {
  constructor(userMessage = 'Você não tem permissão para usar esta ação.') {
    super(userMessage, { code: 'PERMISSION_DENIED', userMessage });
  }
}

export class ConflictError extends AppError {
  constructor(message: string, userMessage = message) {
    super(message, { code: 'CONFLICT', userMessage });
  }
}

export class ConfigurationError extends AppError {
  constructor(message: string) {
    super(message, { code: 'CONFIGURATION_ERROR', userMessage: 'Configuração inválida. Verifique o arquivo .env.' });
  }
}

export function getErrorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  return String(error);
}

export function getUserMessage(error: unknown): string {
  if (error instanceof AppError) return error.userMessage;
  return 'Ocorreu um erro inesperado. Tente novamente em instantes.';
}

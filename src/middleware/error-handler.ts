import type { ErrorRequestHandler, RequestHandler } from 'express';
import { HttpError } from '../utils/http-error.js';
import { ZodError } from 'zod';

// Express passes next as the third argument, even when req/res are unused here.
export const notFound: RequestHandler = (req, res, next) => {
  next(new HttpError(404, 'NOT_FOUND', 'The requested route was not found.'));
};

export const errorHandler: ErrorRequestHandler = (error: unknown, req, res, next) => {
  if (res.headersSent) {
    next(error);
    return;
  }

  if (error instanceof HttpError) {
    res.status(error.status).json({
      error: {
        code: error.code,
        message: error.message,
        ...(error.fields ? { fields: error.fields } : {}),
      },
    });
    return;
  }

  if (error instanceof ZodError) {
    const fields: Record<string, string> = {};
    for (const issue of error.issues) {
      const field = issue.path.join('.') || 'form';
      fields[field] ??= issue.message;
    }
    res.status(400).json({
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Please correct the highlighted fields.',
        fields,
      },
    });
    return;
  }

  // Express's body parser uses these types for malformed or oversized JSON.
  if (error && typeof error === 'object' && 'type' in error) {
    if (error.type === 'entity.parse.failed') {
      res.status(400).json({
        error: {
          code: 'INVALID_JSON',
          message: 'Send valid JSON.',
        },
      });
      return;
    }
    if (error.type === 'entity.too.large') {
      res.status(413).json({
        error: {
          code: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds 100 KB.',
        },
      });
      return;
    }
    if (error.type === 'encoding.unsupported' || error.type === 'charset.unsupported') {
      res.status(415).json({
        error: {
          code: 'UNSUPPORTED_ENCODING',
          message: 'Use UTF-8 JSON without compression.',
        },
      });
      return;
    }
  }

  // Avoid logging request bodies, cookies or error messages that may contain private input.
  console.error(
    'Unhandled request error:',
    error instanceof Error ? error.name : 'UnknownError',
  );
  res.status(500).json({
    error: {
      code: 'INTERNAL_ERROR',
      message: 'Something went wrong. Please try again.',
    },
  });
};

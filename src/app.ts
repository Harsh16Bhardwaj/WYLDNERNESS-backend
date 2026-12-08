import express from 'express';
import helmet from 'helmet';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import morgan from 'morgan';
import { env } from './config/env.js';
import { errorHandler, notFound } from './middleware/error-handler.js';
import { requireJson } from './middleware/require-json.js';
import { healthRouter } from './routes/health.routes.js';
import { HttpError } from './utils/http-error.js';
import { authRouter } from './modules/auth/auth.routes.js';
import { usersRouter } from './modules/users/users.routes.js';
import { trustedOrigin } from './middleware/trusted-origin.js';
import { catalogueRouter } from './modules/catalogue/catalogue.routes.js';
import { commerceRouter } from './modules/commerce/commerce.routes.js';
import { addressesRouter } from './modules/addresses/addresses.routes.js';

const app = express();

app.disable('x-powered-by');

// Vercel supplies the client IP through its trusted reverse proxy.
if (process.env.VERCEL === '1') {
  app.set('trust proxy', 1);
}

app.set('query parser', 'simple');

app.use(helmet());

if (env.NODE_ENV !== 'test') {
  app.use(morgan(':method :status :response-time ms'));
}

app.use(
  cors({
    origin(origin, callback) {
      // No Origin header is normal for health probes and non-browser clients.
      if (!origin || origin === env.FRONTEND_ORIGIN) {
        callback(null, true);
        return;
      }
      callback(new HttpError(403, 'ORIGIN_NOT_ALLOWED', 'This origin is not allowed.'));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Idempotency-Key'],
    maxAge: 600,
  }),
);

app.use(cookieParser());

app.use(requireJson);

app.use(
  express.json({
    limit: '100kb',
    strict: true,
    inflate: false,
  }),
);

app.use(healthRouter);

app.use('/api/v1', trustedOrigin);

app.use('/api/v1/auth', authRouter);

app.use('/api/v1/users/me/addresses', addressesRouter);
app.use('/api/v1/users', usersRouter);

app.use('/api/v1', catalogueRouter);
app.use('/api/v1', commerceRouter);

// Unmatched routes and thrown errors are handled after all feature routers.
app.use(notFound);

app.use(errorHandler);

// Vercel imports this app; only server.ts opens a local port.
export default app;

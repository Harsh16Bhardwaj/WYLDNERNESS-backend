import { z } from 'zod';

// Normalize email before account lookups or writes.
export const emailSchema = z
  .string()
  .trim()
  .pipe(z.email('Enter a valid email address.').max(254))
  .transform((value) => value.toLowerCase());

// bcrypt accepts at most 72 bytes; reject longer passwords to avoid truncation.
export const passwordSchema = z
  .string()
  .min(8, 'Use at least 8 characters.')
  .refine(
    (value) => Buffer.byteLength(value, 'utf8') <= 72,
    'Use no more than 72 UTF-8 bytes.',
  );

const name = z.string().trim().min(1, 'Enter your name.').max(80);

export const registerSchema = z
  .object({
    firstName: name,
    lastName: name,
    email: emailSchema,
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .strict()
  .refine((value) => value.password === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords must match.',
  });

export const loginSchema = z
  .object({
    email: emailSchema,
    password: passwordSchema,
  })
  .strict();

export const forgotPasswordSchema = z.object({ email: emailSchema }).strict();

export const resetPasswordSchema = z
  .object({
    email: emailSchema,
    code: z.string().regex(/^\d{6}$/, 'Enter the six-digit code.'),
    password: passwordSchema,
    confirmPassword: z.string(),
  })
  .strict()
  .refine((value) => value.password === value.confirmPassword, {
    path: ['confirmPassword'],
    message: 'Passwords must match.',
  });

export type RegisterInput = z.infer<typeof registerSchema>;

export type LoginInput = z.infer<typeof loginSchema>;

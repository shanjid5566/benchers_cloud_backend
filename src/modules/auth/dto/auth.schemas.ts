import { z } from "zod";

// Validation schema for user registration requests.
export const registerSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z
    .string()
    .min(8, "Password must be at least 8 characters")
    .max(128, "Password must be at most 128 characters"),
  name: z
    .string()
    .trim()
    .min(2, "Name must be at least 2 characters")
    .max(100, "Name must be at most 100 characters")
    .optional(),
});

// Validation schema for credential-based login requests.
export const loginSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
  password: z.string().min(1, "Password is required"),
});

// Validation schema for refresh token rotation and logout requests.
export const refreshTokenSchema = z.object({
  refreshToken: z.string().trim().min(1, "Refresh token is required"),
});

// Validation schema for email verification requests.
export const verifyEmailSchema = z.object({
  token: z.string().trim().min(1).optional(),
  email: z.string().trim().email("Valid email is required").toLowerCase().optional(),
  otp: z.string().trim().regex(/^\d{6}$/, "OTP must be 6 digits").optional(),
}).refine(
  ({ token, email, otp }) =>
    (Boolean(token) && !email && !otp) ||
    (!token && Boolean(email) && Boolean(otp)),
  { message: "Provide either a verification token or both email and OTP" },
);

// Validation schema for resending a verification email.
export const resendVerificationSchema = z.object({
  email: z.string().trim().email("Valid email is required").toLowerCase(),
});

export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendVerificationInput = z.infer<typeof resendVerificationSchema>;

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type RefreshTokenInput = z.infer<typeof refreshTokenSchema>;

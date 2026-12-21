-- Add encrypted OTP storage to queued emails.
ALTER TABLE "mail_outbox" ADD COLUMN "verification_otp_encrypted" TEXT;

-- Add an OTP hash and failed-attempt tracking to verification records.
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_email_verification_tokens" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "otp_hash" TEXT,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "expiresAt" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "email_verification_tokens_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_email_verification_tokens" ("createdAt", "expiresAt", "id", "tokenHash", "usedAt", "userId")
SELECT "createdAt", "expiresAt", "id", "tokenHash", "usedAt", "userId" FROM "email_verification_tokens";
DROP TABLE "email_verification_tokens";
ALTER TABLE "new_email_verification_tokens" RENAME TO "email_verification_tokens";
CREATE UNIQUE INDEX "email_verification_tokens_tokenHash_key" ON "email_verification_tokens"("tokenHash");
CREATE UNIQUE INDEX "email_verification_tokens_otp_hash_key" ON "email_verification_tokens"("otp_hash");
CREATE INDEX "email_verification_tokens_userId_idx" ON "email_verification_tokens"("userId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

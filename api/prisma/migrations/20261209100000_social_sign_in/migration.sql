-- Sign in with Google / Apple (owner decision 2026-12-09).
--
-- An account created with Google or Apple has no password until the candidate
-- adds one in settings, so passwordHash becomes nullable. Every existing row
-- already has a hash: dropping NOT NULL changes no data.
--
-- The provider ids are unique: one Google (or Apple) account can belong to only
-- one app account. The emails are for display in the panel only.
--
-- Additive otherwise, and NULL for every existing account.

ALTER TABLE "User" ALTER COLUMN "passwordHash" DROP NOT NULL;

ALTER TABLE "User" ADD COLUMN "googleSub" TEXT;
ALTER TABLE "User" ADD COLUMN "googleEmail" TEXT;
ALTER TABLE "User" ADD COLUMN "appleSub" TEXT;
ALTER TABLE "User" ADD COLUMN "appleEmail" TEXT;
ALTER TABLE "User" ADD COLUMN "appleRefreshToken" TEXT;

CREATE UNIQUE INDEX "User_googleSub_key" ON "User"("googleSub");
CREATE UNIQUE INDEX "User_appleSub_key" ON "User"("appleSub");

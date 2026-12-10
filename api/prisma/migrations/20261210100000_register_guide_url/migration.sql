-- «شاهد طريقة التسجيل»: the link behind the button above Google sign-in.
-- Additive; NULL = the button stays hidden until the owner sets a link.
ALTER TABLE "AppSettings" ADD COLUMN "registerGuideUrl" TEXT;

-- «يوجد تحديث جديد»: minimum app version per platform. Additive; NULL = no
-- minimum, so nothing changes for any phone until the owner sets one.
ALTER TABLE "AppSettings" ADD COLUMN "minAppVersionAndroid" TEXT;
ALTER TABLE "AppSettings" ADD COLUMN "minAppVersionIos" TEXT;

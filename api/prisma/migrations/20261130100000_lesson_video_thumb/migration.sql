-- A picture per lesson video (owner request 2026-11-30).
--
-- The videos of a VIDEOS lesson are now shown in the app as SQUARE cards with
-- a picture; the admin uploads one per video from the lessons page (✏️).
--
-- Additive only, and NULL for every existing video: until a picture is
-- uploaded, the app shows the lesson's own cover in that square.

ALTER TABLE "LessonVideo" ADD COLUMN "thumbKey" TEXT;

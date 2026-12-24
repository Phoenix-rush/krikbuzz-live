CREATE TABLE "Prediction" (
  "id" UUID NOT NULL PRIMARY KEY,
  "matchId" TEXT NOT NULL REFERENCES "Match"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "game" INTEGER NOT NULL CHECK ("game" >= 1),
  "innings" INTEGER NOT NULL CHECK ("innings" IN (1,2)),
  "over" INTEGER NOT NULL CHECK ("over" >= 1),
  "bucket" VARCHAR(4) NOT NULL CHECK ("bucket" IN ('0-5','6-10','11+')),
  "points" INTEGER CHECK ("points" IN (0,3,10)),
  "runs" INTEGER CHECK ("runs" >= 0),
  "voided" BOOLEAN NOT NULL DEFAULT false,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CHECK (("points" IS NULL) = ("runs" IS NULL)),
  CHECK (NOT "voided" OR "points" IS NULL)
);
CREATE UNIQUE INDEX "Prediction_matchId_game_innings_over_userId_key"
  ON "Prediction" ("matchId","game","innings","over","userId");
CREATE INDEX "Prediction_matchId_userId_createdAt_idx"
  ON "Prediction" ("matchId","userId","createdAt");

CREATE TABLE "ChatMessage" (
  "id" SERIAL PRIMARY KEY,
  "matchId" TEXT NOT NULL REFERENCES "Match"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "userId" UUID NOT NULL REFERENCES "User"("id") ON UPDATE CASCADE ON DELETE CASCADE,
  "text" VARCHAR(280) NOT NULL CHECK (length(btrim("text")) > 0),
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "ChatMessage_matchId_id_idx" ON "ChatMessage" ("matchId","id");
CREATE INDEX "ChatMessage_userId_createdAt_idx" ON "ChatMessage" ("userId","createdAt");

ALTER TABLE "Match"
  ADD COLUMN "seq" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "lastBallAt" TIMESTAMPTZ(3),
  ADD COLUMN "score" JSONB;
CREATE TABLE "Ball" (
  "matchId" TEXT NOT NULL,
  "seq" INTEGER NOT NULL CHECK ("seq" > 0),
  "game" INTEGER NOT NULL CHECK ("game" > 0),
  "innings" INTEGER NOT NULL CHECK ("innings" IN (1,2)),
  "over" INTEGER NOT NULL CHECK ("over" > 0),
  "payload" JSONB NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT "Ball_pkey" PRIMARY KEY ("matchId","seq"),
  CONSTRAINT "Ball_matchId_fkey" FOREIGN KEY ("matchId")
    REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX "Ball_matchId_game_innings_over_idx" ON "Ball"("matchId","game","innings","over");

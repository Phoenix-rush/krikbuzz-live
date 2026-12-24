CREATE TABLE "MatchRecap" (
 "matchId" TEXT NOT NULL, "game" INTEGER NOT NULL, "innings" INTEGER NOT NULL,
 "seq" INTEGER NOT NULL, "payload" JSONB NOT NULL,
 PRIMARY KEY ("matchId","game","innings")
);
CREATE INDEX "MatchRecap_matchId_seq_idx" ON "MatchRecap" ("matchId","seq");
CREATE TABLE "MatchLanguage" (
 "id" TEXT PRIMARY KEY, "payload" JSONB NOT NULL,
 "updatedAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE "WicketSubscription" (
 "id" UUID PRIMARY KEY, "matchId" TEXT NOT NULL REFERENCES "Match"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "userId" UUID NOT NULL REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
 "endpoint" TEXT NOT NULL UNIQUE, "p256dh" TEXT NOT NULL, "auth" TEXT NOT NULL,
 "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX "WicketSubscription_matchId_userId_idx" ON "WicketSubscription" ("matchId","userId");

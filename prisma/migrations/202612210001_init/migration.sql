CREATE TYPE "Role" AS ENUM ('fan', 'admin');

CREATE TABLE "User" (
  "id" UUID NOT NULL,
  "email" VARCHAR(254) NOT NULL,
  "name" VARCHAR(50) NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "role" "Role" NOT NULL DEFAULT 'fan',
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

CREATE TABLE "Match" (
  "id" TEXT NOT NULL,
  "home" TEXT NOT NULL,
  "away" TEXT NOT NULL,
  "venue" TEXT NOT NULL,
  "oversPerSide" INTEGER NOT NULL,
  "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Match_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "positive_overs" CHECK ("oversPerSide" > 0)
);

INSERT INTO "Match" ("id", "home", "away", "venue", "oversPerSide")
VALUES ('demo', 'Ranchi Rockets', 'Mumbai Tides', 'Oval Park, Ranchi', 20);

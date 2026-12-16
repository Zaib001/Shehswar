#!/bin/sh
set -e

echo "🔄 Running controlled schema migration gate..."
node scripts/deploy-migrate-gate.cjs

echo "🔑 Ensuring Administrator credentials are active..."
npx tsx packages/database/src/seed-admin.ts || true

echo "🚀 Starting SHEHSWAR ONE360 Backend API..."
exec node apps/api/dist/main.js

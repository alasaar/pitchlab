# PitchLab 3 - production image (Next.js standalone output).
# Works locally and as a Hugging Face Docker Space (Space port 7860 is mapped
# by the platform; this container serves on 3000).

FROM node:22-slim

WORKDIR /app

# install deps first for layer caching
COPY package.json package-lock.json ./
RUN npm ci

# build the app (standalone server + static chunks)
COPY . .
RUN mkdir -p db \
    && npx prisma generate \
    && npx prisma db push \
    && npm run build \
    && cp -r public .next/standalone/ \
    && cp -r .next/static .next/standalone/.next/

# prisma's native query engine must sit next to the standalone server
RUN cp -r node_modules/.prisma .next/standalone/node_modules/ 2>/dev/null || true

ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1
ENV HOSTNAME=0.0.0.0
ENV PORT=3000
# override DATABASE_URL when mounting a volume at /app/db
ENV DATABASE_URL="file:/app/db/custom.db"

EXPOSE 3000

CMD ["node", ".next/standalone/server.js"]

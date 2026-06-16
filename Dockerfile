# ---- Build stage: install everything and build the Vite frontend ----
FROM node:20-slim AS build
WORKDIR /app

# Build-time public Firebase config + proxy header (baked into the frontend).
ARG VITE_FIREBASE_API_KEY
ARG VITE_FIREBASE_AUTH_DOMAIN
ARG VITE_FIREBASE_PROJECT_ID
ARG VITE_FIREBASE_STORAGE_BUCKET
ARG VITE_FIREBASE_MESSAGING_SENDER_ID
ARG VITE_FIREBASE_APP_ID
ARG VITE_PROXY_HEADER

COPY package.json ./
COPY frontend/package.json frontend/
COPY backend/package.json backend/
RUN npm install

COPY . .
# Extract default avatar/voice into frontend/public/defaults, then build.
RUN npm run build

# ---- Runtime stage: backend serving the built static files ----
FROM node:20-slim AS runtime
WORKDIR /app/backend
ENV NODE_ENV=production

COPY backend/package.json ./
RUN npm install --omit=dev

COPY backend/ ./
COPY --from=build /app/frontend/dist /app/frontend/dist
ENV SERVE_STATIC_DIR=/app/frontend/dist

# Cloud Run provides $PORT (default 8080); server.js binds 0.0.0.0:$PORT.
EXPOSE 8080
CMD ["node", "server.js"]

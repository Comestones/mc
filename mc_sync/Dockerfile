FROM node:24-bookworm-slim
ENV NODE_ENV=production
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev --no-audit --no-fund --registry=https://registry.npmjs.org --replace-registry-host=always
COPY src/ src/
USER node
EXPOSE 1234
CMD ["node", "src/index.mjs"]

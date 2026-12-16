FROM node:lts-slim
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY tsconfig.json ./
COPY src ./src
ENV RELAY_HOST=0.0.0.0 RELAY_PORT=8022
EXPOSE 8022
USER node
CMD ["npx", "tsx", "src/relay.ts"]

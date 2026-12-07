# Client and server built in one stage, shipped as a small Node image that serves both.
FROM node:22-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production PORT=8080
# The server reads the prompt and balance from content/ at startup and serves dist/.
COPY --from=build /app/dist ./dist
COPY --from=build /app/dist-server ./dist-server
COPY --from=build /app/content ./content
USER node
EXPOSE 8080
CMD ["node", "dist-server/main.js"]

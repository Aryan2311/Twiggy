FROM node:24-bookworm-slim
WORKDIR /app
COPY package*.json ./
RUN npm ci --omit=dev && mkdir /data && chown node:node /data
COPY public public
COPY twiggy_genie_v1/*.json twiggy_genie_v1/
COPY server.js commerce.js genie.js planner.js ./
ENV DB_PATH=/data/twiggy.sqlite
USER node
EXPOSE 3000
CMD ["node","server.js"]

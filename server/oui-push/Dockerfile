FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=8787 DATA_DIR=/data CONFIG_DIR=/config
EXPOSE 8787
VOLUME /data
CMD ["node", "src/main.ts"]

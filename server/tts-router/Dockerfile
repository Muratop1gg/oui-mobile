FROM node:24-alpine
WORKDIR /app
COPY package.json ./
COPY src ./src
RUN mkdir -p /data && chown node:node /data
USER node
ENV PORT=4124 DATA_DIR=/data UPSTREAM_URL=http://chatterbox:4123
EXPOSE 4124
VOLUME /data
CMD ["node", "src/main.ts"]

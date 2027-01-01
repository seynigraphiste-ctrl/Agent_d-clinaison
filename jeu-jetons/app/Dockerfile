FROM node:22-slim
WORKDIR /app
COPY . .
RUN mkdir /data && chown node /data
USER node
ENV DB_FILE=/data/jeu.db PORT=3000
EXPOSE 3000
CMD ["node","server.js"]

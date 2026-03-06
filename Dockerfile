FROM node:20-alpine

WORKDIR /app

COPY package*.json ./
RUN npm ci --only=production

COPY . .

RUN mkdir -p /data /data/uploads

ENV DB_PATH=/data/santander.db
ENV UPLOAD_DIR=/data/uploads
ENV PORT=8080

EXPOSE 8080

CMD ["node", "server.js"]

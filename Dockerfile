FROM node:18-alpine

WORKDIR /app

COPY package*.json ./
RUN npm install --production

COPY . .

EXPOSE 3100

ENV NODE_ENV=production
ENV PORT=3100

CMD ["npm", "start"]

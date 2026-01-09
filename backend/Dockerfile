FROM node:20-alpine
RUN apk add --no-cache curl
WORKDIR /app

# Install deps
COPY package*.json ./
RUN npm ci --omit=dev

# Copy source
COPY . .

ENV NODE_ENV=production
EXPOSE 3000

# If your backend uses a different start command, adjust here:
CMD ["npm","start"]


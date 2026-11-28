# Optional: a container with yt-dlp + ffmpeg + python preinstalled (most reliable for local downloads).
# Render: set  runtime: docker  in render.yaml to use it. The default Node runtime also works —
# the bot downloads yt-dlp on first use and uses the ffmpeg-static package.
FROM node:22-slim
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg python3 curl ca-certificates \
 && curl -fsSL https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp -o /usr/local/bin/yt-dlp \
 && chmod a+rx /usr/local/bin/yt-dlp \
 && rm -rf /var/lib/apt/lists/*
WORKDIR /app
COPY package*.json ./
RUN npm install --omit=dev
COPY . .
ENV NODE_ENV=production
EXPOSE 3000
CMD ["npm", "start"]

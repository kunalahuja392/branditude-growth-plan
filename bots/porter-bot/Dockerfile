FROM mcr.microsoft.com/playwright:v1.48.2-jammy
WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev
COPY *.mjs ./
ENV PROFILE_DIR=/data/profile TZ=Asia/Kolkata
VOLUME /data
CMD ["node", "bot.mjs"]

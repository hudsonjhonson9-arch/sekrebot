# syntax=docker/dockerfile:1.7
# nginx:alpine sebagai basis untuk menyajikan file statis dan proxy ke Express.
FROM nginx:alpine

# tzdata wajib untuk waktu WITA (UTC+8)
RUN apk add --no-cache nodejs npm tzdata supervisor

ENV NODE_ENV=production
ENV TZ=Asia/Makassar
WORKDIR /app

# 1. Dependensi backend (cache tetap hangat selama package*.json tidak berubah)
COPY package.json package-lock.json* ./
RUN --mount=type=cache,target=/root/.npm \
  if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund --prefer-offline; \
  else npm install --omit=dev --no-audit --no-fund; fi

# 2. Aset statis berat/jarang berubah (disalin lebih dulu agar tetap CACHED saat ubah kode)
COPY icons/ /usr/share/nginx/html/icons/
COPY catalog/ /usr/share/nginx/html/catalog/
COPY templates/ ./templates/
COPY public/ /usr/share/nginx/html/
COPY Lambang_Kabupaten_Sumba_Barat.png bast_template.docx bast_umum_template.docx bast_campuran_template.docx spt_template.docx sppd_template.docx /usr/share/nginx/html/
COPY css/ /usr/share/nginx/html/css/
COPY docker/supervisord.conf /etc/supervisord.conf

# 3. Kode aplikasi yang sering berubah (layer paling akhir & kecil -> export cepat)
COPY nginx.conf /etc/nginx/nginx.conf
COPY js/face-quality.js ./js/
COPY server/ ./server/
COPY js/ /usr/share/nginx/html/js/
COPY index.html login.html admin.html arsip.html aset-kir.html cetak-tpp.html desktop.html e-slip.html kiosk.html profil.html rekap.html /usr/share/nginx/html/

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=10s --start-period=20s --retries=5 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["/usr/bin/supervisord", "-c", "/etc/supervisord.conf"]

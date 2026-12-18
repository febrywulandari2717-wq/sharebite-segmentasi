# Website statis + gateway reverse-proxy HTTPS. Build context = root proyek (lihat docker-compose.yml).
FROM nginx:1.27-alpine
RUN apk add --no-cache openssl \
 && rm -f /etc/nginx/conf.d/default.conf && mkdir -p /etc/nginx/snippets /etc/nginx/certs
COPY docker/web/nginx.conf.template /etc/nginx/templates/sharebite.conf.template
COPY docker/web/proxy.conf /etc/nginx/snippets/proxy.conf
COPY docker/web/40-selfsigned.sh /docker-entrypoint.d/40-selfsigned.sh
RUN sed -i 's/\r$//' /docker-entrypoint.d/40-selfsigned.sh && chmod +x /docker-entrypoint.d/40-selfsigned.sh
COPY frontend/web/ /usr/share/nginx/html/
COPY docker/web/config.js /usr/share/nginx/html/js/config.js
RUN rm -f /usr/share/nginx/html/README.md
EXPOSE 80 443
HEALTHCHECK --interval=15s --timeout=3s --retries=5 CMD wget -qO- http://127.0.0.1/health || exit 1

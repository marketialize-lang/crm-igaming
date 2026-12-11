# Backup diario do Postgres, criptografado com age (autenticado), para Cloudflare R2 (ou qualquer S3).
FROM alpine:3.20
RUN apk add --no-cache bash postgresql16-client rclone age tzdata ca-certificates
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod +x /usr/local/bin/backup.sh && adduser -D -H backup
USER backup
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["loop"]

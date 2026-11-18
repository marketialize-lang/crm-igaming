# Backup diario do Postgres, criptografado, para Cloudflare R2 (ou qualquer S3).
FROM alpine:3.20
RUN apk add --no-cache postgresql16-client rclone openssl tzdata ca-certificates
COPY backup.sh /usr/local/bin/backup.sh
RUN chmod +x /usr/local/bin/backup.sh && adduser -D -H backup
USER backup
ENTRYPOINT ["/usr/local/bin/backup.sh"]
CMD ["loop"]

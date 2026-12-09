# Central separada del propietario del producto

La central administrativa de CAIYUAN usa un hostname propio, por ejemplo `https://owner.example.com`, con inicio de sesión y navegación separados del CRM de cada cliente.

## Activación

1. Configure `PRODUCT_OWNER_ADMIN_EMAIL` con el correo exacto de la cuenta CAIYUAN autorizada con el rol `owner`.
2. Configure `OWNER_CONSOLE_HOST` solo con el hostname, por ejemplo `owner.example.com` (sin `https://` ni ruta).
3. Con `CRM_PROXY_MODE=tunnel`, agregue un Public Hostname al Cloudflare Tunnel existente y diríjalo a `http://proxy:80`.
4. Con `CRM_PROXY_MODE=https`, Caddy atenderá el hostname adicional. Su DNS debe apuntar al servidor.
5. Ejecute el actualizador normal del proyecto para reconstruir la API y la aplicación web y reiniciar los servicios. Abra `https://owner.example.com`; en local, use `http://localhost:8080/owner`.

Las instalaciones distribuidas mantienen ambas variables vacías por defecto. Cuando se configura, `OWNER_CONSOLE_HOST` también permite únicamente el origen HTTPS de ese host en la protección CSRF de la API. El hostname no reemplaza la autorización de la API. La cookie de sesión es exclusiva del host, por lo que el CRM y la central usan sesiones independientes en el navegador.

## Alcance actual

La central muestra métricas comerciales, un globo por país, hitos auditados de ventas y licencias y gestión de pruebas alojadas. El globo usa solo actividad disponible en las fuentes actuales; no inventa eventos ni implica procesamiento de pagos. No se importan datos de jugadores ni credenciales de leads.

Las fechas y zonas horarias inválidas se informan por separado. Si no se pueden cargar las métricas, el mapa sigue visible con el estado no disponible y sin actividad inventada.

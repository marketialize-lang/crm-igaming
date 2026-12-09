# Evaluaciones por invitación — operación

## Modelo

Se eliminaron el registro abierto y las pruebas públicas con plazo fijo. Solo el propietario autenticado en la Central del Propietario puede crear y administrar evaluaciones.

1. En **Pruebas e invitaciones**, crea la invitación con e-mail, empresa, país, idioma, plazo de 1 a 60 días y modo inicial.
2. CAIYUAN envía un enlace individual por e-mail. Vence en 7 días y solo se puede usar una vez.
3. La persona abre el enlace, informa su nombre y crea su propia contraseña. La contraseña nunca se envía al propietario.
4. **Datos de ejemplo** provisiona eventos sintéticos para explorar el panel. **Conectar operación** provisiona una clave de integración, visible una sola vez, para conectar la plataforma de la persona invitada.

## Datos y privacidad

En una evaluación alojada, los datos se guardan en el servidor de esta instalación y en un tenant aislado mediante RLS. La Central del Propietario muestra el e-mail de invitación y solo el estado y los recuentos agregados; no muestra jugadores, conversaciones, eventos ni credenciales de integración. El propietario sigue administrando la infraestructura del servidor. Para producción, el cliente debe instalar el sistema en su propio servidor.

## Configuración

Configure `PRODUCT_OWNER_ADMIN_EMAIL`, `OWNER_CONSOLE_HOST`, `PUBLIC_BASE_URL`, `MAIL_TRANSPORT=smtp`, `SMTP_URL` y `MAIL_FROM` en `.env`. `PUBLIC_BASE_URL` debe ser la dirección HTTPS donde la persona invitada activará su cuenta. SMTP debe funcionar antes de enviar la primera invitación; los enlaces no se escriben en logs.

`owner-trial-janitor` inicia junto con Compose. Envía recordatorios, bloquea el tenant al terminar el plazo y lo elimina tras el período de retención (`TRIAL_GRACE_DAYS`, siete días de forma predeterminada). Filtra los tenants creados mediante invitación y no elimina evaluaciones de instalaciones de clientes.

## Seguimiento y extensiones

La Central separa invitaciones pendientes, invitaciones vencidas, evaluaciones activas y finalizadas. El propietario puede reenviar una invitación pendiente —el enlace anterior queda invalidado— o extender una evaluación activa/finalizada de 1 a 60 días. Las extensiones quedan auditadas. No hay exportación CSV de leads ni botón de registro público.

Después de activar la cuenta, la persona puede cambiar su contraseña en **Configuración > Seguridad**. Se requiere la contraseña actual; no es recuperación de cuenta si la olvidó.

## Verificación operativa

```bash
docker compose -f infra/docker-compose.yml --env-file .env ps owner-trial-janitor api web
docker compose -f infra/docker-compose.yml --env-file .env logs --since 1h owner-trial-janitor
```

El servicio debe estar activo y sin errores de migración. Nunca copie contraseñas, enlaces de invitación o secretos de integración en la Central del Propietario.

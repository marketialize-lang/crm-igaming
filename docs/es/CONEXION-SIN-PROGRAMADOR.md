# Conectar una casa sin programador

El webhook firmado sigue siendo la integración más completa. En **Integraciones**, la casa también puede importar hojas de cálculo o usar el píxel CAIYUAN. Las fuentes nuevas que generen registros o transacciones pasan por el normalizador v1 existente.

## Hojas de cálculo y termómetro

Importe por separado informes CSV o Excel de jugadores, depósitos, retiros, apuestas/GGR por juego, bonos o transacciones de pago (incluidos método, comisión y estado). Cada informe tiene su propio mapeo. Se sugieren columnas en portugués, inglés, español y chino; el asistente puede usar los tokens de IA configurados para la casa. Para sugerir el mapeo solo se envían los encabezados. Sin IA, revise las sugerencias manuales.

La vista previa oculta teléfonos y correos. Antes de confirmar, revise casa, tipo de informe, moneda, zona horaria y columnas. Los ID externos estables permiten omitir elementos recibidos desde otra fuente. El resultado enumera filas aceptadas, duplicadas y rechazadas. Las URL programadas deben ser HTTPS públicas; no se siguen redirecciones y se valida la dirección resuelta antes de descargar. La URL se guarda cifrada.

El termómetro de Integraciones indica si llegó cada uno de los seis informes y explica las limitaciones. Sin depósitos confirmados, el beneficio real y las automatizaciones de dinero quedan incompletos; sin retiros, el radar de retiros queda incompleto; sin apuestas/GGR, el resultado por juego queda incompleto; sin bonos, el coste de bonos queda incompleto; sin transacciones de pago, las comisiones y plazos reales quedan incompletos.

## Píxel CAIYUAN

Configure los orígenes HTTPS permitidos y copie la línea de script al sitio de la casa. Registra visitas y puede enviar registros/inicios de sesión cuando el sitio marca explícitamente los elementos con `data-caiyuan-event` y los atributos de ID correspondientes. Los depósitos observados en el navegador solo se guardan en `pixel_visits` como **no confirmados**. No cuentan para el beneficio real, las automatizaciones de dinero ni el radar de retiros hasta que una hoja de cálculo, un postback o un conector confiable confirme la misma transacción.

El modo de grabación dura hasta 60 minutos. Registra solo la etiqueta del formulario, el marcador y nombres de campos permitidos; nunca los valores escritos. Se descartan los campos de tipo contraseña y los nombres que indiquen contraseñas, contacto, tokens, tarjetas o documentos. Evite grabar páginas con datos reales. Una visita del píxel no es un evento v1. Los registros/inicios de sesión marcados y las fuentes financieras confirmadas usan el procesamiento v1 existente y claves externas aditivas para deduplicar entre fuentes; el webhook existente no cambia.

## Asistente con captura de pantalla

El propietario o administrador puede enviar una captura de la pantalla de administración de la plataforma al asistente de configuración para localizar la exportación de informes o los ajustes de postback. CAIYUAN procesa la imagen sin almacenarla. No envíe pantallas con contraseñas, secretos ni datos personales; el asistente no los necesita.

## Postback S2S y conector de base de datos

En **Integraciones → Postback**, guarde el mapeo de parámetros y copie la URL de cada evento. La plataforma envía registros, depósitos, retiros, apuestas o bonos a la URL de la casa. Se necesita el ID de transacción para deduplicar depósitos y retiros entre webhook, hoja de cálculo, postback y base de datos. La firma opcional usa HMAC-SHA256 sobre los parámetros de la consulta ordenados alfabéticamente, con los encabezados `x-timestamp` y `x-signature`; la lista de IP permitidas también es opcional. Guarde el secreto que se muestra al activar la firma. Los eventos aceptados pasan por el normalizador v1 existente.

En **Conector de base de datos**, indique una cuenta de solo lectura y seleccione tabla, columna de cursor y mapeo. El conector ejecuta únicamente `SELECT`, con una vista previa de 20 filas (hasta 500 por ciclo), un tiempo máximo de cinco segundos y sincronización incremental cada minuto o en el intervalo elegido. Las contraseñas se cifran. Active TLS cuando la base de datos lo requiera y use un usuario con permisos solo de lectura. Pruebe la conexión y el mapeo antes de activarlos. Las filas válidas usan el mismo normalizador v1 y las mismas claves externas de deduplicación.

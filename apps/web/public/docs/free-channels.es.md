# Canales gratuitos: e-mail, web push y pop-up

> Este sistema funciona en **su propio servidor**, con soporte directo del vendedor. Su desarrollador instala el script del sitio (vea [SITE-SDK.md](../en/SITE-SDK.md)).

El e-mail, las notificaciones del navegador (web push) y el pop-up en el sitio **no tienen costo por mensaje**. Úselos para lo que no necesita WhatsApp y como alternativa cuando una ventana de pago no compensa.

Menú: **Canales**. Elija la marca y configure cada canal.

## Paso a paso
1. **E-mail**: use el SMTP de la instalación o el SMTP propio de la marca, complete el remitente y guarde. Envíe una prueba.
2. **Push (notificación web)**: active el canal; el sistema genera las claves VAPID de la instalación. El jugador debe aceptar las notificaciones en el sitio.
3. **Pop-up**: active el canal y defina durante cuántas horas el mensaje queda disponible.
4. **SDK del sitio** (pop-up y push): siga las instrucciones en Canales y en [SITE-SDK.md](../en/SITE-SDK.md), y pida a su desarrollador que lo agregue a las páginas de la marca.
5. En flujos y campañas, elija el orden de los canales. Marque **solo gratuitos** para nunca gastar en WhatsApp (debe incluir al menos uno entre e-mail, notificación web o pop-up, con su texto).

## Consejos
- El pop-up solo aparece cuando el jugador vuelve al sitio; el push requiere aceptación previa.
- Escriba el asunto y el cuerpo del e-mail en los idiomas de sus jugadores.
- Use un dominio de e-mail con SPF, DKIM y DMARC configurados para no caer en spam.
- "Entregado" en e-mail significa aceptado por el servidor SMTP; "abierto" depende de las imágenes y puede salir inflado por protecciones de privacidad.

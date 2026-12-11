# Diagnóstico de la operación

## Informe visual del panel

Abra **Informes → Diagnóstico de la operación** e importe un ZIP con CSV, varios CSV o un JSON con las tablas de la plantilla. El procesamiento ocurre en el navegador: los archivos no se envían a la API ni se guardan en CAIYUAN. El límite es de 150 MB por importación y 250 MB descomprimidos por ZIP.

`deposits.csv` es obligatorio. `players.csv`, `withdrawals.csv`, `bonuses.csv`, `bets.csv` y `costs.csv` amplían el análisis. Se reconocen automáticamente nombres de campos comunes. Si no se identifica una exportación, descargue la plantilla que aparece en pantalla y adapte las columnas. Si el archivo de depósitos no indica la moneda, escriba su código ISO de tres letras antes de importar. Si no hay columna de estado, confirme expresamente que la exportación solo contiene depósitos confirmados. Sin esa confirmación se rechaza la importación; los estados vacíos o desconocidos nunca se tratan como depósitos pagados.

Después de validar, elija fechas de inicio y fin, zona horaria IANA y agrupación por **día, semana o mes**. Puede comparar con el intervalo inmediatamente anterior de la misma duración y exportar la serie a CSV o imprimir/guardar como PDF. El informe muestra el período y la zona horaria usados.

Las métricas dependen de los archivos: depósitos y depositantes; ticket medio y frecuencia; primer depósito **observado en la exportación** y conversión si hay registros; retención D1/D7/D30 con ventana completa; días desde el último depósito y franjas de recencia; retiros pagados, pendientes y rechazados, y tiempos de pago; GGR y RTP; bonos; además de cortes por método, origen, país, campaña y proveedor. GGR no es ganancia. NGR es una estimación operativa que solo aparece con las fuentes de costos necesarias; aún puede excluir costos fijos. Los datos ausentes se muestran como no disponibles, nunca como cero.

El informe muestra solo agregados y rechaza encabezados o valores que parezcan contener datos personales. Use `player_id` seudonimizado. El primer depósito y la recencia están limitados al historial incluido: una exportación breve no prueba el FTD de vida ni revela inactividad anterior al inicio de los datos. La plataforma no confirma por sí sola que se haya exportado cada día del intervalo; cero significa que no hay una fila coincidente en el archivo. Confirme que las exportaciones cubren todo el período seleccionado.

## Fuentes para exportar

| Archivo | Campos principales |
|---|---|
| `players.csv` | `player_id`, `registered_at`, `country`, `source` |
| `deposits.csv` (obligatorio) | `player_id`, `at`, `amount`, `currency`, `status`, `method` |
| `withdrawals.csv` | `player_id`, `requested_at`, `amount`, `status`, `paid_at`, `method` |
| `bonuses.csv` | `player_id`, `at`, `amount`, `kind`, `campaign` |
| `bets.csv` | `game_id`, `stake`, `payout`, `player_id`, `date`, `provider`, `bets_count` |
| `costs.csv` | `type`, `key`, `value` |

En la importación visual, las fechas pueden usar `YYYY-MM-DD`; las marcas de tiempo deben incluir `Z` o un offset explícito, por ejemplo `2026-10-10T19:57:21-03:00`. Se rechazan fechas inexistentes y marcas de tiempo sin zona horaria para evitar cambios de día. Los importes deben ser números sin símbolos de moneda y usar la misma moneda. Si el archivo no incluye `currency`, indique el código ISO al importar.

## Informe por terminal

También puede generar un HTML localmente, sin red:

```bash
pnpm diagnostico --in ./mi-export --lang all --out ./informe
pnpm diagnostico --db --tenant <uuid> --days 60
pnpm diagnostico --in ./mi-export --check
```

El comando lee exports seudonimizadas o la base de datos en modo de solo lectura y mantiene las protecciones de datos personales descritas arriba.

# Instalación — paso a paso

> Esta guía: [pt-BR](../INSTALACAO.md) · [English](../en/INSTALLATION.md) · [中文](../zh/INSTALLATION.md) · **español**

> **Cómo funciona el sistema:** usted recibe el **código fuente** y lo instala en **su propio servidor**. Sus datos quedan con usted y **el soporte es directo con el vendedor** (WhatsApp y Telegram, configurados en el panel). Para que dependa poco de él, el panel trae un asistente de primera configuración, tutoriales en video y texto (menú *Tutoriales*) y un script de actualización con reversión automática (`infra/update.sh`, vea [`ACTUALIZACION.md`](ACTUALIZACION.md)).
>
> **El acceso de evaluación** lo habilita el propietario desde la Central del Propietario mediante una invitación individual. La persona invitada crea su propia contraseña y recibe un plazo personalizado; no hay registro público con una duración fija. La evaluación alojada puede empezar con datos sintéticos o recibir una integración real. En ese modo, los datos quedan en el servidor de evaluación, dentro de un tenant aislado; para producción, instale CAIYUAN en el servidor de su empresa siguiendo esta guía. Consulte [`OPERACAO-TRIAL.md`](../OPERACAO-TRIAL.md).

Tiempo estimado: **30 minutos**. Necesitará:

- Un **servidor Linux** (VPS) con 2 vCPU, 4 GB de RAM y 40 GB de disco (Ubuntu 22.04 o 24.04). Sirve cualquier proveedor (Hetzner, DigitalOcean, Vultr, AWS Lightsail…). Para muchas casas y mucho volumen: 4 vCPU y 8 GB.
- Una **cuenta gratuita en Cloudflare** con su dominio (ej.: `sucasa.com`).
- Acceso al servidor por terminal (SSH).

El sistema queda así:

```
Jugador → plataforma de la casa ──eventos──┐
                                            ▼
Internet → Cloudflare (HTTPS, protección) → Tunnel → servidor: proxy → panel + API → Postgres / Redis
```

El **Cloudflare Tunnel** conecta su servidor a Cloudflare **sin abrir ningún puerto**. Obtiene dominio con HTTPS y protección contra ataques, gratis.

---

## Paso 1 — Instalar Docker en el servidor

Entre al servidor por SSH y ejecute:

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER
```

Salga y entre de nuevo al SSH para que el permiso tenga efecto.

## Paso 2 — Copiar el sistema al servidor

```bash
git clone <dirección-de-su-repositorio> crm
cd crm
```

(O envíe la carpeta del código por SFTP.)

## Paso 3 — Elegir cómo se accederá al panel

El panel **nunca** queda en HTTP abierto en internet. Elija un modo:

| Modo | Cuándo usarlo | Qué queda abierto en el servidor |
|---|---|---|
| **Cloudflare Tunnel** (recomendado) | Casi siempre | **Nada.** El servidor solo habla con Cloudflare; HTTPS, protección DDoS y firewall vienen gratis |
| **HTTPS directo** | Sin Cloudflare | Puertos 80 y 443. Certificado automático (Let's Encrypt); el puerto 80 solo redirige a HTTPS |
| **Local** | Solo pruebas | Nada en internet: el panel queda en `127.0.0.1:8080` y se accede por túnel SSH |

### Opción A — Cloudflare Tunnel (recomendada)

1. Entre a **dash.cloudflare.com** → **Zero Trust** → **Networks** → **Tunnels** → **Create a tunnel**.
2. Elija **Cloudflared**, póngale un nombre (ej.: `crm`) y avance.
3. En la pantalla de instalación, **copie solo el token** (el texto largo después de `--token`). No necesita ejecutar el comando que muestra Cloudflare.
4. En **Public Hostname**, agregue:
   - **Subdomain**: `crm` · **Domain**: `sucasa.com`
   - **Service**: `HTTP` · **URL**: `proxy:80`
5. Guarde e instale:

```bash
./infra/install.sh --tunnel --host crm.sucasa.com
# El instalador solicita el token sin mostrarlo. Para ejecuciones sin terminal, proporcione TUNNEL_TOKEN en el entorno.
```

Para que el token no quede en el historial del terminal, puede escribirlo sin mostrarlo y exportar solo el nombre de la variable:

```bash
read -r -s -p "Token de Cloudflare Tunnel: " TUNNEL_TOKEN; printf '\n'
export TUNNEL_TOKEN
./infra/install.sh --tunnel --host crm.sucasa.com
unset TUNNEL_TOKEN
```

### Opción B — HTTPS directo en su dominio

1. En su proveedor de DNS, apunte `crm.sucasa.com` (registro A) a la IP del servidor.
2. Abra los puertos 80 y 443 en el firewall del servidor.
3. Instale:

```bash
./infra/install.sh --domain crm.sucasa.com --email usted@sucasa.com
```

### Opción C — Local (solo para probar)

```bash
./infra/install.sh --local
# en su computadora:
ssh -L 8080:127.0.0.1:8080 usuario@ip-del-servidor
# y abra http://localhost:8080
```

## Paso 4 — Qué hace el instalador

1. Genera el archivo `.env` con todas las contraseñas y claves **aleatorias** (guarde una copia en un lugar seguro, fuera del servidor).
2. Registra el modo de acceso y limita los puertos a `127.0.0.1`, excepto en el modo HTTPS directo.
3. Construye y levanta todo: base de datos, colas, API, panel, proxy (y el Tunnel, si corresponde).
4. Ejecuta las migraciones de la base de datos.
5. Muestra la dirección del panel.

Para una instalación **solo de demostración** (reloj acelerado y datos de ejemplo — nunca con datos reales):

```bash
./infra/install.sh --local --demo
```

## Paso 5 — Primer acceso

1. Abra `https://crm.sucasa.com`.
2. Entre con el usuario administrador mostrado al final de la instalación y **cambie la contraseña**.
3. El **asistente de primera configuración** se abre solo y guía el resto: idioma, empresa y moneda base, primera casa (país, moneda, zona horaria), licencia (cargar el archivo o seguir en modo demostración), clave de API con la URL del webhook y el enlace al contrato, prueba de conexión en vivo, WhatsApp/BM y canales gratis (opcionales) e invitación del equipo. Puede cerrarlo y retomarlo después: el progreso queda guardado.
4. Entregue al desarrollador de la plataforma la clave, el secreto, la URL del webhook y la guía [`CONTRATO-DE-EVENTOS-V1.md`](../CONTRATO-DE-EVENTOS-V1.md).
5. Dudas sobre cualquier pantalla: botón **?** en la parte superior de la página o menú **Tutoriales**.

---

## Respaldo automático en Cloudflare R2 (recomendado)

El respaldo sale del servidor **cifrado con `age`** (cifrado autenticado). El servidor guarda solo la **clave pública**: puede cifrar, pero no puede leer los respaldos. La **clave privada** queda con usted, fuera del servidor.

1. En Cloudflare: **R2** → **Create bucket** (ej.: `crm-backups`).
2. En **Settings** del bucket, cree una **regla de ciclo de vida** para borrar objetos de más de 30 días (y, si está disponible, active el **bloqueo de objetos**). Así ni un intruso puede borrar los respaldos.
3. **R2** → **Manage R2 API Tokens** → cree un token de **solo escritura y lectura** en ese bucket (sin permiso de borrar). Anote el **Access Key ID**, el **Secret Access Key** y el **endpoint** (`https://<id-de-la-cuenta>.r2.cloudflarestorage.com`).
4. Genere el par de claves del respaldo:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup keygen
```

   Guarde las 3 líneas que aparecen (incluida `AGE-SECRET-KEY-...`) en un gestor de contraseñas, **fuera del servidor**. Sin ellas no hay restauración.

5. Edite el `.env`:

```
R2_BUCKET=crm-backups
R2_ENDPOINT=https://<id-de-la-cuenta>.r2.cloudflarestorage.com
R2_ACCESS_KEY_ID=...
R2_SECRET_ACCESS_KEY=...
BACKUP_AGE_RECIPIENT=age1...   (la clave PÚBLICA)
```

6. Ejecute `./infra/install.sh` de nuevo: activa el respaldo solo (todos los días a las 3:00 UTC).

**Pruebe la restauración una vez al mes** (sin tocar los datos):

```bash
# ponga la clave PRIVADA en infra/backup/keys/age.key, ejecute y BORRE el archivo después
docker compose -f infra/docker-compose.yml --env-file .env --profile backup run --rm backup verify
rm infra/backup/keys/age.key
```

Otros comandos: `once` (respaldo ahora) y `list` (lista los respaldos). Para restaurar, use un servicio temporal con el rol `crm_owner`, separado del servicio diario de solo lectura:

```bash
docker compose -f infra/docker-compose.yml --env-file .env --profile backup-restore run --build --rm backup-restore restore crm/AAAA-MM-DDTHHMMSSZ.dump.age
```

La restauración reemplaza los objetos correspondientes de la base de datos y requiere la clave privada en `infra/backup/keys/age.key`. Mantenga detenida la aplicación y confirme el nombre del archivo antes de ejecutarla.

---

## Comandos del día a día

```bash
# Ver si todo está en pie
docker compose -f infra/docker-compose.yml --env-file .env ps

# Ver los registros de la API
docker compose -f infra/docker-compose.yml --env-file .env logs -f api

# Actualizar a una versión nueva (respaldo automático, migración, verificación y reversión si falla)
./infra/update.sh paquete.tar.gz        # o: ./infra/update.sh --git   (guía: docs/es/ACTUALIZACION.md)

# Detener todo (los datos quedan guardados)
docker compose -f infra/docker-compose.yml --env-file .env down
```

## Mucho volumen

Para separar el procesamiento de las colas de la API (un contenedor `worker` dedicado):

```bash
./infra/install.sh --scale
```

Esto registra `SCALE=1` y `RUN_WORKERS=0` en el `.env` (la API pasa a atender solo el panel y los webhooks) y levanta el perfil `scale`.

## Demostración con el simulador

**Solo para demostración, nunca con datos reales.** El modo demostración acelera el reloj del sistema (estándar: 1 día por minuto), para que las tarjetas se enfríen en vivo frente al cliente.

```bash
./infra/install.sh --demo
```

Esto registra `DEMO_MODE=1` y `DEMO_CLOCK_SPEED=1440` en el `.env`, crea la cuenta de demostración y activa el perfil `demo`. Cree una clave de API para una casa de prueba, ponga `SIM_BRAND_KEY` y `SIM_SECRET` en el `.env` y ejecute:

```bash
# 300 jugadores con 60 días de historial
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --players 300 --seed-days 60

# En vivo: nuevos registros y depósitos llegando, siguiendo el reloj acelerado, por 30 minutos
docker compose -f infra/docker-compose.yml --env-file .env --profile demo run --rm simulator --live --players 120 --duration 1800
```

El simulador lee el "ahora" del sistema en `/api/v1/clock`, así que las fechas de los eventos acompañan el reloj acelerado.

Para volver a lo normal: `DEMO_MODE=0` en el `.env` y `./infra/install.sh`.

## Seguridad — lo que ya viene configurado

- El panel y el webhook **nunca** quedan en HTTP abierto en internet: con Tunnel no se publica nada; con HTTPS directo, el puerto 80 solo redirige.
- Encabezados de seguridad en el proxy (HSTS, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`).
- Postgres y Redis **no quedan expuestos** (red interna sin salida a internet).
- Tres roles en la base de datos: el **superusuario** solo lo usa el propio Postgres al crear; el **dueño de las tablas** (`crm_owner`, sin superpoderes) solo lo usa la migración; la **API y el worker** usan `crm_app`, sujeto al aislamiento entre casas (Row-Level Security). La API nunca recibe la contraseña del dueño ni la del superusuario.
- Todas las contraseñas y claves se generan aleatoriamente; el `.env` queda con permiso solo para el dueño del archivo.
- Los contenedores corren sin `root`.
- Respaldo cifrado con clave pública; la clave privada queda fuera del servidor.

**Instalaciones hechas antes de esta versión**: la base creada antes tiene a `crm_owner` como superusuario. Para separar: haga un respaldo, detenga todo, renombre el volumen de Postgres, ejecute `./infra/install.sh` (crea la base del modo nuevo) y restaure el respaldo.

## Anexo — variables de entorno

La lista completa de variables (variable → servicio → para qué sirve) está en la versión en portugués: [`../INSTALACAO.md`](../INSTALACAO.md#anexo--variáveis-de-ambiente-variável--serviço--para-que-serve). Cada servicio recibe solo lo que su código lee. Después de cambiar el compose, el `.env.example` o el código, ejecute `node scripts/check-env.mjs` (falla si algo queda desalineado).

---

## Instalación guiada por sistema operativo

`infra/install.sh` pregunta el modo de acceso (Cloudflare Tunnel, HTTPS directo o local para pruebas), dominio/hostname, idioma y correo del administrador. Antes de iniciar comprueba CPU, memoria, espacio libre, Docker, Compose v2, OpenSSL y conflictos de puertos. Mínimo: 2 vCPU, 4 GB de RAM y 40 GB libres. La primera ejecución crea el administrador; la contraseña inicial aparece una sola vez en el terminal y debe cambiarse al iniciar sesión. Las repeticiones conservan secretos y cuentas existentes.

Use el paquete fuente entregado al cliente (o la URL Git autorizada). Ejecute el instalador desde la raíz del paquete. Ejemplo sin interacción: `./infra/install.sh --local --lang es --admin-email admin@example.com` (local solo para pruebas). En producción use `./infra/install.sh --tunnel --host crm.example.com` (proporcione `TUNNEL_TOKEN` en el entorno) o `--domain crm.example.com --email it@example.com`. Nunca pase el token como argumento de línea de comandos.

### Ubuntu Server 22.04/24.04 y Debian 12

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl git openssl
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker "$USER"
# salga y vuelva a conectarse por SSH; extraiga el paquete y entre en su carpeta
cd crm
./infra/install.sh --lang es --admin-email admin@example.com
```

Elija Tunnel para no abrir puertos, o HTTPS directo después de apuntar el DNS y permitir TCP 80/443. Pantalla esperada: `Preflight: 2 vCPU · 4 GB RAM · 40 GB libres`, Docker y Compose v2 encontrados, sistema activo y URL final. Errores: `permission denied ... /var/run/docker.sock` → vuelva a conectarse tras `usermod`; `docker: 'compose' is not a docker command` → instale/actualice Docker Engine y el plugin Compose v2; `port 80/443 is already in use` → elija Tunnel o libere el puerto; falta de 4 GB de RAM → amplíe la VPS.

### Rocky Linux 9 y AlmaLinux 9

```bash
sudo dnf install -y dnf-plugins-core curl git openssl
sudo dnf config-manager --add-repo https://download.docker.com/linux/rhel/docker-ce.repo
sudo dnf install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# vuelva a conectarse por SSH, extraiga el paquete y entre en él
cd crm
./infra/install.sh --lang es --admin-email admin@example.com
```

En el firewall del proveedor/servidor permita SSH y, para HTTPS directo, TCP 80/443. Pantalla esperada: preflight aprobado y `Pronto!`. Errores: `No match for argument: docker-ce` → verifique el repositorio RHEL y ejecute `sudo dnf makecache`; `Unit docker.service not found` → instale `docker-ce` y `containerd.io`; `permission denied` → vuelva a conectarse tras `usermod` o use una cuenta del grupo Docker.

### Amazon Linux 2023

```bash
sudo dnf update -y
sudo dnf install -y docker git openssl
sudo systemctl enable --now docker
sudo usermod -aG docker "$USER"
# vuelva a conectarse por SSH, extraiga el paquete y entre en él
cd crm
./infra/install.sh --lang es --admin-email admin@example.com
```

En el Security Group restrinja SSH a la IP técnica. Para HTTPS directo, permita TCP 80/443; Tunnel no necesita puertos entrantes publicados. Errores: `docker: command not found` → `sudo dnf install -y docker`; `permission denied` → vuelva a entrar por SSH tras `usermod`; falta `docker compose` → actualice Docker para Amazon Linux 2023 y verifique `docker compose version`.

### 宝塔面板 (aaPanel / BT Panel)

La opción recomendada mantiene Nginx de aaPanel activo y usa Tunnel para evitar conflictos en 80/443. En el panel abra **App Store → Docker Manager**, instale/active Docker Engine y confirme `docker compose version` en SSH como root. Extraiga el paquete en `/opt/crm` y ejecute:

```bash
cd /opt/crm
chmod +x infra/install.sh scripts/doctor.sh
./infra/install.sh --lang es --admin-email admin@example.com
```

Elija Cloudflare Tunnel, cree un hostname público y diríjalo a `HTTP proxy:80` en el servicio Compose `cloudflared`. No configure un proxy inverso de aaPanel en los puertos 80/443 del CRM ni detenga Nginx del panel. Errores: `address already in use` → elija Tunnel; Compose v2 no disponible → actualice Docker Manager; el hostname del Tunnel devuelve 502 → compruebe que el Tunnel esté activo y el destino sea `proxy:80`.

### Windows 11 con WSL2 y Docker Desktop

En PowerShell como administrador:

```powershell
wsl --install -d Ubuntu-24.04
```

Reinicie si se solicita, termine de crear el usuario Ubuntu e instale Docker Desktop. En **Settings → Resources → WSL Integration**, active Ubuntu-24.04. Abra Ubuntu (WSL), coloque/extraiga el paquete en el filesystem Linux (por ejemplo `~/crm`) y ejecute en Linux, no en PowerShell:

```bash
cd ~/crm
./infra/install.sh --local --lang es --admin-email admin@example.com
./scripts/doctor.sh
```

Abra `http://localhost:8080` en Windows. Es solo para pruebas; no use datos reales. `docker: command not found` → active WSL Integration y reinicie Docker Desktop; `Cannot connect to the Docker daemon` → abra Docker Desktop y espere a que esté listo; falla `wsl --install` → actualice Windows y active Virtual Machine Platform.

### Windows Server 2022 con WSL2

Docker Desktop no está oficialmente soportado en Windows Server. Instale Ubuntu en WSL2 e instale Docker Engine **dentro de esa distribución**. En PowerShell elevado, habilite WSL2 según la política de la empresa e instale Ubuntu. En Ubuntu WSL:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl openssl
curl -fsSL https://get.docker.com | sudo sh
sudo service docker start
sudo usermod -aG docker "$USER"
# cierre y vuelva a abrir Ubuntu WSL; extraiga el paquete en ~/crm
cd ~/crm
./infra/install.sh --local --lang es --admin-email admin@example.com
./scripts/doctor.sh
```

Abra `http://localhost:8080` en Windows; es un entorno de pruebas. `wsl --status` no muestra la versión 2 → establezca WSL2 como predeterminado y convierta la distribución; daemon no disponible → ejecute `sudo service docker start` en WSL; falta Compose → actualice Docker Engine con el script oficial. Para producción, prefiera Linux Server compatible.

### macOS (solo pruebas)

Instale y abra Docker Desktop para Mac, espere **Engine running** y extraiga el paquete localmente. En Terminal:

```bash
cd crm
./infra/install.sh --local --lang es --admin-email admin@example.com
./scripts/doctor.sh
```

Abra `http://localhost:8080`. macOS es para evaluación local, no para producción. `Cannot connect to Docker daemon` → abra Docker Desktop; `no space left on device` → libere al menos 40 GB y elimine imágenes sin uso; `port is already allocated` → cierre el proceso que usa 8080 y repita.

### Diagnóstico posterior a la instalación

En Linux, macOS y WSL2 ejecute `./scripts/doctor.sh`; en PowerShell, `./scripts/doctor.ps1` desde la carpeta del paquete. Ejemplo:

```text
PASS  PostgreSQL acepta conexiones
PASS  Redis responde PONG
PASS  API y proxy responden al health check
PASS  El endpoint de eventos recibió el probe y validó la solicitud
PASS  HTTPS válido y servicio público accesible
Resumen: recuento de PASS / AVISO / FALLO
Informe sin secretos: /tmp/crm-doctor-....txt
```

El probe de evento sin firma debe rechazarse (401/403); eso confirma que se alcanzó el endpoint y que valida la protección. Para comprobar un evento de prueba real, siga [`CONTRATO-DE-EVENTOS-V1.md`](../CONTRATO-DE-EVENTOS-V1.md) y use Integraciones → validar integración. El informe excluye `.env`, contraseñas, tokens y claves; envíe solo el informe a soporte. Si falla PostgreSQL o Redis, revise `docker compose -f infra/docker-compose.yml --env-file .env ps` y los registros del servicio. Si falla HTTPS, revise DNS, Tunnel/certificado y firewall. Si la licencia no está activa, cárguela en **Configuración → Licencia**.

Tutoriales: `install-ubuntu`, `install-baota`, `install-windows`, `install-cloud`, `connect-platform` y `update-and-backup` en **Tutoriales** (los vídeos y subtítulos se publican por separado; los guiones ya están disponibles).

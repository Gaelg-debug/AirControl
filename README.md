
# AirControl

**Control gestual de una computadora mediante una cámara móvil.**

AirControl es un proyecto de servicio web que permite controlar una computadora con Windows mediante movimientos y gestos de las manos detectados por la cámara de un teléfono inteligente.

El sistema utiliza visión artificial para reconocer las manos y transmitir comandos desde el dispositivo móvil hacia una computadora mediante una conexión de red.

## Características

- Detección de hasta dos manos mediante MediaPipe.
- Procesamiento de imagen en el navegador del teléfono.
- Uso de Web Workers para separar el procesamiento de visión artificial de la interfaz.
- Comunicación cliente-servidor mediante REST y WebSocket.
- Autenticación mediante token.
- Control del cursor y acciones del escritorio de Windows.
- Interfaz web accesible desde dispositivos móviles.
- Conexión HTTPS para permitir el acceso seguro a la cámara.

## Tecnologías utilizadas

### Backend
- Python
- FastAPI
- Uvicorn
- Pydantic
- PyAutoGUI
- WebSocket

### Frontend
- HTML
- CSS
- JavaScript
- MediaPipe Tasks Vision
- Web Workers
- WebSocket API

## Arquitectura

AirControl utiliza una arquitectura cliente-servidor.

1. El teléfono accede a la aplicación web mediante un navegador.
2. La cámara captura los movimientos de las manos.
3. MediaPipe procesa las imágenes localmente en el navegador.
4. JavaScript interpreta los gestos detectados.
5. Los comandos se envían al servidor mediante WebSocket.
6. FastAPI recibe y valida las solicitudes.
7. El controlador de escritorio ejecuta las acciones en Windows mediante PyAutoGUI.

El vídeo de la cámara se procesa localmente y no se transmite al servidor en la arquitectura prevista.

## Requisitos

- Windows 10 o Windows 11.
- Python 3.12 o una versión compatible con las dependencias del proyecto.
- Git.
- Un teléfono Android o iPhone con navegador compatible.
- Ambos dispositivos conectados a la misma red Wi-Fi para las pruebas locales.
- mkcert para generar certificados HTTPS locales.

## Instalación

### 1. Clonar el repositorio

```bash
git clone URL_DEL_REPOSITORIO
cd Proyecto_TEC
```

### 2. Crear un entorno virtual

```powershell
python -m venv .venv
```

Activarlo en PowerShell:

```powershell
.\.venv\Scripts\Activate.ps1
```

### 3. Instalar dependencias

```powershell
python -m pip install -r requirements.txt
```

### 4. Configurar variables de entorno

Crear una copia de `.env.example` llamada `.env`.

En PowerShell:

```powershell
Copy-Item .env.example .env
```

Editar `.env` y establecer un token privado:

```dotenv
AIRCONTROL_TOKEN=TU_TOKEN_PRIVADO
HOST=0.0.0.0
PORT=8000
```

No compartir ni publicar el archivo `.env`.

## Configuración HTTPS

El acceso a la cámara desde un dispositivo móvil requiere un contexto seguro.

Para las pruebas en la red local se pueden utilizar certificados generados con mkcert.

Instalar mkcert y configurar su autoridad certificadora local:

```powershell
mkcert -install
```

Generar un certificado para la dirección IP local de la computadora:

```powershell
mkcert -cert-file certs/aircontrol.pem -key-file certs/aircontrol-key.pem IP_DE_TU_COMPUTADORA
```

Sustituir `IP_DE_TU_COMPUTADORA` por la dirección IP LAN del equipo que ejecuta el servidor.

El certificado de la autoridad certificadora deberá configurarse como confiable en el dispositivo móvil.

Los certificados y las claves privadas no deben publicarse en GitHub.

## Ejecución

Desde la raíz del proyecto, con el entorno virtual activado:

```powershell
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000 --ssl-certfile certs/aircontrol.pem --ssl-keyfile certs/aircontrol-key.pem
```

Abrir desde la computadora:

```text
https://localhost:8000/
```

Desde el teléfono, utilizar la IP local de la computadora:

```text
https://IP_DE_TU_COMPUTADORA:8000/
```

La computadora y el teléfono deben estar conectados a la misma red Wi-Fi durante las pruebas locales.

## Endpoints

| Método | Endpoint | Descripción |
|---|---|---|
| GET | `/health` | Comprobar disponibilidad del servicio. |
| POST | `/api/v1/session/start` | Iniciar una sesión. |
| POST | `/api/v1/session/stop` | Detener una sesión. |
| GET | `/api/v1/session/status` | Consultar el estado de la sesión. |
| WebSocket | `/ws/control` | Comunicación para comandos de control. |

La autenticación de las solicitudes protegidas utiliza un token.

La documentación interactiva de FastAPI está disponible en:

```text
https://IP_DE_TU_COMPUTADORA:8000/docs
```

## Seguridad

- No publicar `.env`.
- No publicar certificados ni claves privadas.
- Utilizar un token privado y diferente para cada instalación.
- No exponer el servidor a Internet sin implementar medidas adicionales de seguridad.
- Limitar el acceso a la red y al equipo que se desea controlar.

## Estado del proyecto

AirControl se encuentra en desarrollo.

Las funciones, modos de control y compatibilidad con dispositivos pueden evolucionar conforme se realicen pruebas y mejoras.

## Licencia

Pendiente de definir.

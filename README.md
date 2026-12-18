# AirControl

**Control gestual de una computadora Windows mediante la cámara de un dispositivo móvil.**

AirControl es un proyecto que permite controlar una computadora mediante movimientos y gestos de las manos detectados por la cámara de un teléfono inteligente.

Utiliza visión artificial para reconocer las manos y transmitir comandos desde el navegador móvil hacia un servidor local mediante REST y WebSocket.

El procesamiento de imágenes se realiza en el navegador del teléfono. El servidor recibe únicamente los datos de los gestos y las coordenadas necesarias para ejecutar las acciones.

## Características

- Detección de hasta dos manos mediante MediaPipe.
- Procesamiento de imágenes en el navegador del teléfono.
- Uso de Web Workers para ejecutar el reconocimiento en segundo plano.
- Comunicación cliente-servidor mediante REST y WebSocket.
- Autenticación mediante token.
- Control del cursor y acciones del escritorio de Windows.
- Joystick virtual de ocho direcciones.
- Control de un videojuego 2D específico: Celeste.
- Calibración del joystick desde la posición natural de la mano.
- Liberación automática de teclas cuando se pierde el seguimiento.
- Interfaz web adaptable a dispositivos móviles.

## Tecnologías utilizadas

### Backend

- Python
- FastAPI
- Uvicorn
- Pydantic
- PyAutoGUI
- WebSockets

### Frontend

- HTML
- CSS
- JavaScript
- MediaPipe Tasks Vision
- Web Workers
- WebSocket API

### Pruebas

- Pytest
- Pytest Asyncio

## Arquitectura

AirControl utiliza una arquitectura cliente-servidor.

1. El teléfono accede a la aplicación web mediante un navegador.
2. La cámara captura los movimientos de las manos.
3. MediaPipe procesa las imágenes localmente.
4. JavaScript identifica los gestos y obtiene las coordenadas.
5. El cliente envía los comandos mediante WebSocket.
6. FastAPI recibe y valida los mensajes.
7. El controlador correspondiente ejecuta las acciones en Windows mediante PyAutoGUI.

El vídeo de la cámara no se transmite al servidor.

### Estructura principal

```text
AirControl/
├── app/
│   ├── controllers/
│   │   ├── desktop_controller.py
│   │   └── game_controller.py
│   ├── routes/
│   │   ├── sessions.py
│   │   └── websocket.py
│   ├── services/
│   │   ├── controller_manager.py
│   │   └── session_manager.py
│   ├── static/
│   │   ├── app.js
│   │   ├── hand_worker.js
│   │   ├── index.html
│   │   └── style.css
│   ├── config.py
│   ├── main.py
│   ├── schemas.py
│   └── security.py
├── tests/
├── certs/
├── .env.example
├── .gitignore
├── pytest.ini
├── README.md
└── requirements.txt
```

Los certificados y archivos de configuración privados no se incluyen en el repositorio.

## Modos de control

AirControl dispone de dos modos de funcionamiento.

### 1. Control de escritorio

Permite controlar el cursor y ejecutar acciones del escritorio de Windows.

| Mano | Gesto | Acción |
|---|---|---|
| Derecha | Índice extendido | Mover el cursor. |
| Izquierda | Pinza | Mantener el clic izquierdo y arrastrar. |
| Izquierda | Puño | Ejecutar un clic derecho. |
| Izquierda | Palma abierta | Desplazamiento vertical. |
| Izquierda | Neutral | Liberar el clic y no ejecutar una acción. |

### 2. Videojuegos 2D: Celeste

Este modo utiliza un controlador dedicado para el videojuego Celeste.

El movimiento se controla mediante un joystick virtual de ocho direcciones.

**Mano derecha: movimiento**

| Dirección de la mano | Acción |
|---|---|
| Arriba | Arriba |
| Abajo | Abajo |
| Izquierda | Izquierda |
| Derecha | Derecha |
| Arriba-izquierda | Diagonal superior izquierda |
| Arriba-derecha | Diagonal superior derecha |
| Abajo-izquierda | Diagonal inferior izquierda |
| Abajo-derecha | Diagonal inferior derecha |

El joystick utiliza el centro de la palma como referencia y cuenta con calibración para establecer la posición neutral.

**Mano izquierda: acciones**

| Gesto | Acción en Celeste | Tecla predeterminada |
|---|---|---|
| Puño | Saltar | C |
| Palma abierta | Dash | X |
| Pinza | Agarrarse / escalar | Z |
| Neutral | Liberar la acción | — |

El dash se envía como una pulsación breve y única por activación del gesto.

La implementación de este modo se encuentra en fase de pruebas y calibración. La precisión del reconocimiento puede depender de la iluminación, la posición de las manos y el rendimiento del dispositivo móvil.

## Requisitos

- Windows 10 u 11.
- Python 3.14.7 (versión utilizada durante las pruebas del proyecto).
- Git.
- Un teléfono Android o iPhone con navegador compatible con Web Workers y acceso a cámara.
- Conexión Wi-Fi local para comunicar los dispositivos.
- mkcert para generar certificados HTTPS.
- Conexión a Internet para cargar los recursos de MediaPipe desde sus servidores CDN y Google Cloud Storage.
- Celeste instalado en Windows para utilizar el modo de videojuegos 2D.

Los dispositivos deben encontrarse en la misma red local para las pruebas habituales.

## Instalación

### 1. Clonar el repositorio

Abre PowerShell y ejecuta:

```powershell
git clone https://github.com/Gaelg-debug/AirControl.git
cd AirControl
```

### 2. Crear el entorno virtual

Se recomienda utilizar la versión de Python con la que se realizaron las pruebas.

```powershell
py -3.14 -m venv .venv
```

Activar el entorno virtual:

```powershell
.\.venv\Scripts\Activate.ps1
```

Si PowerShell bloquea la ejecución del script de activación, puedes permitirla únicamente durante la sesión actual:

```powershell
Set-ExecutionPolicy -Scope Process -ExecutionPolicy Bypass
.\.venv\Scripts\Activate.ps1
```

### 3. Instalar dependencias

```powershell
python -m pip install --upgrade pip
python -m pip install -r requirements.txt
```

### 4. Configurar el token de autenticación

Crear el archivo `.env` a partir del ejemplo:

```powershell
Copy-Item .env.example .env
```

Generar un token aleatorio:

```powershell
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Copiar el valor generado y sustituir el contenido de `AIRCONTROL_TOKEN` en `.env`.

Ejemplo:

```dotenv
AIRCONTROL_TOKEN=TU_TOKEN_ALEATORIO_PRIVADO
HOST=0.0.0.0
PORT=8000
```

El token debe tener al menos 32 caracteres.

**No publicar ni compartir el archivo `.env`. Cada instalación debe utilizar su propio token.**

## Configuración HTTPS

El acceso a la cámara desde un teléfono requiere que la aplicación se ejecute en un contexto seguro.

Para las pruebas en una red local se utilizan certificados generados con mkcert.

### 1. Instalar mkcert

Instala mkcert mediante un método confiable para Windows y comprueba que está disponible:

```powershell
mkcert -version
```

### 2. Instalar la autoridad certificadora local

```powershell
mkcert -install
```

Este procedimiento instala la autoridad certificadora local en el equipo Windows.

### 3. Obtener la dirección IP de la computadora

```powershell
ipconfig
```

Busca la dirección IPv4 del adaptador Wi-Fi.

Ejemplo:

```text
192.168.1.100
```

La dirección puede ser diferente en cada instalación.

### 4. Generar los certificados

Crear la carpeta de certificados:

```powershell
New-Item -ItemType Directory -Force certs
```

Generar el certificado incluyendo localhost y la IP local:

```powershell
mkcert -cert-file certs/aircontrol.pem -key-file certs/aircontrol-key.pem localhost 127.0.0.1 IP_DE_TU_COMPUTADORA
```

Sustituir `IP_DE_TU_COMPUTADORA` por la dirección IPv4 obtenida anteriormente.

Los certificados generados son propios de cada computadora. No se deben compartir los archivos de claves privadas.

### 5. Confiar en el certificado desde el teléfono

El dispositivo móvil debe confiar en la autoridad certificadora raíz utilizada para generar el certificado.

Para consultar su ubicación en Windows:

```powershell
mkcert -CAROOT
```

En la carpeta indicada se encuentra el certificado público `rootCA.pem`.

Instala ese certificado público en el dispositivo móvil y habilita la confianza completa del certificado cuando el sistema operativo lo solicite.

En iPhone, después de instalar el perfil, se debe revisar:

**Configuración → General → Información → Ajustes de confianza de los certificados.**

Activa la confianza completa para la autoridad certificadora correspondiente.

**Nunca transfieras ni compartas `rootCA-key.pem`.** Este archivo contiene la clave privada de la autoridad certificadora.

## Ejecución

Desde la raíz del proyecto y con el entorno virtual activado:

```powershell
python -m uvicorn app.main:app --host 0.0.0.0 --port 8000 --ssl-certfile certs/aircontrol.pem --ssl-keyfile certs/aircontrol-key.pem
```

Cuando Uvicorn indique que la aplicación terminó de iniciar, el servidor estará disponible.

### Acceso desde Windows

```text
https://localhost:8000/
```

### Acceso desde el teléfono

```text
https://IP_DE_TU_COMPUTADORA:8000/
```

Sustituye la IP por la dirección local real del equipo.

Si Windows Firewall solicita autorización, permite el acceso en redes privadas de confianza.

## Uso de AirControl

1. Inicia el servidor en Windows.
2. Abre la dirección local de AirControl desde el teléfono.
3. Introduce el token configurado en `.env`.
4. Pulsa **Conectar con Windows**.
5. Espera la confirmación de autenticación.
6. Selecciona el modo de control deseado.
7. Inicia la sesión de control.
8. Activa la cámara y concede los permisos necesarios.
9. Utiliza los gestos correspondientes al modo seleccionado.
10. Al terminar, pulsa **Detener sesión de control** y después **Desconectar**.

### Calibración del joystick de Celeste

Al comenzar una sesión GAME:

1. Mantén la mano derecha dentro del campo de visión de la cámara.
2. Extiende el dedo índice.
3. Coloca la palma en una posición cómoda.
4. Mantén la mano estable durante la calibración.
5. Espera el mensaje de confirmación.
6. Desplaza la mano para controlar las direcciones.

La calibración establece el centro neutral del joystick y adapta la detección a la posición de la mano.

## Endpoints

| Método | Endpoint | Descripción |
|---|---|---|
| GET | `/health` | Comprobar disponibilidad del servicio. |
| POST | `/api/v1/session/start` | Iniciar una sesión de control. |
| POST | `/api/v1/session/stop` | Detener la sesión de control. |
| GET | `/api/v1/session/status` | Consultar el estado de la sesión. |
| WebSocket | `/ws/control` | Recibir los comandos de control. |

Las operaciones protegidas utilizan un token de autenticación.

### Documentación interactiva

FastAPI genera una interfaz para consultar y probar los endpoints:

```text
https://IP_DE_TU_COMPUTADORA:8000/docs
```

Esta dirección permite revisar los esquemas y enviar solicitudes de prueba. No sustituye la interfaz web de AirControl.

## Pruebas

Las pruebas automatizadas se ejecutan con Pytest.

Para ejecutar las pruebas unitarias:

```powershell
python -m pytest tests/test_game_controller.py tests/test_session_manager.py tests/test_gesture_schema.py tests/test_desktop_controller_dispatch.py -v
```

La prueba WebSocket requiere que el servidor AirControl esté iniciado y disponible en la dirección configurada por las pruebas.

Con el servidor activo, ejecutar la suite completa:

```powershell
python -m pytest tests -v
```

## Seguridad y recomendaciones

- No publicar `.env`.
- No publicar certificados ni claves privadas.
- Utilizar un token distinto para cada instalación.
- No compartir `rootCA-key.pem`.
- Mantener el servidor en una red privada de confianza.
- No exponer el servidor directamente a Internet.
- Ejecutar AirControl sin privilegios de administrador, salvo que exista una necesidad justificada.
- Tener en cuenta que Windows puede limitar el control de aplicaciones ejecutadas con privilegios elevados.
- Mantener Celeste como ventana activa al utilizar el modo GAME.

El control gestual depende del reconocimiento visual, por lo que una iluminación adecuada y una posición estable de la cámara mejoran la experiencia.

## Estado del proyecto

AirControl es un proyecto en desarrollo.

El modo de escritorio cuenta con control gestual bilateral. El modo Celeste dispone de un joystick virtual de ocho direcciones y acciones de salto, dash y agarre, actualmente en etapa de validación y calibración.

Las funciones y la compatibilidad pueden evolucionar conforme se realicen nuevas pruebas.

## Licencia

Pendiente de definir.

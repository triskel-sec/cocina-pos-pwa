# 📲 Guía de Instalación — Mi Cocina POS (PWA Offline + Google Sheets)

Esta versión funciona **100% gratis**, se instala como una **app real en celular y computadora** (sin la barra gris de Google Apps Script), **abre y trabaja sin internet**, y sincroniza automáticamente todo con tu hoja de **Google Sheets** en cuanto regresa la señal.

---

## 📁 Estructura del proyecto

- `backend/` → Código que va dentro de **Google Sheets → Extensiones → Apps Script**:
  - `Code.gs` (API JSON con sincronización offline e idempotencia para evitar duplicados)
  - `appsscript.json`
- `pwa/` → Carpeta lista para arrastrar y publicar en **Netlify Drop** o **GitHub Pages**:
  - `index.html`, `styles.css`, `app.js`, `manifest.json`, `sw.js`, `icon-192.png`, `icon-512.png`, `icon.svg`

---

## Paso 1: Configurar tu base de datos y API en Google Sheets (3 minutos)

1. Crea una hoja nueva en [Google Sheets](https://sheets.new) y ponle de nombre **`Control Cocina Económica`**.
2. Entra a **Extensiones → Apps Script**.
3. Borra el código que aparece en `Código.gs` y pega todo el contenido de **`backend/Code.gs`**.
4. Guarda (`Ctrl + S`).
5. Regresa a tu Google Sheet, **recarga la página (F5)** y entra al menú nuevo **`🍽️ Cocina POS → ⚙️ Inicializar / Reparar hojas y datos de ejemplo`**.
   - Autoriza los permisos la primera vez (*Configuración avanzada → Ir al proyecto → Permitir*).
   - *(Opcional)* En la hoja `Configuracion`, en la fila `CLAVE_API`, puedes escribir una contraseña corta (ej. `cocina2026`) si quieres proteger el acceso a tu API.
6. Vuelve a **Apps Script** y haz clic arriba a la derecha en **Implementar → Nueva implementación**:
   - Tipo (engrane): **Aplicación web**
   - **Ejecutar como:** `Yo (tu cuenta)`
   - **Quién tiene acceso:** `Cualquier persona` *(requerido para que la PWA en Netlify/GitHub Pages pueda conectarse)*.
7. Haz clic en **Implementar** y **copia la URL** que termina en **`/exec`**.

---

## Paso 2: Publicar la app PWA gratis (elige Netlify o GitHub Pages)

### Opción A — Netlify Drop (la más rápida, 30 segundos)
1. Abre [https://app.netlify.com/drop](https://app.netlify.com/drop) (crea cuenta gratuita si quieres que el enlace sea permanente y editable).
2. **Arrastra toda la carpeta `pwa`** dentro de la ventana del navegador.
3. En segundos Netlify te dará tu enlace HTTPS (ej. `https://mi-cocina-pos.netlify.app`).

### Opción B — GitHub Pages
1. Crea un repositorio en GitHub y sube los archivos que están **dentro de `pwa/`** a la raíz del repositorio (o a la carpeta `docs/`).
2. Ve a **Settings → Pages**, elige la rama `main` y guarda.
3. En 1 minuto tendrás tu enlace `https://tu-usuario.github.io/tu-repo/`.

---

## Paso 3: Conectar y ponerla en el celular de la señora

1. Abre tu enlace de Netlify/GitHub Pages en tu computadora.
2. En la ventana **"🔗 Conectar con tu Google Sheets"**, pega la **URL `/exec`** de Apps Script (y la `CLAVE_API` si pusiste una) y haz clic en **✅ Conectar y sincronizar**.
3. **Truco para el celular de la señora (sin que ella teclee nada):**
   - Entra a **⚙️ Ajustes** → toca **🔗 Copiar enlace para instalar en el celular**.
   - Mándale ese enlace por WhatsApp.
   - Cuando ella lo abra en Chrome (Android) o Safari (iPhone), la app **se conectará sola** a Google Sheets y borrará el parámetro de la barra por seguridad.
4. **Instalar como aplicación:**
   - **Android / PC (Chrome o Edge):** Toca el botón azul **Instalar app** que aparece arriba (o menú `⋮ → Instalar aplicación`).
   - **iPhone / iPad (Safari):** Botón **Compartir → Agregar a pantalla de inicio**.

---

## 📡 Cómo funciona el Modo Sin Internet (Offline)

1. Una vez abierta e instalada la PWA al menos una vez con internet, todos los archivos de la app, el catálogo de clientes, el menú y las cuentas abiertas quedan guardados en el dispositivo.
2. **Haz la prueba:** activa el **Modo Avión** en el teléfono, cierra la app por completo y vuelve a abrirla desde su ícono:
   - Abrirá al instante mostrando arriba **📡 Sin internet**.
   - La señora puede **anotar comidas**, **agregar clientes nuevos**, **consultar estados de cuenta** y **registrar abonos o liquidaciones al 100%** normalmente.
   - Cada movimiento nuevo se muestra con una etiqueta **`⏳ Por subir`**.
3. En cuanto el teléfono o la computadora recupere Wi-Fi o datos móviles, el sistema **sube automáticamente toda la cola a Google Sheets** en orden y sin duplicar nada (cada operación lleva un `txId` único de seguridad).

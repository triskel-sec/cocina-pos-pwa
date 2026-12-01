# 🍲 Cocina POS — Punto de Venta a Crédito Offline-First (PWA + Google Sheets)

Sistema de **Punto de Venta a Crédito** diseñado para cocinas económicas en parques industriales, con interfaz de alto contraste y botones grandes pensada para uso diario sencillo en **celular y computadora**, **funciona sin internet (PWA Offline-First)** y sincroniza automáticamente con **Google Sheets** + cobros quincenales por **WhatsApp**.

🔗 **Demo en vivo (Modo Prueba Local):** https://triskel-sec.github.io/cocina-pos-pwa/

---

## 🎯 Problema de negocio que resuelve
Muchas cocinas económicas en parques industriales llevan cuentas fiadas quincenales en libretas de papel, perdiendo horas cada quincena sumando consumos a mano y sufriendo pérdidas por errores de cálculo o cuentas olvidadas.

**Cocina POS** digitaliza el proceso con **\$0 en servidores mensuales**:
- Registro de consumos en 3 toques (Persona → Platillos → Guardar).
- **Control estricto de ciclos de cuenta cerrada al 100%:** los abonos parciales descuentan saldo sin cerrar el ciclo; solo al liquidar el 100% se archiva el cierre y el próximo estado de cuenta arranca limpio.
- **Cobro quincenal automatizado por WhatsApp:** genera el detalle día por día desde el último cierre al 100%, controla a quién ya se le envió hoy y soporta envío masivo opcional vía Webhook (Evolution API / n8n / Make).
- **100% Offline-First:** instala como app nativa (Service Worker + `localStorage`), permite anotar comidas y clientes incluso en Modo Avión y sincroniza automáticamente al recuperar conexión.

---

## 🏗️ Arquitectura

```text
[Celular / PC (PWA Offline)]
   ├── Service Worker (sw.js) → Carga instantánea sin internet
   ├── Cola local FIFO + caché → Replay determinístico de saldos
   └── Sync HTTPS (text/plain CORS-safe)
            ↓
[Google Apps Script API (backend/Code.gs)]
   ├── LockService → Protección contra concurrencia
   ├── Idempotencia por txId → Cero cargos duplicados ante cortes de red
   └── Base de datos en Google Sheets (Clientes, Productos, Movimientos, Cierres, Configuracion)
```

---

## 🔒 Seguridad y buenas prácticas implementadas
- **Sin credenciales ni datos de clientes en el código cliente:** cada negocio conecta su propia hoja vía URL `/exec` y clave opcional `CLAVE_API`.
- **Prevención de XSS:** saneamiento estricto de texto y atributos HTML dinámicos.
- **Idempotencia transaccional:** cada operación lleva un `txId` único para evitar cobros duplicados cuando se restablece una conexión inestable.
- **Trazabilidad contable:** las cancelaciones usan borrado lógico (`ANULADO`) y cada liquidación al 100% genera un registro inmutable en la hoja `Cierres`.

---

## 🚀 Instalación rápida
Consulta la guía paso a paso en [INSTRUCCIONES_PWA.md](./INSTRUCCIONES_PWA.md).

---

## 📄 Licencia
MIT — Desarrollado por **Triskel** (Automatización TI & Ciberseguridad para PyMEs).

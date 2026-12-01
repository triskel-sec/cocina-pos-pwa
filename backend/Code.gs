/**
 * ============================================================================
 * COCINA ECONÓMICA - API BACKEND EN GOOGLE APPS SCRIPT + GOOGLE SHEETS
 * ============================================================================
 * Diseñado para trabajar con la PWA Offline-First (Netlify / GitHub Pages).
 *
 * Características clave:
 *  - CORS simple sin preflight (POST con text/plain;charset=utf-8 conteniendo JSON)
 *  - Sincronización por lotes (sincronizarLote) con idempotencia vía txId
 *    (si falla la red a mitad de envío, nunca duplica cargos ni pagos)
 *  - Resolución automática de clientes creados offline (TMP-CLI-xxx -> CLI-012)
 *  - Envío del estado completo + movimientos del ciclo abierto para que la PWA
 *    pueda consultar estados de cuenta y generar WhatsApps incluso sin internet
 *  - Clave de acceso opcional (CLAVE_API en la hoja Configuracion)
 */

const SHEETS = {
  CLIENTES: 'Clientes',
  PRODUCTOS: 'Productos',
  MOVIMIENTOS: 'Movimientos',
  CIERRES: 'Cierres',
  CONFIG: 'Configuracion'
};

const HEADERS = {
  CLIENTES: [
    'ID_Cliente', 'Nombre', 'Empresa_Area', 'Telefono',
    'Activo', 'Ciclo_Actual', 'Fecha_Ultimo_Cierre', 'Ultimo_Envio_WA', 'Notas'
  ],
  PRODUCTOS: [
    'ID_Producto', 'Nombre', 'Categoria', 'Precio', 'Icono', 'Activo', 'Orden'
  ],
  MOVIMIENTOS: [
    'ID_Movimiento', 'Fecha_Hora', 'Fecha', 'ID_Cliente', 'Nombre_Cliente',
    'Ciclo', 'Tipo', 'ID_Producto', 'Concepto', 'Cantidad',
    'Precio_Unitario', 'Total', 'Metodo_Pago', 'Estatus', 'Notas'
  ],
  CIERRES: [
    'ID_Cierre', 'Fecha_Cierre', 'ID_Cliente', 'Nombre_Cliente',
    'Ciclo_Cerrado', 'Fecha_Inicio_Ciclo', 'Total_Consumido',
    'Total_Abonado', 'Pago_Liquidacion', 'Metodo_Pago'
  ],
  CONFIG: ['Clave', 'Valor', 'Descripcion']
};

// ============================================================================
// ENDPOINTS HTTP (JSON API PARA LA PWA)
// ============================================================================

function doGet(e) {
  asegurarEstructura_(false);
  const params = (e && e.parameter) || {};
  const action = String(params.action || '').trim();

  if (!action) {
    return jsonResponse_({
      ok: true,
      servicio: 'Cocina Económica POS API',
      version: '2.0-pwa',
      mensaje: 'API activa. Copia esta URL y pégala en la pantalla de conexión de tu app PWA.'
    });
  }

  try {
    validarClaveApi_(params.clave || '');
    if (action === 'ping') {
      return jsonResponse_({ ok: true, pong: true, fecha: nowIso_() });
    }
    if (action === 'estado') {
      return jsonResponse_(obtenerEstadoCompleto());
    }
    if (action === 'estadoCuenta') {
      return jsonResponse_(obtenerEstadoCuentaCliente(params.idCliente));
    }
    if (action === 'colaQuincenal') {
      return jsonResponse_(obtenerColaCobroQuincenal());
    }
    return jsonResponse_({ ok: false, error: 'Acción GET desconocida: ' + action });
  } catch (err) {
    return jsonResponse_({ ok: false, error: err.message || String(err) });
  }
}

function doPost(e) {
  asegurarEstructura_(false);
  try {
    const raw = (e && e.postData && e.postData.contents) ? e.postData.contents : '{}';
    const body = JSON.parse(raw);
    const action = String(body.action || '').trim();
    const payload = body.payload || {};
    validarClaveApi_(body.clave || '');

    let res;
    switch (action) {
      case 'ping':
        res = { ok: true, pong: true, fecha: nowIso_() };
        break;
      case 'estado':
        res = obtenerEstadoCompleto();
        break;
      case 'sincronizarLote':
        res = sincronizarLote(payload);
        break;
      case 'registrarConsumo':
        res = registrarConsumo(payload);
        break;
      case 'registrarPago':
        res = registrarPago(payload);
        break;
      case 'anularMovimiento':
        res = anularMovimiento(payload.idMovimiento);
        break;
      case 'guardarCliente':
        res = guardarCliente(payload);
        break;
      case 'guardarProducto':
        res = guardarProducto(payload);
        break;
      case 'guardarConfiguracion':
        res = guardarConfiguracion(payload);
        break;
      case 'estadoCuenta':
        res = obtenerEstadoCuentaCliente(payload.idCliente);
        break;
      case 'colaQuincenal':
        res = obtenerColaCobroQuincenal();
        break;
      case 'marcarEnvioWA':
        res = marcarEnvioWhatsApp(payload.idCliente);
        break;
      case 'enviarWhatsAppMasivo':
        res = enviarWhatsAppAutomaticoTodos(payload.soloPendientesHoy !== false);
        break;
      default:
        throw new Error('Acción POST desconocida: ' + action);
    }

    return jsonResponse_(res);
  } catch (err) {
    return jsonResponse_({
      ok: false,
      error: err.message || String(err)
    });
  }
}

function jsonResponse_(obj) {
  return ContentService
    .createTextOutput(JSON.stringify(obj))
    .setMimeType(ContentService.MimeType.JSON);
}

function validarClaveApi_(claveRecibida) {
  const config = obtenerConfigMap_();
  const claveConfig = String(config.CLAVE_API || '').trim();
  if (claveConfig && String(claveRecibida || '').trim() !== claveConfig) {
    throw new Error('Clave de acceso incorrecta. Verifica la clave en Ajustes.');
  }
}

// ============================================================================
// MENÚ PERSONALIZADO DENTRO DE GOOGLE SHEETS
// ============================================================================

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🍽️ Cocina POS')
    .addItem('⚙️ Inicializar / Reparar hojas y datos de ejemplo', 'inicializarBaseDeDatosManual')
    .addItem('🔗 Ver URL de la API para la PWA', 'mostrarUrlApi')
    .addToUi();
}

function inicializarBaseDeDatosManual() {
  asegurarEstructura_(true);
  SpreadsheetApp.getUi().alert(
    '✅ Base de datos lista',
    'Se crearon y verificaron las 5 hojas: Clientes, Productos, Movimientos, Cierres y Configuracion.',
    SpreadsheetApp.getUi().ButtonSet.OK
  );
}

function mostrarUrlApi() {
  const url = ScriptApp.getService().getUrl();
  const msg = url
    ? 'URL de tu API (pégala en la app PWA):\n\n' + url
    : 'Todavía no has publicado la API.\n\nVe a Extensiones > Apps Script > Implementar > Nueva implementación > Aplicación web.';
  SpreadsheetApp.getUi().alert('Conexión con la PWA', msg, SpreadsheetApp.getUi().ButtonSet.OK);
}

// ============================================================================
// INICIALIZACIÓN DE HOJAS Y DATOS DE EJEMPLO
// ============================================================================

function asegurarEstructura_(poblarEjemplos) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();

  Object.keys(SHEETS).forEach(function(key) {
    const sheetName = SHEETS[key];
    let sheet = ss.getSheetByName(sheetName);
    if (!sheet) {
      sheet = ss.insertSheet(sheetName);
      const headers = HEADERS[key];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      estilizarEncabezado_(sheet, headers.length);

      if (key === 'CONFIG') poblarConfigInicial_(sheet);
      else if (key === 'PRODUCTOS') poblarProductosEjemplo_(sheet);
      else if (key === 'CLIENTES' && poblarEjemplos) poblarClientesEjemplo_(sheet);
    } else if (sheet.getLastRow() === 0) {
      const headers = HEADERS[key];
      sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
      estilizarEncabezado_(sheet, headers.length);
      if (key === 'CONFIG') poblarConfigInicial_(sheet);
      if (key === 'PRODUCTOS') poblarProductosEjemplo_(sheet);
    }
  });

  ['Hoja 1', 'Sheet1'].forEach(function(defaultName) {
    const defSheet = ss.getSheetByName(defaultName);
    if (defSheet && defSheet.getLastRow() === 0 && ss.getSheets().length > 1) {
      ss.deleteSheet(defSheet);
    }
  });
}

function estilizarEncabezado_(sheet, numCols) {
  sheet.getRange(1, 1, 1, numCols)
    .setBackground('#9A3412')
    .setFontColor('#FFFFFF')
    .setFontWeight('bold')
    .setHorizontalAlignment('center');
  sheet.setFrozenRows(1);
}

function poblarConfigInicial_(sheet) {
  const defaults = [
    ['NOMBRE_COCINA', 'Cocina Económica', 'Nombre que aparece en la app y en los WhatsApps'],
    ['CODIGO_PAIS', '52', 'Código telefónico de país para WhatsApp (52 = México)'],
    ['DATOS_TRANSFERENCIA', '', 'Ej: BBVA CLABE 012345678901234567 a nombre de María López'],
    ['MENSAJE_SALUDO', 'Hola {nombre}, te mando tu cuenta de {cocina} 😊', 'Saludo inicial del WhatsApp'],
    ['MENSAJE_DESPEDIDA', 'Muchas gracias por tu preferencia. ¡Que tengas excelente día!', 'Despedida final del WhatsApp'],
    ['CLAVE_API', '', 'Opcional: contraseña sencilla para proteger la conexión con la app (ej. cocina2026)'],
    ['WEBHOOK_URL', '', 'Opcional: URL de webhook (Evolution API, n8n, Make) para envío automático en 1 clic'],
    ['WEBHOOK_TOKEN', '', 'Opcional: Token Bearer o API Key del webhook']
  ];
  sheet.getRange(2, 1, defaults.length, 3).setValues(defaults);
}

function poblarProductosEjemplo_(sheet) {
  const productos = [
    ['PRD-001', 'Comida Corrida', 'Comidas', 85, '🍲', true, 1],
    ['PRD-002', 'Guisado del Día', 'Comidas', 70, '🍛', true, 2],
    ['PRD-003', 'Chilaquiles con Pollo', 'Comidas', 75, '🌶️', true, 3],
    ['PRD-004', 'Desayuno Completo', 'Comidas', 80, '🍳', true, 4],
    ['PRD-005', 'Orden de Tacos (3)', 'Comidas', 55, '🌮', true, 5],
    ['PRD-006', 'Agua de Sabor 1 Litro', 'Bebidas', 25, '🧃', true, 6],
    ['PRD-007', 'Agua de Sabor 1/2 Litro', 'Bebidas', 15, '🥤', true, 7],
    ['PRD-008', 'Refresco 600 ml', 'Bebidas', 22, '🍾', true, 8],
    ['PRD-009', 'Café de Olla', 'Bebidas', 18, '☕', true, 9],
    ['PRD-010', 'Orden Extra de Tortillas', 'Extras', 10, '🫓', true, 10],
    ['PRD-011', 'Arroz o Frijoles Extra', 'Extras', 20, '🍚', true, 11],
    ['PRD-012', 'Postre del Día', 'Postres', 25, '🍮', true, 12]
  ];
  sheet.getRange(2, 1, productos.length, 7).setValues(productos);
}

function poblarClientesEjemplo_(sheet) {
  const clientes = [
    ['CLI-001', 'Juan Pérez', 'Nave 3 - Mantenimiento', '8112345678', true, 1, '', '', ''],
    ['CLI-002', 'Laura Martínez', 'Oficinas - Compras', '8187654321', true, 1, '', '', 'Sin cebolla'],
    ['CLI-003', 'Carlos Hernández', 'Almacén Norte', '8111223344', true, 1, '', '', '']
  ];
  sheet.getRange(2, 1, clientes.length, 9).setValues(clientes);
}

// ============================================================================
// UTILIDADES
// ============================================================================

function getSheet_(name) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    asegurarEstructura_(false);
    sheet = ss.getSheetByName(name);
  }
  return sheet;
}

function sheetToObjects_(sheetName) {
  const sheet = getSheet_(sheetName);
  const lastRow = sheet.getLastRow();
  const lastCol = sheet.getLastColumn();
  if (lastRow < 2 || lastCol < 1) return [];

  const values = sheet.getRange(1, 1, lastRow, lastCol).getValues();
  const headers = values[0];
  const rows = [];

  for (let i = 1; i < values.length; i++) {
    const row = values[i];
    if (!row[0] && row[0] !== 0) continue;
    const obj = { _row: i + 1 };
    for (let j = 0; j < headers.length; j++) {
      let val = row[j];
      if (val instanceof Date) {
        val = Utilities.formatDate(val, getTz_(), 'yyyy-MM-dd HH:mm:ss');
      }
      obj[headers[j]] = val;
    }
    rows.push(obj);
  }
  return rows;
}

function getTz_() {
  return Session.getScriptTimeZone() || 'America/Mexico_City';
}

function nowIso_() {
  return Utilities.formatDate(new Date(), getTz_(), 'yyyy-MM-dd HH:mm:ss');
}

function todayYmd_() {
  return Utilities.formatDate(new Date(), getTz_(), 'yyyy-MM-dd');
}

function normalizarTelefono_(tel) {
  return String(tel || '').replace(/\D/g, '');
}

function toBool_(v) {
  return v === true || String(v).toUpperCase() === 'TRUE' || v === 1;
}

function roundMoney_(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function generarId_(prefijo, existentes) {
  let maxNum = 0;
  existentes.forEach(function(item) {
    const m = String(item || '').match(/(\d+)$/);
    if (m) {
      const num = parseInt(m[1], 10);
      if (num > maxNum) maxNum = num;
    }
  });
  return prefijo + '-' + String(maxNum + 1).padStart(3, '0');
}

function generarIdMovimiento_() {
  const stamp = Utilities.formatDate(new Date(), getTz_(), 'yyyyMMddHHmmss');
  const rand = Math.floor(100 + Math.random() * 900);
  return 'MOV-' + stamp + '-' + rand;
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function sanitizeConfigParaCliente_(config) {
  const copia = {};
  Object.keys(config).forEach(function(k) {
    if (k === 'CLAVE_API' || k === 'WEBHOOK_TOKEN') return;
    copia[k] = config[k];
  });
  copia.TIENE_CLAVE_API = Boolean(config.CLAVE_API && String(config.CLAVE_API).trim());
  copia.TIENE_WEBHOOK = Boolean(config.WEBHOOK_URL && String(config.WEBHOOK_URL).trim());
  return copia;
}

// ============================================================================
// ESTADO COMPLETO (INCLUYE MOVIMIENTOS ABIERTOS PARA CONSULTA 100% OFFLINE)
// ============================================================================

function obtenerEstadoCompleto() {
  asegurarEstructura_(false);

  const config = obtenerConfigMap_();
  const clientesRaw = sheetToObjects_(SHEETS.CLIENTES);
  const productosRaw = sheetToObjects_(SHEETS.PRODUCTOS);
  const movimientosRaw = sheetToObjects_(SHEETS.MOVIMIENTOS);
  const cierresRaw = sheetToObjects_(SHEETS.CIERRES);
  const hoy = todayYmd_();

  const clientesMap = {};
  const clientes = clientesRaw.map(function(c) {
    const ciclo = parseInt(c.Ciclo_Actual, 10) || 1;
    const obj = {
      id: String(c.ID_Cliente),
      nombre: String(c.Nombre || '').trim(),
      empresa: String(c.Empresa_Area || '').trim(),
      telefono: String(c.Telefono || '').trim(),
      activo: toBool_(c.Activo),
      cicloActual: ciclo,
      fechaUltimoCierre: String(c.Fecha_Ultimo_Cierre || ''),
      ultimoEnvioWA: String(c.Ultimo_Envio_WA || ''),
      notas: String(c.Notas || '').trim(),
      totalConsumido: 0,
      totalAbonado: 0,
      saldo: 0,
      cantidadMovimientos: 0,
      ultimaFechaConsumo: ''
    };
    clientesMap[obj.id] = obj;
    return obj;
  });

  const movimientosHoy = [];
  const movimientosAbiertos = []; // Todos los del ciclo actual de cada cliente (para modo offline)
  let vendidoHoy = 0;
  let cobradoHoy = 0;

  movimientosRaw.forEach(function(m) {
    if (String(m.Estatus || 'ACTIVO').toUpperCase() !== 'ACTIVO') return;

    const idCliente = String(m.ID_Cliente);
    const cicloMov = parseInt(m.Ciclo, 10) || 1;
    const tipo = String(m.Tipo || '').toUpperCase();
    const total = roundMoney_(m.Total);
    const fechaYmd = String(m.Fecha || '').substring(0, 10);
    const cliente = clientesMap[idCliente];
    const esCicloActual = cliente ? (cicloMov === cliente.cicloActual) : false;

    const movObj = {
      id: String(m.ID_Movimiento),
      fechaHora: String(m.Fecha_Hora || ''),
      fecha: fechaYmd,
      idCliente: idCliente,
      nombreCliente: String(m.Nombre_Cliente || ''),
      ciclo: cicloMov,
      tipo: tipo,
      concepto: String(m.Concepto || ''),
      cantidad: Number(m.Cantidad) || 1,
      precioUnitario: roundMoney_(m.Precio_Unitario),
      total: total,
      metodoPago: String(m.Metodo_Pago || ''),
      notas: String(m.Notas || ''),
      puedeAnular: esCicloActual && tipo !== 'LIQUIDACION'
    };

    if (fechaYmd === hoy) {
      if (tipo === 'CONSUMO') vendidoHoy = roundMoney_(vendidoHoy + total);
      else if (tipo === 'ABONO' || tipo === 'LIQUIDACION') cobradoHoy = roundMoney_(cobradoHoy + total);
      movimientosHoy.push(movObj);
    }

    if (cliente && esCicloActual) {
      movimientosAbiertos.push(movObj);
      if (tipo === 'CONSUMO') {
        cliente.totalConsumido = roundMoney_(cliente.totalConsumido + total);
        cliente.cantidadMovimientos += 1;
        if (movObj.fechaHora > cliente.ultimaFechaConsumo) {
          cliente.ultimaFechaConsumo = movObj.fechaHora;
        }
      } else if (tipo === 'ABONO') {
        cliente.totalAbonado = roundMoney_(cliente.totalAbonado + total);
        cliente.cantidadMovimientos += 1;
      }
    }
  });

  let totalPorCobrar = 0;
  let clientesConDeuda = 0;
  clientes.forEach(function(c) {
    c.saldo = roundMoney_(Math.max(0, c.totalConsumido - c.totalAbonado));
    if (c.saldo > 0) {
      totalPorCobrar = roundMoney_(totalPorCobrar + c.saldo);
      clientesConDeuda += 1;
    }
  });

  clientes.sort(function(a, b) {
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  const productos = productosRaw.map(function(p) {
    return {
      id: String(p.ID_Producto),
      nombre: String(p.Nombre || '').trim(),
      categoria: String(p.Categoria || 'Comidas').trim(),
      precio: roundMoney_(p.Precio),
      icono: String(p.Icono || '🍽️').trim(),
      activo: toBool_(p.Activo),
      orden: Number(p.Orden) || 999
    };
  }).sort(function(a, b) {
    if (a.orden !== b.orden) return a.orden - b.orden;
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  // Últimos 60 cierres para consulta offline
  const cierresRecientes = cierresRaw.slice(-60).reverse().map(function(ci) {
    return {
      idCierre: String(ci.ID_Cierre),
      fechaCierre: String(ci.Fecha_Cierre || ''),
      idCliente: String(ci.ID_Cliente),
      nombreCliente: String(ci.Nombre_Cliente || ''),
      cicloCerrado: parseInt(ci.Ciclo_Cerrado, 10) || 1,
      totalConsumido: roundMoney_(ci.Total_Consumido),
      metodoPago: String(ci.Metodo_Pago || '')
    };
  });

  movimientosHoy.reverse();

  return {
    ok: true,
    sincronizadoEn: nowIso_(),
    hoy: hoy,
    config: sanitizeConfigParaCliente_(config),
    clientes: clientes,
    productos: productos,
    movimientosHoy: movimientosHoy.slice(0, 50),
    movimientosAbiertos: movimientosAbiertos,
    cierresRecientes: cierresRecientes,
    resumen: {
      totalPorCobrar: totalPorCobrar,
      clientesConDeuda: clientesConDeuda,
      vendidoHoy: vendidoHoy,
      cobradoHoy: cobradoHoy
    }
  };
}

// ============================================================================
// SINCRONIZACIÓN DE LOTE OFFLINE (FIFO + IDEMPOTENCIA)
// ============================================================================

function sincronizarLote(payload) {
  return withLock_(function() {
    const ops = (payload && Array.isArray(payload.operaciones)) ? payload.operaciones : [];
    const idMapClientes = {}; // TMP-CLI-xxx -> CLI-010
    const idMapProductos = {}; // TMP-PRD-xxx -> PRD-015
    const resultados = [];

    ops.forEach(function(op) {
      const txId = String(op.txId || '');
      const tipo = String(op.tipo || '').toUpperCase();
      const data = JSON.parse(JSON.stringify(op.data || {}));

      try {
        // Reemplazar IDs temporales si el cliente/producto fue creado offline en este mismo lote
        if (data.idCliente && idMapClientes[data.idCliente]) {
          data.idCliente = idMapClientes[data.idCliente];
        }
        if (data.id && tipo === 'CLIENTE' && idMapClientes[data.id]) {
          data.id = idMapClientes[data.id];
        }
        if (Array.isArray(data.items)) {
          data.items.forEach(function(it) {
            if (it.idProducto && idMapProductos[it.idProducto]) {
              it.idProducto = idMapProductos[it.idProducto];
            }
          });
        }

        if (tipo === 'CLIENTE') {
          const tempId = data.tempId || null;
          if (String(data.id || '').indexOf('TMP-') === 0) data.id = null;
          const r = guardarClienteInterno_(data);
          if (tempId && r.idCliente) idMapClientes[tempId] = r.idCliente;
          resultados.push({ txId: txId, ok: true, idReal: r.idCliente });
        } else if (tipo === 'PRODUCTO') {
          const tempId = data.tempId || null;
          if (String(data.id || '').indexOf('TMP-') === 0) data.id = null;
          const r = guardarProductoInterno_(data);
          if (tempId && r.idProducto) idMapProductos[tempId] = r.idProducto;
          resultados.push({ txId: txId, ok: true, idReal: r.idProducto });
        } else if (tipo === 'CONSUMO') {
          data.txId = txId;
          const r = registrarConsumoInterno_(data);
          resultados.push({ txId: txId, ok: true, duplicadoOmitido: Boolean(r.duplicadoOmitido) });
        } else if (tipo === 'PAGO') {
          data.txId = txId;
          const r = registrarPagoInterno_(data);
          resultados.push({ txId: txId, ok: true, duplicadoOmitido: Boolean(r.duplicadoOmitido) });
        } else if (tipo === 'ANULAR') {
          anularMovimientoInterno_(data.idMovimiento);
          resultados.push({ txId: txId, ok: true });
        } else if (tipo === 'MARCAR_WA') {
          marcarEnvioWhatsAppInterno_(data.idCliente, data.fechaHora);
          resultados.push({ txId: txId, ok: true });
        } else if (tipo === 'CONFIG') {
          guardarConfiguracionInterno_(data);
          resultados.push({ txId: txId, ok: true });
        } else {
          resultados.push({ txId: txId, ok: false, error: 'Tipo de operación desconocido: ' + tipo });
        }
      } catch (err) {
        resultados.push({ txId: txId, ok: false, error: err.message || String(err) });
      }
    });

    return {
      ok: true,
      resultados: resultados,
      idMapClientes: idMapClientes,
      estado: obtenerEstadoCompleto()
    };
  });
}

// ============================================================================
// REGISTRO DE CONSUMOS (CON IDEMPOTENCIA POR txId)
// ============================================================================

function registrarConsumo(payload) {
  return withLock_(function() {
    const res = registrarConsumoInterno_(payload);
    res.estado = obtenerEstadoCompleto();
    return res;
  });
}

function registrarConsumoInterno_(payload) {
  if (!payload || !payload.idCliente) throw new Error('Selecciona primero a la persona.');
  const items = payload.items || [];
  if (!items.length) throw new Error('Agrega al menos un platillo o producto.');

  const movSheet = getSheet_(SHEETS.MOVIMIENTOS);
  const txId = String(payload.txId || '').trim();

  // Control de idempotencia: si este txId ya existe en Movimientos, no duplicar
  if (txId) {
    const movsExistentes = sheetToObjects_(SHEETS.MOVIMIENTOS);
    const yaExiste = movsExistentes.some(function(m) {
      return String(m.ID_Movimiento) === txId + '-0' || String(m.ID_Movimiento) === txId;
    });
    if (yaExiste) {
      return { ok: true, duplicadoOmitido: true, mensaje: 'Consumo ya sincronizado previamente.' };
    }
  }

  const clientes = sheetToObjects_(SHEETS.CLIENTES);
  const cliente = clientes.find(function(c) { return String(c.ID_Cliente) === String(payload.idCliente); });
  if (!cliente) throw new Error('No se encontró el cliente.');

  const cicloActual = parseInt(cliente.Ciclo_Actual, 10) || 1;
  const ahora = String(payload.fechaHoraLocal || '').trim() || nowIso_();
  const fecha = ahora.substring(0, 10);
  const notasGenerales = String(payload.notas || '').trim();

  const nuevasFilas = [];
  let totalAgregado = 0;

  items.forEach(function(item, idx) {
    const cantidad = Math.max(1, parseInt(item.cantidad, 10) || 1);
    const precioUnit = roundMoney_(item.precio);
    if (precioUnit <= 0) throw new Error('El precio debe ser mayor a $0.');
    const subtotal = roundMoney_(cantidad * precioUnit);
    totalAgregado = roundMoney_(totalAgregado + subtotal);

    const idMov = txId ? (txId + '-' + idx) : generarIdMovimiento_();

    nuevasFilas.push([
      idMov,
      ahora,
      fecha,
      String(cliente.ID_Cliente),
      String(cliente.Nombre),
      cicloActual,
      'CONSUMO',
      String(item.idProducto || 'LIBRE'),
      String(item.nombre || 'Consumo').trim(),
      cantidad,
      precioUnit,
      subtotal,
      'CREDITO',
      'ACTIVO',
      notasGenerales
    ]);
  });

  movSheet.getRange(movSheet.getLastRow() + 1, 1, nuevasFilas.length, HEADERS.MOVIMIENTOS.length)
    .setValues(nuevasFilas);

  return {
    ok: true,
    mensaje: 'Anotado a ' + cliente.Nombre + ' (+$' + totalAgregado.toFixed(2) + ')',
    totalAgregado: totalAgregado
  };
}

function anularMovimiento(idMovimiento) {
  return withLock_(function() {
    const res = anularMovimientoInterno_(idMovimiento);
    res.estado = obtenerEstadoCompleto();
    return res;
  });
}

function anularMovimientoInterno_(idMovimiento) {
  if (!idMovimiento) throw new Error('Movimiento inválido.');
  const movSheet = getSheet_(SHEETS.MOVIMIENTOS);
  const movs = sheetToObjects_(SHEETS.MOVIMIENTOS);
  const mov = movs.find(function(m) { return String(m.ID_Movimiento) === String(idMovimiento); });
  if (!mov) return { ok: true, mensaje: 'Movimiento ya eliminado.' };
  if (String(mov.Estatus).toUpperCase() === 'ANULADO') {
    return { ok: true, mensaje: 'Este movimiento ya estaba cancelado.' };
  }
  if (String(mov.Tipo).toUpperCase() === 'LIQUIDACION') {
    throw new Error('No se puede cancelar una cuenta ya cerrada al 100%.');
  }

  const clientes = sheetToObjects_(SHEETS.CLIENTES);
  const cliente = clientes.find(function(c) { return String(c.ID_Cliente) === String(mov.ID_Cliente); });
  if (cliente && parseInt(mov.Ciclo, 10) !== (parseInt(cliente.Ciclo_Actual, 10) || 1)) {
    throw new Error('Solo se pueden cancelar movimientos de la cuenta abierta actual.');
  }

  const colEstatus = HEADERS.MOVIMIENTOS.indexOf('Estatus') + 1;
  movSheet.getRange(mov._row, colEstatus).setValue('ANULADO');
  return { ok: true, mensaje: 'Se canceló: ' + mov.Concepto };
}

// ============================================================================
// ESTADO DE CUENTA Y PAGOS (ABONO / LIQUIDACIÓN AL 100%)
// ============================================================================

function obtenerEstadoCuentaCliente(idCliente) {
  const clientes = sheetToObjects_(SHEETS.CLIENTES);
  const cliente = clientes.find(function(c) { return String(c.ID_Cliente) === String(idCliente); });
  if (!cliente) throw new Error('Cliente no encontrado.');

  const cicloActual = parseInt(cliente.Ciclo_Actual, 10) || 1;
  const movimientos = sheetToObjects_(SHEETS.MOVIMIENTOS);
  const cierres = sheetToObjects_(SHEETS.CIERRES);
  const config = obtenerConfigMap_();

  const detalleActual = [];
  let totalConsumido = 0;
  let totalAbonado = 0;
  let primeraFechaCiclo = '';

  movimientos.forEach(function(m) {
    if (String(m.ID_Cliente) !== String(idCliente)) return;
    if (String(m.Estatus || 'ACTIVO').toUpperCase() !== 'ACTIVO') return;
    if ((parseInt(m.Ciclo, 10) || 1) !== cicloActual) return;

    const tipo = String(m.Tipo).toUpperCase();
    const total = roundMoney_(m.Total);
    const fechaYmd = String(m.Fecha || '').substring(0, 10);

    if (!primeraFechaCiclo || fechaYmd < primeraFechaCiclo) primeraFechaCiclo = fechaYmd;
    if (tipo === 'CONSUMO') totalConsumido = roundMoney_(totalConsumido + total);
    else if (tipo === 'ABONO') totalAbonado = roundMoney_(totalAbonado + total);

    detalleActual.push({
      id: String(m.ID_Movimiento),
      fechaHora: String(m.Fecha_Hora || ''),
      fecha: fechaYmd,
      tipo: tipo,
      concepto: String(m.Concepto || ''),
      cantidad: Number(m.Cantidad) || 1,
      precioUnitario: roundMoney_(m.Precio_Unitario),
      total: total,
      metodoPago: String(m.Metodo_Pago || ''),
      notas: String(m.Notas || '')
    });
  });

  const saldo = roundMoney_(Math.max(0, totalConsumido - totalAbonado));

  const historialCierres = cierres
    .filter(function(ci) { return String(ci.ID_Cliente) === String(idCliente); })
    .map(function(ci) {
      return {
        idCierre: String(ci.ID_Cierre),
        fechaCierre: String(ci.Fecha_Cierre || ''),
        cicloCerrado: parseInt(ci.Ciclo_Cerrado, 10) || 1,
        fechaInicio: String(ci.Fecha_Inicio_Ciclo || ''),
        totalConsumido: roundMoney_(ci.Total_Consumido),
        totalAbonado: roundMoney_(ci.Total_Abonado),
        pagoLiquidacion: roundMoney_(ci.Pago_Liquidacion),
        metodoPago: String(ci.Metodo_Pago || '')
      };
    })
    .reverse();

  const clienteInfo = {
    id: String(cliente.ID_Cliente),
    nombre: String(cliente.Nombre || ''),
    empresa: String(cliente.Empresa_Area || ''),
    telefono: String(cliente.Telefono || ''),
    cicloActual: cicloActual,
    fechaUltimoCierre: String(cliente.Fecha_Ultimo_Cierre || ''),
    ultimoEnvioWA: String(cliente.Ultimo_Envio_WA || ''),
    notas: String(cliente.Notas || '')
  };

  const mensajeWA = construirMensajeWhatsApp_(clienteInfo, detalleActual, totalConsumido, totalAbonado, saldo, config);
  const waUrl = construirUrlWhatsApp_(clienteInfo.telefono, mensajeWA, config.CODIGO_PAIS || '52');

  return {
    ok: true,
    cliente: clienteInfo,
    primeraFechaCiclo: primeraFechaCiclo,
    totalConsumido: totalConsumido,
    totalAbonado: totalAbonado,
    saldo: saldo,
    movimientos: detalleActual,
    historialCierres: historialCierres,
    mensajeWhatsApp: mensajeWA,
    waUrl: waUrl
  };
}

function registrarPago(payload) {
  return withLock_(function() {
    const res = registrarPagoInterno_(payload);
    res.estado = obtenerEstadoCompleto();
    return res;
  });
}

function registrarPagoInterno_(payload) {
  if (!payload || !payload.idCliente) throw new Error('Falta seleccionar el cliente.');

  const txId = String(payload.txId || '').trim();
  if (txId) {
    const movsExistentes = sheetToObjects_(SHEETS.MOVIMIENTOS);
    const yaExiste = movsExistentes.some(function(m) { return String(m.ID_Movimiento) === txId; });
    if (yaExiste) {
      return { ok: true, duplicadoOmitido: true, mensaje: 'Pago ya sincronizado previamente.' };
    }
  }

  const estadoCuenta = obtenerEstadoCuentaCliente(payload.idCliente);
  const saldoActual = estadoCuenta.saldo;
  if (saldoActual <= 0) {
    return { ok: true, esLiquidacion100: true, montoPagado: 0, nuevoSaldo: 0, mensaje: 'La cuenta ya estaba en $0.00.' };
  }

  const liquidarTodo = payload.liquidarTodo === true;
  let monto = liquidarTodo ? saldoActual : roundMoney_(payload.monto);
  if (monto <= 0) throw new Error('Ingresa un monto mayor a $0.');
  if (monto > saldoActual + 0.01) monto = saldoActual;

  const metodoPago = String(payload.metodoPago || 'EFECTIVO').toUpperCase();
  const notas = String(payload.notas || '').trim();
  const esLiquidacion100 = liquidarTodo || (saldoActual - monto) <= 0.01;
  if (esLiquidacion100) monto = saldoActual;

  const ahora = String(payload.fechaHoraLocal || '').trim() || nowIso_();
  const fecha = ahora.substring(0, 10);
  const cliente = estadoCuenta.cliente;
  const movSheet = getSheet_(SHEETS.MOVIMIENTOS);

  const tipoMov = esLiquidacion100 ? 'LIQUIDACION' : 'ABONO';
  const concepto = esLiquidacion100
    ? 'Liquidación total al 100% (' + metodoPago + ')'
    : 'Abono parcial (' + metodoPago + ')';

  movSheet.appendRow([
    txId || generarIdMovimiento_(),
    ahora,
    fecha,
    cliente.id,
    cliente.nombre,
    cliente.cicloActual,
    tipoMov,
    'PAGO',
    concepto,
    1,
    monto,
    monto,
    metodoPago,
    'ACTIVO',
    notas
  ]);

  const config = obtenerConfigMap_();
  if (esLiquidacion100) {
    const cierresSheet = getSheet_(SHEETS.CIERRES);
    const cierresExistentes = sheetToObjects_(SHEETS.CIERRES).map(function(x) { return x.ID_Cierre; });
    const idCierre = generarId_('CIE', cierresExistentes);

    cierresSheet.appendRow([
      idCierre,
      ahora,
      cliente.id,
      cliente.nombre,
      cliente.cicloActual,
      estadoCuenta.primeraFechaCiclo || fecha,
      estadoCuenta.totalConsumido,
      estadoCuenta.totalAbonado,
      monto,
      metodoPago
    ]);

    const clientesSheet = getSheet_(SHEETS.CLIENTES);
    const clientesRows = sheetToObjects_(SHEETS.CLIENTES);
    const rowCliente = clientesRows.find(function(c) { return String(c.ID_Cliente) === cliente.id; });
    if (rowCliente) {
      const colCiclo = HEADERS.CLIENTES.indexOf('Ciclo_Actual') + 1;
      const colFechaCierre = HEADERS.CLIENTES.indexOf('Fecha_Ultimo_Cierre') + 1;
      clientesSheet.getRange(rowCliente._row, colCiclo).setValue(cliente.cicloActual + 1);
      clientesSheet.getRange(rowCliente._row, colFechaCierre).setValue(ahora);
    }
  }

  const nuevoSaldo = esLiquidacion100 ? 0 : roundMoney_(saldoActual - monto);
  const mensajeRecibo = construirMensajeRecibo_(cliente, monto, nuevoSaldo, metodoPago, esLiquidacion100, config);
  const waReciboUrl = construirUrlWhatsApp_(cliente.telefono, mensajeRecibo, config.CODIGO_PAIS || '52');

  return {
    ok: true,
    esLiquidacion100: esLiquidacion100,
    montoPagado: monto,
    nuevoSaldo: nuevoSaldo,
    mensaje: esLiquidacion100
      ? '¡Cuenta de ' + cliente.nombre + ' liquidada al 100%! Quedó en $0.00.'
      : 'Abono de $' + monto.toFixed(2) + ' registrado para ' + cliente.nombre + '.',
    mensajeRecibo: mensajeRecibo,
    waReciboUrl: waReciboUrl
  };
}

// ============================================================================
// COBRO QUINCENAL POR WHATSAPP
// ============================================================================

function obtenerColaCobroQuincenal() {
  const config = obtenerConfigMap_();
  const clientes = sheetToObjects_(SHEETS.CLIENTES);
  const movimientos = sheetToObjects_(SHEETS.MOVIMIENTOS);
  const codigoPais = config.CODIGO_PAIS || '52';
  const hoy = todayYmd_();

  const movsPorCliente = {};
  movimientos.forEach(function(m) {
    if (String(m.Estatus || 'ACTIVO').toUpperCase() !== 'ACTIVO') return;
    const idCli = String(m.ID_Cliente);
    if (!movsPorCliente[idCli]) movsPorCliente[idCli] = [];
    movsPorCliente[idCli].push(m);
  });

  const cola = [];
  clientes.forEach(function(c) {
    const idCli = String(c.ID_Cliente);
    const cicloActual = parseInt(c.Ciclo_Actual, 10) || 1;
    const lista = (movsPorCliente[idCli] || []).filter(function(m) {
      return (parseInt(m.Ciclo, 10) || 1) === cicloActual;
    });

    let totalConsumido = 0;
    let totalAbonado = 0;
    const detalle = [];

    lista.forEach(function(m) {
      const tipo = String(m.Tipo).toUpperCase();
      const total = roundMoney_(m.Total);
      if (tipo === 'CONSUMO') totalConsumido = roundMoney_(totalConsumido + total);
      else if (tipo === 'ABONO') totalAbonado = roundMoney_(totalAbonado + total);
      detalle.push({
        fecha: String(m.Fecha || '').substring(0, 10),
        tipo: tipo,
        concepto: String(m.Concepto || ''),
        cantidad: Number(m.Cantidad) || 1,
        total: total
      });
    });

    const saldo = roundMoney_(Math.max(0, totalConsumido - totalAbonado));
    if (saldo <= 0) return;

    const clienteInfo = {
      id: idCli,
      nombre: String(c.Nombre || ''),
      empresa: String(c.Empresa_Area || ''),
      telefono: String(c.Telefono || ''),
      fechaUltimoCierre: String(c.Fecha_Ultimo_Cierre || ''),
      ultimoEnvioWA: String(c.Ultimo_Envio_WA || '')
    };

    const mensaje = construirMensajeWhatsApp_(clienteInfo, detalle, totalConsumido, totalAbonado, saldo, config);
    const waUrl = construirUrlWhatsApp_(clienteInfo.telefono, mensaje, codigoPais);

    cola.push({
      idCliente: idCli,
      nombre: clienteInfo.nombre,
      empresa: clienteInfo.empresa,
      telefono: clienteInfo.telefono,
      tieneTelefono: normalizarTelefono_(clienteInfo.telefono).length >= 10,
      saldo: saldo,
      enviadoHoy: clienteInfo.ultimoEnvioWA.substring(0, 10) === hoy,
      mensaje: mensaje,
      waUrl: waUrl
    });
  });

  cola.sort(function(a, b) {
    if (a.enviadoHoy !== b.enviadoHoy) return a.enviadoHoy ? 1 : -1;
    return b.saldo - a.saldo;
  });

  return {
    ok: true,
    tieneWebhook: Boolean(config.WEBHOOK_URL && String(config.WEBHOOK_URL).trim()),
    cola: cola
  };
}

function marcarEnvioWhatsApp(idCliente) {
  return withLock_(function() {
    return marcarEnvioWhatsAppInterno_(idCliente);
  });
}

function marcarEnvioWhatsAppInterno_(idCliente, fechaHora) {
  const sheet = getSheet_(SHEETS.CLIENTES);
  const clientes = sheetToObjects_(SHEETS.CLIENTES);
  const row = clientes.find(function(c) { return String(c.ID_Cliente) === String(idCliente); });
  if (!row) return { ok: true };
  const ahora = String(fechaHora || '').trim() || nowIso_();
  const col = HEADERS.CLIENTES.indexOf('Ultimo_Envio_WA') + 1;
  sheet.getRange(row._row, col).setValue(ahora);
  return { ok: true, ultimoEnvioWA: ahora };
}

function enviarWhatsAppAutomaticoTodos(soloPendientesHoy) {
  const config = obtenerConfigMap_();
  const webhookUrl = String(config.WEBHOOK_URL || '').trim();
  if (!webhookUrl) {
    throw new Error('No has configurado una URL de Webhook en Ajustes.');
  }

  const colaRes = obtenerColaCobroQuincenal();
  const token = String(config.WEBHOOK_TOKEN || '').trim();
  const codigoPais = String(config.CODIGO_PAIS || '52').replace(/\D/g, '');
  const resultados = { enviados: 0, omitidos: 0, errores: [] };

  colaRes.cola.forEach(function(item) {
    if (soloPendientesHoy && item.enviadoHoy) {
      resultados.omitidos++;
      return;
    }
    if (!item.tieneTelefono) {
      resultados.errores.push(item.nombre + ': sin número de WhatsApp válido');
      return;
    }

    const telLimpio = normalizarTelefono_(item.telefono);
    const telConCodigo = telLimpio.startsWith(codigoPais) ? telLimpio : (codigoPais + telLimpio);

    const options = {
      method: 'post',
      contentType: 'application/json',
      payload: JSON.stringify({
        telefono: telLimpio,
        telefonoConCodigo: telConCodigo,
        nombre: item.nombre,
        empresa: item.empresa,
        saldo: item.saldo,
        mensaje: item.mensaje,
        cocina: config.NOMBRE_COCINA || 'Cocina Económica'
      }),
      muteHttpExceptions: true
    };
    if (token) options.headers = { Authorization: 'Bearer ' + token };

    try {
      const resp = UrlFetchApp.fetch(webhookUrl, options);
      const code = resp.getResponseCode();
      if (code >= 200 && code < 300) {
        marcarEnvioWhatsApp(item.idCliente);
        resultados.enviados++;
      } else {
        resultados.errores.push(item.nombre + ': HTTP ' + code);
      }
    } catch (err) {
      resultados.errores.push(item.nombre + ': ' + err.message);
    }
    Utilities.sleep(400);
  });

  return {
    ok: true,
    resultados: resultados,
    estado: obtenerEstadoCompleto()
  };
}

function construirMensajeWhatsApp_(cliente, detalle, totalConsumido, totalAbonado, saldo, config) {
  const nombreCocina = config.NOMBRE_COCINA || 'Cocina Económica';
  const saludoTpl = config.MENSAJE_SALUDO || 'Hola {nombre}, te comparto tu cuenta de {cocina}:';
  const despedida = config.MENSAJE_DESPEDIDA || 'Muchas gracias por tu preferencia.';
  const datosTransf = String(config.DATOS_TRANSFERENCIA || '').trim();

  const saludo = saludoTpl
    .replace(/\{nombre\}/g, cliente.nombre)
    .replace(/\{cocina\}/g, nombreCocina);

  const lineas = [saludo, '', '🍽️ *ESTADO DE CUENTA - ' + nombreCocina.toUpperCase() + '*'];
  if (cliente.fechaUltimoCierre) {
    lineas.push('📅 _Consumos desde tu último cierre (' + formatearFechaBonita_(cliente.fechaUltimoCierre.substring(0, 10)) + ') al día de hoy:_');
  } else {
    lineas.push('📅 _Detalle de consumos al día de hoy:_');
  }
  lineas.push('');

  const consumosPorDia = {};
  const abonos = [];
  detalle.forEach(function(m) {
    if (m.tipo === 'CONSUMO') {
      const f = m.fecha || 'Sin fecha';
      if (!consumosPorDia[f]) consumosPorDia[f] = [];
      consumosPorDia[f].push(m);
    } else if (m.tipo === 'ABONO') {
      abonos.push(m);
    }
  });

  Object.keys(consumosPorDia).sort().forEach(function(fecha) {
    lineas.push('📆 *' + formatearFechaBonita_(fecha) + '*');
    consumosPorDia[fecha].forEach(function(item) {
      const cantTxt = item.cantidad > 1 ? (item.cantidad + 'x ') : '';
      lineas.push('  • ' + cantTxt + item.concepto + ' — $' + formatMoney_(item.total));
    });
  });

  if (abonos.length > 0) {
    lineas.push('', '💵 *Abonos recibidos:*');
    abonos.forEach(function(ab) {
      lineas.push('  • ' + formatearFechaBonita_(ab.fecha) + ' — -$' + formatMoney_(ab.total));
    });
  }

  lineas.push('', '━━━━━━━━━━━━━━━━');
  if (totalAbonado > 0) {
    lineas.push('Consumo acumulado: $' + formatMoney_(totalConsumido));
    lineas.push('Abonos aplicados: -$' + formatMoney_(totalAbonado));
  }
  lineas.push('💰 *TOTAL A PAGAR: $' + formatMoney_(saldo) + '*');
  lineas.push('━━━━━━━━━━━━━━━━');

  if (datosTransf) {
    lineas.push('', '🏦 *Datos para transferencia:*', datosTransf);
  }
  if (despedida) {
    lineas.push('', despedida);
  }
  return lineas.join('\n');
}

function construirMensajeRecibo_(cliente, montoPagado, saldoRestante, metodoPago, esLiquidacion, config) {
  const nombreCocina = config.NOMBRE_COCINA || 'Cocina Económica';
  const hoyTxt = formatearFechaBonita_(todayYmd_());
  const lineas = ['Hola ' + cliente.nombre + ' 😊', ''];
  if (esLiquidacion) {
    lineas.push('✅ *COMPROBANTE DE PAGO - ' + nombreCocina.toUpperCase() + '*');
    lineas.push('Recibimos tu pago de *$' + formatMoney_(montoPagado) + '* (' + metodoPago + ') el ' + hoyTxt + '.');
    lineas.push('', '🎉 *Tu cuenta quedó cerrada al 100% ($0.00).*');
  } else {
    lineas.push('💵 *COMPROBANTE DE ABONO - ' + nombreCocina.toUpperCase() + '*');
    lineas.push('Recibimos tu abono de *$' + formatMoney_(montoPagado) + '* (' + metodoPago + ') el ' + hoyTxt + '.');
    lineas.push('Saldo pendiente actual: *$' + formatMoney_(saldoRestante) + '*.');
  }
  lineas.push('', '¡Muchas gracias por tu pago!');
  return lineas.join('\n');
}

function construirUrlWhatsApp_(telefono, mensaje, codigoPais) {
  const limpio = normalizarTelefono_(telefono);
  if (limpio.length < 10) return '';
  const prefijo = String(codigoPais || '52').replace(/\D/g, '');
  const numeroCompleto = limpio.startsWith(prefijo) ? limpio : (prefijo + limpio);
  return 'https://wa.me/' + numeroCompleto + '?text=' + encodeURIComponent(mensaje);
}

function formatearFechaBonita_(ymd) {
  if (!ymd || ymd.length < 10) return ymd || '';
  const partes = ymd.split('-');
  const meses = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];
  const mesIdx = Math.max(0, Math.min(11, parseInt(partes[1], 10) - 1));
  return parseInt(partes[2], 10) + '/' + meses[mesIdx] + '/' + partes[0];
}

function formatMoney_(num) {
  return roundMoney_(num).toFixed(2);
}

// ============================================================================
// CRUD CLIENTES, PRODUCTOS Y CONFIGURACIÓN
// ============================================================================

function guardarCliente(data) {
  return withLock_(function() {
    const res = guardarClienteInterno_(data);
    res.estado = obtenerEstadoCompleto();
    return res;
  });
}

function guardarClienteInterno_(data) {
  const nombre = String(data.nombre || '').trim();
  if (!nombre) throw new Error('Escribe el nombre de la persona.');
  const empresa = String(data.empresa || '').trim();
  const telefono = normalizarTelefono_(data.telefono);
  const notas = String(data.notas || '').trim();
  const activo = data.activo !== false;

  const sheet = getSheet_(SHEETS.CLIENTES);
  const existentes = sheetToObjects_(SHEETS.CLIENTES);

  if (data.id) {
    const row = existentes.find(function(c) { return String(c.ID_Cliente) === String(data.id); });
    if (!row) throw new Error('No se encontró el cliente para editar.');
    sheet.getRange(row._row, 2, 1, 4).setValues([[nombre, empresa, telefono, activo]]);
    sheet.getRange(row._row, 9).setValue(notas);
    return { ok: true, idCliente: row.ID_Cliente, mensaje: 'Datos de ' + nombre + ' actualizados.' };
  } else {
    const nuevoId = generarId_('CLI', existentes.map(function(c) { return c.ID_Cliente; }));
    sheet.appendRow([nuevoId, nombre, empresa, telefono, true, 1, '', '', notas]);
    return { ok: true, idCliente: nuevoId, mensaje: '¡Listo! Se agregó a ' + nombre + '.' };
  }
}

function guardarProducto(data) {
  return withLock_(function() {
    const res = guardarProductoInterno_(data);
    res.estado = obtenerEstadoCompleto();
    return res;
  });
}

function guardarProductoInterno_(data) {
  const nombre = String(data.nombre || '').trim();
  if (!nombre) throw new Error('Escribe el nombre del platillo o producto.');
  const precio = roundMoney_(data.precio);
  if (precio <= 0) throw new Error('El precio debe ser mayor a $0.');
  const categoria = String(data.categoria || 'Comidas').trim();
  const icono = String(data.icono || '🍽️').trim();
  const activo = data.activo !== false;

  const sheet = getSheet_(SHEETS.PRODUCTOS);
  const existentes = sheetToObjects_(SHEETS.PRODUCTOS);

  if (data.id) {
    const row = existentes.find(function(p) { return String(p.ID_Producto) === String(data.id); });
    if (!row) throw new Error('No se encontró el producto.');
    const orden = Number(data.orden) || Number(row.Orden) || 99;
    sheet.getRange(row._row, 2, 1, 6).setValues([[nombre, categoria, precio, icono, activo, orden]]);
    return { ok: true, idProducto: row.ID_Producto, mensaje: 'Producto "' + nombre + '" actualizado.' };
  } else {
    const nuevoId = generarId_('PRD', existentes.map(function(p) { return p.ID_Producto; }));
    sheet.appendRow([nuevoId, nombre, categoria, precio, icono, true, existentes.length + 1]);
    return { ok: true, idProducto: nuevoId, mensaje: '¡Listo! Se agregó "' + nombre + '" al menú.' };
  }
}

function obtenerConfigMap_() {
  const rows = sheetToObjects_(SHEETS.CONFIG);
  const map = {};
  rows.forEach(function(r) { map[String(r.Clave)] = String(r.Valor || ''); });
  return map;
}

function guardarConfiguracion(nuevosValores) {
  return withLock_(function() {
    const res = guardarConfiguracionInterno_(nuevosValores);
    res.estado = obtenerEstadoCompleto();
    return res;
  });
}

function guardarConfiguracionInterno_(nuevosValores) {
  const sheet = getSheet_(SHEETS.CONFIG);
  const rows = sheetToObjects_(SHEETS.CONFIG);
  const mapaFilas = {};
  rows.forEach(function(r) { mapaFilas[String(r.Clave)] = r._row; });

  Object.keys(nuevosValores || {}).forEach(function(clave) {
    const val = String(nuevosValores[clave] == null ? '' : nuevosValores[clave]).trim();
    if (mapaFilas[clave]) {
      sheet.getRange(mapaFilas[clave], 2).setValue(val);
    } else {
      sheet.appendRow([clave, val, '']);
    }
  });
  return { ok: true, mensaje: 'Configuración guardada.' };
}

// ============================================================================
// MI COCINA POS — PWA OFFLINE-FIRST + GOOGLE SHEETS API (APPS SCRIPT)
// ============================================================================

const STORAGE_KEYS = {
  CONN: 'cocina_pwa_conn_v1',
  BASE: 'cocina_pwa_base_v1',
  QUEUE: 'cocina_pwa_queue_v1'
};

const EMOJIS_MENU = [
  '🍲','🍛','🌮','🍳','🌶️','🥩','🍗','🍝','🥗','🥪',
  '🧃','🥤','🍾','☕','💧','🫓','🍚','🍟','🍮','🍰','🍽️'
];

const APP = {
  conn: { apiUrl: '', clave: '', demoMode: false },
  base: null,        // Último snapshot descargado de Google Sheets
  queue: [],         // Cola de operaciones pendientes por sincronizar (FIFO)
  view: null,        // Estado calculado: base + queue (siempre exacto y sin desfases)
  sincronizando: false,
  online: navigator.onLine,
  deferredInstallPrompt: null,
  // Estado UI
  tabActual: 'anotar',
  clienteSeleccionadoId: null,
  categoriaPos: 'Todos',
  carrito: [],
  filtroCuentas: 'DEUDA',
  clienteCuentaAbiertaId: null,
  colaQuincenal: []
};

// ============================================================================
// ARRANQUE DE LA PWA
// ============================================================================

document.addEventListener('DOMContentLoaded', function() {
  registrarServiceWorker();
  escucharInstalacionPwa();
  escucharRed();
  construirEmojiPicker();
  cargarDesdeAlmacenamiento();
  procesarEnlaceMagicoUrl();

  recalcularVistaLocal();
  renderTodo();
  actualizarIndicadoresRed();

  if (APP.conn.apiUrl) {
    if (navigator.onLine) {
      sincronizarAhora(true);
    }
  } else if (!APP.conn.demoMode) {
    abrirModalConexion();
  }
});

function registrarServiceWorker() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(function(err) {
      console.warn('No se pudo registrar SW:', err);
    });
  }
}

function escucharInstalacionPwa() {
  window.addEventListener('beforeinstallprompt', function(e) {
    e.preventDefault();
    APP.deferredInstallPrompt = e;
    document.getElementById('bannerInstallWrap').style.display = 'block';
  });
  window.addEventListener('appinstalled', function() {
    APP.deferredInstallPrompt = null;
    document.getElementById('bannerInstallWrap').style.display = 'none';
    mostrarToast('🎉 ¡App instalada en tu dispositivo!', 'success');
  });
}

function instalarPwa() {
  if (!APP.deferredInstallPrompt) return;
  APP.deferredInstallPrompt.prompt();
  APP.deferredInstallPrompt.userChoice.finally(function() {
    APP.deferredInstallPrompt = null;
    document.getElementById('bannerInstallWrap').style.display = 'none';
  });
}

function escucharRed() {
  window.addEventListener('online', function() {
    APP.online = true;
    actualizarIndicadoresRed();
    if (APP.conn.apiUrl) {
      mostrarToast('📶 Volvió el internet. Sincronizando...', 'success');
      sincronizarAhora(true);
    }
  });
  window.addEventListener('offline', function() {
    APP.online = false;
    actualizarIndicadoresRed();
    mostrarToast('📡 Sin internet: sigue anotando, se guardará en este dispositivo.', 'warn');
  });
  document.addEventListener('visibilitychange', function() {
    if (!document.hidden && navigator.onLine && APP.conn.apiUrl && !APP.sincronizando) {
      sincronizarAhora(true);
    }
  });
}

function procesarEnlaceMagicoUrl() {
  try {
    const params = new URLSearchParams(window.location.search);
    const api = params.get('api');
    const clave = params.get('clave');
    if (api && api.startsWith('http')) {
      APP.conn.apiUrl = api.trim();
      APP.conn.clave = (clave || '').trim();
      APP.conn.demoMode = false;
      guardarConexionLocal();
      // Limpiar la barra de direcciones para ocultar la clave
      window.history.replaceState({}, document.title, window.location.pathname);
      mostrarToast('🔗 Conexión configurada automáticamente', 'success');
    }
  } catch (e) {}
}

// ============================================================================
// ALMACENAMIENTO LOCAL Y DATOS BASE DEMO
// ============================================================================

function crearBasePorDefecto(esDemo) {
  return {
    sincronizadoEn: '',
    hoy: fechaYmdLocal(),
    config: {
      NOMBRE_COCINA: 'Cocina Económica',
      CODIGO_PAIS: '52',
      DATOS_TRANSFERENCIA: '',
      MENSAJE_SALUDO: 'Hola {nombre}, te mando tu cuenta de {cocina} 😊',
      MENSAJE_DESPEDIDA: 'Muchas gracias por tu preferencia. ¡Que tengas excelente día!',
      TIENE_WEBHOOK: false
    },
    clientes: esDemo ? [
      { id: 'CLI-001', nombre: 'Juan Pérez', empresa: 'Nave 3 - Mantenimiento', telefono: '8112345678', activo: true, cicloActual: 1, fechaUltimoCierre: '', ultimoEnvioWA: '', notas: '' },
      { id: 'CLI-002', nombre: 'Laura Martínez', empresa: 'Oficinas - Compras', telefono: '8187654321', activo: true, cicloActual: 1, fechaUltimoCierre: '', ultimoEnvioWA: '', notas: 'Sin cebolla' },
      { id: 'CLI-003', nombre: 'Carlos Hernández', empresa: 'Almacén Norte', telefono: '8111223344', activo: true, cicloActual: 1, fechaUltimoCierre: '', ultimoEnvioWA: '', notas: '' }
    ] : [],
    productos: [
      { id: 'PRD-001', nombre: 'Comida Corrida', categoria: 'Comidas', precio: 85, icono: '🍲', activo: true, orden: 1 },
      { id: 'PRD-002', nombre: 'Guisado del Día', categoria: 'Comidas', precio: 70, icono: '🍛', activo: true, orden: 2 },
      { id: 'PRD-003', nombre: 'Chilaquiles con Pollo', categoria: 'Comidas', precio: 75, icono: '🌶️', activo: true, orden: 3 },
      { id: 'PRD-004', nombre: 'Desayuno Completo', categoria: 'Comidas', precio: 80, icono: '🍳', activo: true, orden: 4 },
      { id: 'PRD-005', nombre: 'Orden de Tacos (3)', categoria: 'Comidas', precio: 55, icono: '🌮', activo: true, orden: 5 },
      { id: 'PRD-006', nombre: 'Agua de Sabor 1 Litro', categoria: 'Bebidas', precio: 25, icono: '🧃', activo: true, orden: 6 },
      { id: 'PRD-007', nombre: 'Agua de Sabor 1/2 Litro', categoria: 'Bebidas', precio: 15, icono: '🥤', activo: true, orden: 7 },
      { id: 'PRD-008', nombre: 'Refresco 600 ml', categoria: 'Bebidas', precio: 22, icono: '🍾', activo: true, orden: 8 },
      { id: 'PRD-009', nombre: 'Café de Olla', categoria: 'Bebidas', precio: 18, icono: '☕', activo: true, orden: 9 },
      { id: 'PRD-010', nombre: 'Orden Extra de Tortillas', categoria: 'Extras', precio: 10, icono: '🫓', activo: true, orden: 10 },
      { id: 'PRD-011', nombre: 'Arroz o Frijoles Extra', categoria: 'Extras', precio: 20, icono: '🍚', activo: true, orden: 11 },
      { id: 'PRD-012', nombre: 'Postre del Día', categoria: 'Postres', precio: 25, icono: '🍮', activo: true, orden: 12 }
    ],
    movimientosHoy: [],
    movimientosAbiertos: [],
    cierresRecientes: []
  };
}

function cargarDesdeAlmacenamiento() {
  try {
    const c = JSON.parse(localStorage.getItem(STORAGE_KEYS.CONN) || 'null');
    if (c) APP.conn = Object.assign({ apiUrl: '', clave: '', demoMode: false }, c);
  } catch (e) {}

  try {
    const b = JSON.parse(localStorage.getItem(STORAGE_KEYS.BASE) || 'null');
    APP.base = b || crearBasePorDefecto(APP.conn.demoMode);
  } catch (e) {
    APP.base = crearBasePorDefecto(APP.conn.demoMode);
  }

  try {
    const q = JSON.parse(localStorage.getItem(STORAGE_KEYS.QUEUE) || '[]');
    APP.queue = Array.isArray(q) ? q : [];
  } catch (e) {
    APP.queue = [];
  }
}

function guardarConexionLocal() {
  localStorage.setItem(STORAGE_KEYS.CONN, JSON.stringify(APP.conn));
}

function guardarBaseLocal() {
  localStorage.setItem(STORAGE_KEYS.BASE, JSON.stringify(APP.base));
}

function guardarColaLocal() {
  localStorage.setItem(STORAGE_KEYS.QUEUE, JSON.stringify(APP.queue));
}

// ============================================================================
// MOTOR OFFLINE: REPLAY DETERMINÍSTICO DE BASE + COLA PENDIENTE
// ============================================================================

function recalcularVistaLocal() {
  const base = APP.base || crearBasePorDefecto(false);
  const hoy = fechaYmdLocal();

  // Clonar snapshot base
  const config = Object.assign({}, base.config || {});
  const clientes = (base.clientes || []).map(function(c) { return Object.assign({}, c); });
  const productos = (base.productos || []).map(function(p) { return Object.assign({}, p); });
  const movsAbiertos = (base.movimientosAbiertos || []).map(function(m) { return Object.assign({}, m); });
  const cierres = (base.cierresRecientes || []).map(function(ci) { return Object.assign({}, ci); });

  // Asegurar lista de movimientos de hoy sin duplicar
  const movsMap = {};
  movsAbiertos.forEach(function(m) { movsMap[m.id] = m; });
  (base.movimientosHoy || []).forEach(function(m) {
    if (!movsMap[m.id]) movsMap[m.id] = Object.assign({}, m);
  });

  // Aplicar operaciones pendientes de la cola en orden (FIFO)
  APP.queue.forEach(function(op) {
    const d = op.data || {};
    const fh = op.fechaHoraLocal || ahoraIsoLocal();
    const fecha = fh.substring(0, 10);

    if (op.tipo === 'CLIENTE') {
      const targetId = d.id || d.tempId;
      const existente = clientes.find(function(c) { return c.id === targetId; });
      if (existente) {
        existente.nombre = d.nombre;
        existente.empresa = d.empresa || '';
        existente.telefono = limpiarTel(d.telefono);
        existente.notas = d.notas || '';
        existente.activo = d.activo !== false;
        existente._pendiente = true;
      } else {
        clientes.push({
          id: targetId,
          nombre: d.nombre,
          empresa: d.empresa || '',
          telefono: limpiarTel(d.telefono),
          activo: true,
          cicloActual: 1,
          fechaUltimoCierre: '',
          ultimoEnvioWA: '',
          notas: d.notas || '',
          _pendiente: true
        });
      }
    } else if (op.tipo === 'PRODUCTO') {
      const targetId = d.id || d.tempId;
      const existente = productos.find(function(p) { return p.id === targetId; });
      if (existente) {
        existente.nombre = d.nombre;
        existente.categoria = d.categoria || 'Comidas';
        existente.precio = roundMoney(d.precio);
        existente.icono = d.icono || '🍽️';
        existente.activo = d.activo !== false;
      } else {
        productos.push({
          id: targetId,
          nombre: d.nombre,
          categoria: d.categoria || 'Comidas',
          precio: roundMoney(d.precio),
          icono: d.icono || '🍽️',
          activo: true,
          orden: productos.length + 1
        });
      }
    } else if (op.tipo === 'CONSUMO') {
      const cli = clientes.find(function(c) { return c.id === d.idCliente; });
      if (!cli) return;
      (d.items || []).forEach(function(it, idx) {
        const cant = Math.max(1, parseInt(it.cantidad, 10) || 1);
        const precio = roundMoney(it.precio);
        const total = roundMoney(cant * precio);
        const mov = {
          id: op.txId + '-' + idx,
          fechaHora: fh,
          fecha: fecha,
          idCliente: cli.id,
          nombreCliente: cli.nombre,
          ciclo: cli.cicloActual || 1,
          tipo: 'CONSUMO',
          concepto: it.nombre,
          cantidad: cant,
          precioUnitario: precio,
          total: total,
          metodoPago: 'CREDITO',
          notas: d.notas || '',
          puedeAnular: true,
          _pendiente: true,
          _txId: op.txId
        };
        movsAbiertos.push(mov);
        movsMap[mov.id] = mov;
      });
    } else if (op.tipo === 'PAGO') {
      const cli = clientes.find(function(c) { return c.id === d.idCliente; });
      if (!cli) return;
      const cicloActual = cli.cicloActual || 1;
      // Calcular saldo actual antes del pago
      let cons = 0, abon = 0;
      movsAbiertos.forEach(function(m) {
        if (m.idCliente === cli.id && m.ciclo === cicloActual && !m._anulado) {
          if (m.tipo === 'CONSUMO') cons = roundMoney(cons + m.total);
          else if (m.tipo === 'ABONO') abon = roundMoney(abon + m.total);
        }
      });
      const saldoPrev = roundMoney(Math.max(0, cons - abon));
      const esLiq = d.liquidarTodo === true || (saldoPrev - roundMoney(d.monto)) <= 0.01;
      const monto = esLiq ? saldoPrev : Math.min(saldoPrev, roundMoney(d.monto));
      const metodo = String(d.metodoPago || 'EFECTIVO').toUpperCase();

      const mov = {
        id: op.txId,
        fechaHora: fh,
        fecha: fecha,
        idCliente: cli.id,
        nombreCliente: cli.nombre,
        ciclo: cicloActual,
        tipo: esLiq ? 'LIQUIDACION' : 'ABONO',
        concepto: esLiq ? ('Liquidación total al 100% (' + metodo + ')') : ('Abono parcial (' + metodo + ')'),
        cantidad: 1,
        precioUnitario: monto,
        total: monto,
        metodoPago: metodo,
        notas: '',
        puedeAnular: !esLiq,
        _pendiente: true,
        _txId: op.txId
      };
      movsAbiertos.push(mov);
      movsMap[mov.id] = mov;

      if (esLiq) {
        cierres.unshift({
          idCierre: 'TMP-' + op.txId,
          fechaCierre: fh,
          idCliente: cli.id,
          nombreCliente: cli.nombre,
          cicloCerrado: cicloActual,
          totalConsumido: cons,
          metodoPago: metodo
        });
        cli.cicloActual = cicloActual + 1;
        cli.fechaUltimoCierre = fh;
      }
    } else if (op.tipo === 'ANULAR') {
      movsAbiertos.forEach(function(m) {
        if (m.id === d.idMovimiento) m._anulado = true;
      });
      if (movsMap[d.idMovimiento]) movsMap[d.idMovimiento]._anulado = true;
    } else if (op.tipo === 'MARCAR_WA') {
      const cli = clientes.find(function(c) { return c.id === d.idCliente; });
      if (cli) cli.ultimoEnvioWA = d.fechaHora || fh;
    } else if (op.tipo === 'CONFIG') {
      Object.assign(config, d);
      if (d.WEBHOOK_URL !== undefined) {
        config.TIENE_WEBHOOK = Boolean(String(d.WEBHOOK_URL || '').trim());
      }
    }
  });

  // Recalcular totales por cliente desde movsAbiertos activos
  const movsActivos = movsAbiertos.filter(function(m) { return !m._anulado; });
  const clientesMap = {};
  clientes.forEach(function(c) {
    c.totalConsumido = 0;
    c.totalAbonado = 0;
    c.saldo = 0;
    c.cantidadMovimientos = 0;
    clientesMap[c.id] = c;
  });

  movsActivos.forEach(function(m) {
    const cli = clientesMap[m.idCliente];
    if (!cli || m.ciclo !== (cli.cicloActual || 1)) return;
    if (m.tipo === 'CONSUMO') {
      cli.totalConsumido = roundMoney(cli.totalConsumido + m.total);
      cli.cantidadMovimientos += 1;
    } else if (m.tipo === 'ABONO') {
      cli.totalAbonado = roundMoney(cli.totalAbonado + m.total);
      cli.cantidadMovimientos += 1;
    }
  });

  let totalPorCobrar = 0;
  let clientesConDeuda = 0;
  clientes.forEach(function(c) {
    c.saldo = roundMoney(Math.max(0, c.totalConsumido - c.totalAbonado));
    if (c.saldo > 0) {
      totalPorCobrar = roundMoney(totalPorCobrar + c.saldo);
      clientesConDeuda += 1;
    }
  });

  clientes.sort(function(a, b) { return a.nombre.localeCompare(b.nombre, 'es'); });
  productos.sort(function(a, b) {
    if ((a.orden || 999) !== (b.orden || 999)) return (a.orden || 999) - (b.orden || 999);
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  // Movimientos de hoy + resumen del día
  let vendidoHoy = 0;
  let cobradoHoy = 0;
  const movimientosHoy = [];
  Object.keys(movsMap).forEach(function(k) {
    const m = movsMap[k];
    if (m._anulado) return;
    if (String(m.fecha || '').substring(0, 10) !== hoy) return;
    if (m.tipo === 'CONSUMO') vendidoHoy = roundMoney(vendidoHoy + m.total);
    else if (m.tipo === 'ABONO' || m.tipo === 'LIQUIDACION') cobradoHoy = roundMoney(cobradoHoy + m.total);
    const cli = clientesMap[m.idCliente];
    m.puedeAnular = Boolean(cli && m.ciclo === (cli.cicloActual || 1) && m.tipo !== 'LIQUIDACION');
    movimientosHoy.push(m);
  });

  movimientosHoy.sort(function(a, b) {
    return String(b.fechaHora || '').localeCompare(String(a.fechaHora || ''));
  });

  APP.view = {
    hoy: hoy,
    config: config,
    clientes: clientes,
    productos: productos,
    movimientosHoy: movimientosHoy,
    movimientosAbiertos: movsActivos,
    cierresRecientes: cierres,
    resumen: {
      totalPorCobrar: totalPorCobrar,
      clientesConDeuda: clientesConDeuda,
      vendidoHoy: vendidoHoy,
      cobradoHoy: cobradoHoy
    }
  };
}

// ============================================================================
// COLA DE OPERACIONES Y SINCRONIZACIÓN CON GOOGLE APPS SCRIPT
// ============================================================================

function encolarOperacion(tipo, data) {
  const txId = 'TX-' + Date.now() + '-' + Math.floor(100 + Math.random() * 900);
  APP.queue.push({
    txId: txId,
    tipo: tipo,
    fechaHoraLocal: ahoraIsoLocal(),
    data: data
  });
  guardarColaLocal();
  recalcularVistaLocal();
  renderTodo();
  actualizarIndicadoresRed();

  // Si hay conexión y URL configurada, sincronizar inmediatamente en segundo plano
  if (APP.conn.apiUrl && navigator.onLine) {
    sincronizarAhora(true);
  }
  return txId;
}

async function llamarApi(action, payload) {
  if (!APP.conn.apiUrl) throw new Error('Sin URL de Google Sheets configurada.');
  const resp = await fetch(APP.conn.apiUrl, {
    method: 'POST',
    redirect: 'follow',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({
      action: action,
      clave: APP.conn.clave || '',
      payload: payload || {}
    })
  });
  if (!resp.ok) throw new Error('Error de red (HTTP ' + resp.status + ')');
  const json = await resp.json();
  if (!json.ok) throw new Error(json.error || 'Error del servidor');
  return json;
}

function clicSincronizar() {
  if (!APP.conn.apiUrl) {
    abrirModalConexion();
    return;
  }
  sincronizarAhora(false);
}

async function sincronizarAhora(silencioso) {
  if (!APP.conn.apiUrl) {
    if (!silencioso) abrirModalConexion();
    return;
  }
  if (!navigator.onLine) {
    actualizarIndicadoresRed();
    if (!silencioso) mostrarToast('📡 Sin internet. Se subirá automáticamente al volver la señal.', 'warn');
    return;
  }
  if (APP.sincronizando) return;

  APP.sincronizando = true;
  actualizarIndicadoresRed();

  try {
    if (APP.queue.length > 0) {
      const lote = APP.queue.slice();
      const res = await llamarApi('sincronizarLote', { operaciones: lote });

      // Quitar de la cola las operaciones que se procesaron con éxito
      const procesadasOk = {};
      (res.resultados || []).forEach(function(r) {
        if (r.ok) procesadasOk[r.txId] = true;
      });

      const idMapClientes = res.idMapClientes || {};
      APP.queue = APP.queue.filter(function(op) { return !procesadasOk[op.txId]; });
      // Actualizar cualquier referencia temporal si quedó algo pendiente
      APP.queue.forEach(function(op) {
        if (op.data && op.data.idCliente && idMapClientes[op.data.idCliente]) {
          op.data.idCliente = idMapClientes[op.data.idCliente];
        }
      });
      if (APP.clienteSeleccionadoId && idMapClientes[APP.clienteSeleccionadoId]) {
        APP.clienteSeleccionadoId = idMapClientes[APP.clienteSeleccionadoId];
      }
      if (APP.clienteCuentaAbiertaId && idMapClientes[APP.clienteCuentaAbiertaId]) {
        APP.clienteCuentaAbiertaId = idMapClientes[APP.clienteCuentaAbiertaId];
      }

      guardarColaLocal();

      if (res.estado) {
        APP.base = res.estado;
        guardarBaseLocal();
      }

      const fallidas = (res.resultados || []).filter(function(r) { return !r.ok; });
      if (fallidas.length > 0) {
        mostrarToast('⚠️ ' + fallidas.length + ' movimiento(s) no se pudieron subir: ' + fallidas[0].error, 'error');
      } else if (!silencioso) {
        mostrarToast('✅ Todo sincronizado con Google Sheets', 'success');
      }
    } else {
      const res = await llamarApi('estado', {});
      APP.base = res;
      guardarBaseLocal();
      if (!silencioso) mostrarToast('✅ Datos actualizados desde Google Sheets', 'success');
    }

    recalcularVistaLocal();
    renderTodo();

    // Si estaba abierto un estado de cuenta, refrescarlo
    if (document.getElementById('modalEstadoCuenta').classList.contains('open') && APP.clienteCuentaAbiertaId) {
      renderModalEstadoCuenta(APP.clienteCuentaAbiertaId);
    }
  } catch (err) {
    if (!silencioso) {
      mostrarToast('No se pudo conectar: ' + (err.message || err), 'error');
    }
  } finally {
    APP.sincronizando = false;
    actualizarIndicadoresRed();
  }
}

function actualizarIndicadoresRed() {
  const pill = document.getElementById('syncPill');
  const offWrap = document.getElementById('bannerOfflineWrap');
  const offTxt = document.getElementById('bannerOfflineTexto');
  const btnReintentar = document.getElementById('btnReintentarSync');
  const pendientes = APP.queue.length;

  if (!APP.conn.apiUrl) {
    pill.className = 'sync-pill disconnected';
    pill.textContent = APP.conn.demoMode ? '🧪 Modo Demo' : '🔗 Conectar Sheets';
    offWrap.style.display = 'none';
    return;
  }

  if (APP.sincronizando) {
    pill.className = 'sync-pill pending';
    pill.textContent = pendientes > 0 ? ('🔄 Subiendo (' + pendientes + ')...') : '🔄 Sincronizando...';
  } else if (!navigator.onLine) {
    pill.className = 'sync-pill offline';
    pill.textContent = pendientes > 0 ? ('📡 Sin red (' + pendientes + ')') : '📡 Sin internet';
  } else if (pendientes > 0) {
    pill.className = 'sync-pill pending';
    pill.textContent = '⏳ Pendientes (' + pendientes + ')';
  } else {
    pill.className = 'sync-pill online';
    pill.textContent = '🟢 Sincronizado';
  }

  if (!navigator.onLine) {
    offWrap.style.display = 'block';
    offTxt.textContent = pendientes > 0
      ? '📡 Sin internet: tienes ' + pendientes + ' registro(s) guardados en este dispositivo. Se subirán solos a Google Sheets al volver la señal.'
      : '📡 Sin internet: puedes seguir anotando comidas normalmente. Todo se guarda en este dispositivo y se sube solo al volver la señal.';
    btnReintentar.style.display = 'none';
  } else if (pendientes > 0 && !APP.sincronizando) {
    offWrap.style.display = 'block';
    offTxt.textContent = '⏳ Tienes ' + pendientes + ' registro(s) pendientes por subir a Google Sheets.';
    btnReintentar.style.display = 'inline-flex';
  } else {
    offWrap.style.display = 'none';
  }
}

// ============================================================================
// CONEXIÓN CON GOOGLE SHEETS Y ENLACE MÁGICO
// ============================================================================

function abrirModalConexion() {
  document.getElementById('connApiUrl').value = APP.conn.apiUrl || '';
  document.getElementById('connClave').value = APP.conn.clave || '';
  document.getElementById('connStatusMsg').textContent = '';
  abrirModal('modalConexion');
}

async function probarYGuardarConexion() {
  const url = document.getElementById('connApiUrl').value.trim();
  const clave = document.getElementById('connClave').value.trim();
  const msgEl = document.getElementById('connStatusMsg');

  if (!url || !url.startsWith('https://')) {
    msgEl.style.color = 'var(--red)';
    msgEl.textContent = 'Pega la URL completa de Google Apps Script (empieza con https://script.google.com/...).';
    return;
  }
  if (url.indexOf('docs.google.com/spreadsheets') !== -1) {
    msgEl.style.color = 'var(--red)';
    msgEl.textContent = '⚠️ Esa es la URL de tu hoja de Google Sheets. Aquí va la URL de Apps Script (empieza con https://script.google.com/macros/s/... y termina en /exec).';
    return;
  }

  msgEl.style.color = 'var(--blue)';
  msgEl.textContent = '🔄 Probando conexión con Google Sheets...';

  const prevConn = Object.assign({}, APP.conn);
  APP.conn = { apiUrl: url, clave: clave, demoMode: false };

  try {
    const res = await llamarApi('estado', {});
    guardarConexionLocal();
    APP.base = res;
    guardarBaseLocal();
    recalcularVistaLocal();
    renderTodo();
    actualizarIndicadoresRed();
    cerrarModal('modalConexion');
    mostrarToast('🎉 ¡Conectado correctamente con Google Sheets!', 'success');
  } catch (err) {
    APP.conn = prevConn;
    msgEl.style.color = 'var(--red)';
    msgEl.textContent = '❌ No se pudo conectar: ' + (err.message || err);
  }
}

function usarModoDemoLocal() {
  APP.conn.demoMode = true;
  guardarConexionLocal();
  if (!APP.base || !APP.base.clientes.length) {
    APP.base = crearBasePorDefecto(true);
    guardarBaseLocal();
  }
  recalcularVistaLocal();
  renderTodo();
  actualizarIndicadoresRed();
  cerrarModal('modalConexion');
  mostrarToast('🧪 Modo prueba local activado. Cuando quieras conecta tu Google Sheets en Ajustes.', 'success');
}

function copiarEnlaceMagico() {
  if (!APP.conn.apiUrl) {
    mostrarToast('Primero conecta tu Google Sheets.', 'error');
    return;
  }
  const baseUrl = window.location.origin + window.location.pathname;
  const params = new URLSearchParams();
  params.set('api', APP.conn.apiUrl);
  if (APP.conn.clave) params.set('clave', APP.conn.clave);
  copiarTexto(baseUrl + '?' + params.toString());
  mostrarToast('🔗 Enlace mágico copiado. ¡Mándalo al WhatsApp de la señora!', 'success');
}

// ============================================================================
// RENDER PRINCIPAL Y NAVEGACIÓN
// ============================================================================

function renderTodo() {
  if (!APP.view) return;
  const v = APP.view;

  document.getElementById('headerNombreCocina').textContent = v.config.NOMBRE_COCINA || 'Mi Cocina';
  const sub = APP.base && APP.base.sincronizadoEn
    ? 'Última sync: ' + APP.base.sincronizadoEn.substring(11, 16)
    : 'Hoy: ' + formatearFechaLarga(v.hoy);
  document.getElementById('headerSubtitulo').textContent = sub;

  const badge = document.getElementById('badgeDeudores');
  if (v.resumen.clientesConDeuda > 0) {
    badge.textContent = v.resumen.clientesConDeuda;
    badge.style.display = 'inline-flex';
  } else {
    badge.style.display = 'none';
  }

  if (APP.clienteSeleccionadoId && !buscarClientePorId(APP.clienteSeleccionadoId)) {
    APP.clienteSeleccionadoId = null;
  }

  renderSelectorClientes();
  renderCategoriasYProductosPos();
  renderTicket();
  renderMovimientosHoy();
  renderCuentas();
  renderCatalogoClientes();
  renderCatalogoProductos();
}

function cambiarTab(tab) {
  APP.tabActual = tab;
  document.querySelectorAll('.nav-btn').forEach(function(btn) {
    btn.classList.toggle('active', btn.dataset.tab === tab);
  });
  document.querySelectorAll('.section').forEach(function(sec) {
    sec.classList.toggle('active', sec.id === 'sec-' + tab);
  });
  actualizarBarraMovil();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

// ============================================================================
// SECCIÓN 1: ANOTAR CONSUMO (POS)
// ============================================================================

function renderSelectorClientes() {
  const selBox = document.getElementById('personaSeleccionadaBox');
  const listBox = document.getElementById('selectorPersonaBox');
  const clienteSel = buscarClientePorId(APP.clienteSeleccionadoId);

  if (clienteSel) {
    selBox.style.display = 'block';
    listBox.style.display = 'none';
    selBox.innerHTML =
      '<div class="selected-person-banner">' +
        '<div>' +
          '<div style="font-size:13px; font-weight:800; color:var(--green-dark);">✅ ANOTANDO A:</div>' +
          '<div style="font-size:21px; font-weight:900;">' + esc(clienteSel.nombre) + '</div>' +
          '<div style="font-size:15px; color:var(--text-muted);">' +
            (clienteSel.empresa ? esc(clienteSel.empresa) + ' • ' : '') +
            'Cuenta actual: <b>$' + fmtMoney(clienteSel.saldo) + '</b>' +
          '</div>' +
        '</div>' +
        '<button class="btn btn-soft btn-sm" onclick="deseleccionarCliente()">🔄 Cambiar</button>' +
      '</div>';
    return;
  }

  selBox.style.display = 'none';
  listBox.style.display = 'block';

  const q = normalizarTexto(document.getElementById('buscarClientePos').value);
  const filtrados = APP.view.clientes.filter(function(c) {
    if (c.activo === false) return false;
    if (!q) return true;
    return normalizarTexto(c.nombre + ' ' + c.empresa + ' ' + c.telefono).indexOf(q) !== -1;
  });

  const grid = document.getElementById('gridClientesPos');
  if (!filtrados.length) {
    grid.innerHTML =
      '<div class="empty-box" style="grid-column:1/-1; padding:16px;">' +
        'No se encontró esa persona.<br>' +
        '<button class="btn btn-primary btn-sm" style="margin-top:10px;" onclick="abrirModalClienteConNombre()">➕ Agregar persona nueva</button>' +
      '</div>';
    return;
  }

  grid.innerHTML = filtrados.map(function(c) {
    const deudaTxt = c.saldo > 0 ? ('Debe: $' + fmtMoney(c.saldo)) : 'Al corriente ($0)';
    return (
      '<button type="button" class="client-chip" onclick="seleccionarCliente(\'' + escAttr(c.id) + '\')">' +
        '<span class="client-chip-name">' + esc(c.nombre) + '</span>' +
        (c.empresa ? '<span class="client-chip-sub">🏢 ' + esc(c.empresa) + '</span>' : '') +
        '<span class="client-chip-debt" style="' + (c.saldo === 0 ? 'color:var(--green);' : '') + '">' + deudaTxt + '</span>' +
      '</button>'
    );
  }).join('');
}

function seleccionarCliente(id) {
  APP.clienteSeleccionadoId = id;
  document.getElementById('buscarClientePos').value = '';
  renderSelectorClientes();
  renderTicket();
}

function deseleccionarCliente() {
  APP.clienteSeleccionadoId = null;
  renderSelectorClientes();
  renderTicket();
  setTimeout(function() {
    const inp = document.getElementById('buscarClientePos');
    if (inp) inp.focus();
  }, 50);
}

function renderCategoriasYProductosPos() {
  const activos = APP.view.productos.filter(function(p) { return p.activo !== false; });
  const cats = ['Todos'];
  activos.forEach(function(p) {
    if (p.categoria && cats.indexOf(p.categoria) === -1) cats.push(p.categoria);
  });
  if (cats.indexOf(APP.categoriaPos) === -1) APP.categoriaPos = 'Todos';

  document.getElementById('catPillsPos').innerHTML = cats.map(function(cat) {
    const cls = cat === APP.categoriaPos ? 'cat-pill active' : 'cat-pill';
    return '<button type="button" class="' + cls + '" onclick="seleccionarCategoriaPos(\'' + escAttr(cat) + '\')">' + esc(cat) + '</button>';
  }).join('');

  const filtrados = activos.filter(function(p) {
    return APP.categoriaPos === 'Todos' || p.categoria === APP.categoriaPos;
  });

  const grid = document.getElementById('gridProductosPos');
  if (!filtrados.length) {
    grid.innerHTML = '<div class="empty-box" style="grid-column:1/-1;">No hay platillos en esta categoría.</div>';
    return;
  }

  grid.innerHTML = filtrados.map(function(p) {
    const itemCart = APP.carrito.find(function(i) { return i.key === p.id; });
    const qty = itemCart ? itemCart.cantidad : 0;
    return (
      '<button type="button" class="product-card' + (qty > 0 ? ' in-cart' : '') + '" onclick="agregarProductoAlCarrito(\'' + escAttr(p.id) + '\')">' +
        (qty > 0 ? '<span class="product-qty-badge">' + qty + '</span>' : '') +
        '<div class="product-emoji">' + esc(p.icono || '🍽️') + '</div>' +
        '<div class="product-name">' + esc(p.nombre) + '</div>' +
        '<div class="product-price">$' + fmtMoney(p.precio) + '</div>' +
      '</button>'
    );
  }).join('');
}

function seleccionarCategoriaPos(cat) {
  APP.categoriaPos = cat;
  renderCategoriasYProductosPos();
}

function agregarProductoAlCarrito(idProducto) {
  const prd = APP.view.productos.find(function(p) { return p.id === idProducto; });
  if (!prd) return;
  const existente = APP.carrito.find(function(i) { return i.key === prd.id; });
  if (existente) existente.cantidad += 1;
  else APP.carrito.push({ key: prd.id, idProducto: prd.id, nombre: prd.nombre, precio: prd.precio, cantidad: 1 });
  renderCategoriasYProductosPos();
  renderTicket();
}

function cambiarCantidadCarrito(key, delta) {
  const idx = APP.carrito.findIndex(function(i) { return i.key === key; });
  if (idx === -1) return;
  APP.carrito[idx].cantidad += delta;
  if (APP.carrito[idx].cantidad <= 0) APP.carrito.splice(idx, 1);
  renderCategoriasYProductosPos();
  renderTicket();
}

function limpiarCarrito() {
  APP.carrito = [];
  document.getElementById('ticketNotas').value = '';
  renderCategoriasYProductosPos();
  renderTicket();
}

function abrirModalConceptoLibre() {
  document.getElementById('libreNombre').value = '';
  document.getElementById('librePrecio').value = '';
  abrirModal('modalConceptoLibre');
  setTimeout(function() { document.getElementById('libreNombre').focus(); }, 100);
}

function agregarConceptoLibre() {
  const nombre = document.getElementById('libreNombre').value.trim() || 'Consumo extra';
  const precio = parseFloat(document.getElementById('librePrecio').value);
  if (!precio || precio <= 0) {
    mostrarToast('Escribe un precio mayor a $0', 'error');
    return;
  }
  APP.carrito.push({
    key: 'LIBRE-' + Date.now(),
    idProducto: 'LIBRE',
    nombre: nombre,
    precio: roundMoney(precio),
    cantidad: 1
  });
  cerrarModal('modalConceptoLibre');
  renderTicket();
  mostrarToast('Agregado: ' + nombre + ' ($' + fmtMoney(precio) + ')', 'success');
}

function calcularTotalCarrito() {
  return APP.carrito.reduce(function(acc, item) { return acc + (item.precio * item.cantidad); }, 0);
}

function renderTicket() {
  const cont = document.getElementById('ticketContenido');
  const btnGuardar = document.getElementById('btnGuardarConsumo');
  const btnLimpiar = document.getElementById('btnLimpiarCarrito');
  const notasWrap = document.getElementById('ticketNotasWrap');
  const cliente = buscarClientePorId(APP.clienteSeleccionadoId);
  const totalPedido = calcularTotalCarrito();

  btnLimpiar.style.display = APP.carrito.length ? 'inline-flex' : 'none';
  notasWrap.style.display = APP.carrito.length ? 'block' : 'none';

  if (!APP.carrito.length) {
    cont.innerHTML =
      '<div class="empty-box" style="padding:18px 10px;">' +
        '<span class="empty-emoji">🛒</span>' +
        (cliente ? 'Toca los platillos que pidió <b>' + esc(cliente.nombre) + '</b>.' : 'Primero elige a la persona arriba y luego toca lo que pidió.') +
      '</div>';
    btnGuardar.disabled = true;
    btnGuardar.textContent = '✅ GUARDAR EN SU CUENTA';
    actualizarBarraMovil();
    return;
  }

  const itemsHtml = APP.carrito.map(function(item) {
    return (
      '<div class="cart-item">' +
        '<div class="cart-item-info">' +
          '<div class="cart-item-title">' + esc(item.nombre) + '</div>' +
          '<div class="cart-item-sub">$' + fmtMoney(item.precio) + ' c/u • <b>$' + fmtMoney(item.precio * item.cantidad) + '</b></div>' +
        '</div>' +
        '<div class="qty-controls">' +
          '<button type="button" class="qty-btn" onclick="cambiarCantidadCarrito(\'' + escAttr(item.key) + '\', -1)">−</button>' +
          '<span class="qty-val">' + item.cantidad + '</span>' +
          '<button type="button" class="qty-btn" onclick="cambiarCantidadCarrito(\'' + escAttr(item.key) + '\', 1)">+</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');

  const saldoAnterior = cliente ? cliente.saldo : 0;
  cont.innerHTML =
    '<div class="cart-list">' + itemsHtml + '</div>' +
    '<div class="ticket-totals">' +
      '<div class="total-row"><span>Consumo de ahorita:</span><b>$' + fmtMoney(totalPedido) + '</b></div>' +
      (cliente
        ? '<div class="total-row" style="color:var(--text-muted);"><span>Cuenta anterior:</span><span>$' + fmtMoney(saldoAnterior) + '</span></div>' +
          '<div class="total-row big"><span>Nueva cuenta:</span><span>$' + fmtMoney(saldoAnterior + totalPedido) + '</span></div>'
        : '<div class="badge badge-amber" style="margin-top:8px; font-size:15px;">⚠️ Falta elegir a la persona arriba</div>') +
    '</div>';

  btnGuardar.disabled = !(cliente && APP.carrito.length);
  btnGuardar.textContent = cliente
    ? '✅ ANOTAR $' + fmtMoney(totalPedido) + ' A ' + cliente.nombre.toUpperCase()
    : '⬆️ PRIMERO ELIGE A LA PERSONA';

  actualizarBarraMovil();
}

function actualizarBarraMovil() {
  const bar = document.getElementById('mobileCheckoutBar');
  const cliente = buscarClientePorId(APP.clienteSeleccionadoId);
  const total = calcularTotalCarrito();

  if (APP.tabActual === 'anotar' && APP.carrito.length > 0) {
    bar.classList.add('visible');
    document.getElementById('mobileBarPersona').textContent = cliente ? ('Para: ' + cliente.nombre) : '⚠️ Falta elegir persona';
    document.getElementById('mobileBarTotal').textContent = '$' + fmtMoney(total);
    document.getElementById('mobileBarBtn').textContent = cliente ? '✅ Guardar' : '⬆️ Elegir';
  } else {
    bar.classList.remove('visible');
  }
}

function irAlTicketYGuardar() {
  if (!APP.clienteSeleccionadoId) {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    mostrarToast('Elige primero a la persona en el Paso 1', 'error');
    return;
  }
  guardarConsumoPos();
}

function guardarConsumoPos() {
  const cliente = buscarClientePorId(APP.clienteSeleccionadoId);
  if (!cliente || !APP.carrito.length) return;

  const total = calcularTotalCarrito();
  const payload = {
    idCliente: cliente.id,
    notas: document.getElementById('ticketNotas').value.trim(),
    items: APP.carrito.map(function(i) {
      return { idProducto: i.idProducto, nombre: i.nombre, precio: i.precio, cantidad: i.cantidad };
    })
  };

  APP.carrito = [];
  APP.clienteSeleccionadoId = null;
  document.getElementById('ticketNotas').value = '';

  encolarOperacion('CONSUMO', payload);
  mostrarToast(
    navigator.onLine && APP.conn.apiUrl
      ? '✅ Anotado a ' + cliente.nombre + ' (+$' + fmtMoney(total) + ')'
      : '💾 Guardado en dispositivo para ' + cliente.nombre + ' (+$' + fmtMoney(total) + ')',
    'success'
  );
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderMovimientosHoy() {
  document.getElementById('lblVendidoHoy').textContent = '$' + fmtMoney(APP.view.resumen.vendidoHoy) + ' hoy';
  const cont = document.getElementById('listaMovimientosHoy');
  const lista = APP.view.movimientosHoy || [];

  if (!lista.length) {
    cont.innerHTML = '<div class="empty-box" style="padding:14px;">Todavía no hay movimientos anotados hoy.</div>';
    return;
  }

  cont.innerHTML = lista.slice(0, 14).map(function(m) {
    const esPago = m.tipo === 'ABONO' || m.tipo === 'LIQUIDACION';
    const hora = String(m.fechaHora || '').substring(11, 16);
    const cantTxt = m.cantidad > 1 ? (m.cantidad + 'x ') : '';
    const cls = m._pendiente ? ' is-pending' : (esPago ? ' is-abono' : '');
    return (
      '<div class="mov-row' + cls + '">' +
        '<div>' +
          '<div style="font-weight:800; font-size:15px;">' +
            esc(m.nombreCliente) +
            ' <span style="color:var(--text-muted); font-weight:600; font-size:13px;">• ' + hora + '</span>' +
            (m._pendiente ? ' <span class="badge badge-amber" style="font-size:11px;">⏳ Por subir</span>' : '') +
          '</div>' +
          '<div style="font-size:14px; color:var(--text-muted);">' + esc(cantTxt + m.concepto) + '</div>' +
        '</div>' +
        '<div style="display:flex; align-items:center; gap:8px;">' +
          '<b style="font-size:16px; color:' + (esPago ? 'var(--green-dark)' : 'var(--text)') + ';">' +
            (esPago ? '−' : '+') + '$' + fmtMoney(m.total) +
          '</b>' +
          (m.puedeAnular
            ? '<button class="btn btn-danger-soft btn-sm" style="padding:5px 9px; min-height:36px;" onclick="confirmarAnularMovimiento(\'' + escAttr(m.id) + '\', \'' + escAttr(m.concepto + ' de ' + m.nombreCliente) + '\', \'' + escAttr(m._txId || '') + '\')" title="Cancelar">✕</button>'
            : '') +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function confirmarAnularMovimiento(idMov, descripcion, txIdPendiente) {
  if (!confirm('¿Seguro que quieres cancelar "' + descripcion + '"?')) return;

  // Si todavía no se subía al servidor (está en cola local), lo quitamos directo de la cola
  if (txIdPendiente) {
    const opIdx = APP.queue.findIndex(function(o) { return o.txId === txIdPendiente; });
    if (opIdx !== -1) {
      const op = APP.queue[opIdx];
      if (op.tipo === 'CONSUMO' && Array.isArray(op.data.items) && op.data.items.length > 1) {
        // Quitar solo el item correspondiente
        const idxStr = String(idMov).split('-').pop();
        const itemIdx = parseInt(idxStr, 10);
        if (!isNaN(itemIdx)) op.data.items.splice(itemIdx, 1);
      } else {
        APP.queue.splice(opIdx, 1);
      }
      guardarColaLocal();
      recalcularVistaLocal();
      renderTodo();
      actualizarIndicadoresRed();
      mostrarToast('Movimiento cancelado.', 'success');
      return;
    }
  }

  encolarOperacion('ANULAR', { idMovimiento: idMov });
  mostrarToast('Se canceló: ' + descripcion, 'success');
}

// ============================================================================
// SECCIÓN 2: CUENTAS, ESTADO DE CUENTA Y COBRO (FUNCIONA INCLUSO OFFLINE)
// ============================================================================

function setFiltroCuentas(f) {
  APP.filtroCuentas = f;
  document.getElementById('filtroCuentasDeuda').classList.toggle('active', f === 'DEUDA');
  document.getElementById('filtroCuentasTodos').classList.toggle('active', f === 'TODOS');
  document.getElementById('filtroCuentasCero').classList.toggle('active', f === 'CERO');
  renderCuentas();
}

function renderCuentas() {
  document.getElementById('statTotalPorCobrar').textContent = '$' + fmtMoney(APP.view.resumen.totalPorCobrar);
  document.getElementById('statDeudores').textContent = APP.view.resumen.clientesConDeuda;
  document.getElementById('statCobradoHoy').textContent = '$' + fmtMoney(APP.view.resumen.cobradoHoy);

  const q = normalizarTexto(document.getElementById('buscarCuentas').value);
  const lista = APP.view.clientes.filter(function(c) {
    if (APP.filtroCuentas === 'DEUDA' && c.saldo <= 0) return false;
    if (APP.filtroCuentas === 'CERO' && c.saldo > 0) return false;
    if (q && normalizarTexto(c.nombre + ' ' + c.empresa + ' ' + c.telefono).indexOf(q) === -1) return false;
    return true;
  }).sort(function(a, b) {
    if (b.saldo !== a.saldo) return b.saldo - a.saldo;
    return a.nombre.localeCompare(b.nombre, 'es');
  });

  const cont = document.getElementById('listaCuentas');
  if (!lista.length) {
    cont.innerHTML =
      '<div class="card empty-box">' +
        '<span class="empty-emoji">🎉</span>' +
        (APP.filtroCuentas === 'DEUDA' ? '¡Nadie tiene saldo pendiente!' : 'No se encontraron cuentas.') +
      '</div>';
    return;
  }

  cont.innerHTML = lista.map(function(c) {
    const tieneDeuda = c.saldo > 0;
    const cierreTxt = c.fechaUltimoCierre
      ? 'Último cierre 100%: ' + formatearFechaCorta(c.fechaUltimoCierre.substring(0, 10))
      : 'Sin cierres previos';
    const waTxt = c.ultimoEnvioWA ? (' • WA: ' + formatearFechaCorta(c.ultimoEnvioWA.substring(0, 10))) : '';
    return (
      '<div class="account-row ' + (tieneDeuda ? 'has-debt' : 'paid-up') + '">' +
        '<div class="account-main">' +
          '<div class="account-name">' + esc(c.nombre) + '</div>' +
          '<div class="account-meta">' +
            (c.empresa ? '🏢 ' + esc(c.empresa) + ' • ' : '') +
            (c.telefono ? '📱 ' + esc(c.telefono) : '<span style="color:var(--red); font-weight:700;">⚠️ Sin WhatsApp</span>') +
          '</div>' +
          '<div class="account-meta" style="font-size:13px; margin-top:4px;">' + cierreTxt + waTxt + '</div>' +
        '</div>' +
        '<div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">' +
          '<div class="account-amount' + (!tieneDeuda ? ' zero' : '') + '">$' + fmtMoney(c.saldo) + '</div>' +
          '<button class="btn ' + (tieneDeuda ? 'btn-primary' : 'btn-soft') + ' btn-sm" onclick="abrirEstadoCuenta(\'' + escAttr(c.id) + '\')">' +
            (tieneDeuda ? '📋 Ver cuenta y cobrar' : '📋 Ver historial') +
          '</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function construirEstadoCuentaLocal(idCliente) {
  const c = buscarClientePorId(idCliente);
  if (!c) return null;
  const ciclo = c.cicloActual || 1;
  const movs = (APP.view.movimientosAbiertos || []).filter(function(m) {
    return m.idCliente === c.id && m.ciclo === ciclo && !m._anulado;
  });
  const cierres = (APP.view.cierresRecientes || []).filter(function(ci) {
    return ci.idCliente === c.id;
  });

  const mensaje = construirMensajeWhatsAppLocal(c, movs, c.totalConsumido, c.totalAbonado, c.saldo, APP.view.config);
  const waUrl = construirUrlWhatsAppLocal(c.telefono, mensaje, APP.view.config.CODIGO_PAIS || '52');

  return {
    cliente: c,
    movimientos: movs,
    historialCierres: cierres,
    totalConsumido: c.totalConsumido,
    totalAbonado: c.totalAbonado,
    saldo: c.saldo,
    mensajeWhatsApp: mensaje,
    waUrl: waUrl
  };
}

function abrirEstadoCuenta(idCliente) {
  APP.clienteCuentaAbiertaId = idCliente;
  renderModalEstadoCuenta(idCliente);
  abrirModal('modalEstadoCuenta');
}

function renderModalEstadoCuenta(idCliente, reciboPago) {
  const ec = construirEstadoCuentaLocal(idCliente);
  if (!ec) return;
  const c = ec.cliente;

  document.getElementById('ecNombre').textContent = c.nombre;
  document.getElementById('ecSubtitulo').textContent =
    (c.empresa ? c.empresa + ' • ' : '') + (c.telefono ? 'WhatsApp: ' + c.telefono : 'Sin teléfono');

  let html = '';

  if (reciboPago) {
    html +=
      '<div class="card" style="background:var(--green-soft); border-color:var(--green);">' +
        '<div style="font-size:18px; font-weight:900; color:var(--green-dark); margin-bottom:8px;">🎉 ' + esc(reciboPago.mensaje) + '</div>' +
        (reciboPago.waReciboUrl
          ? '<a class="btn btn-wa btn-sm" href="' + esc(reciboPago.waReciboUrl) + '" target="_blank">📲 Enviar comprobante por WhatsApp</a>'
          : '') +
      '</div>';
  }

  const desdeTxt = c.fechaUltimoCierre
    ? 'Consumos desde su última cuenta cerrada al 100% (' + formatearFechaCorta(c.fechaUltimoCierre.substring(0, 10)) + ') hasta hoy'
    : 'Consumos acumulados desde el inicio hasta hoy';

  html +=
    '<div class="card" style="background:#FFFDF9; border-color:var(--primary-soft);">' +
      '<div style="font-size:14px; font-weight:700; color:var(--text-muted); margin-bottom:6px;">📅 ' + desdeTxt + '</div>' +
      '<div class="flex-between">' +
        '<div>' +
          '<div style="font-size:15px; color:var(--text-muted);">Consumido: <b>$' + fmtMoney(ec.totalConsumido) + '</b></div>' +
          (ec.totalAbonado > 0 ? '<div style="font-size:15px; color:var(--green-dark);">Abonos parciales: <b>−$' + fmtMoney(ec.totalAbonado) + '</b></div>' : '') +
        '</div>' +
        '<div style="text-align:right;">' +
          '<div style="font-size:13px; font-weight:800; color:var(--text-muted);">SALDO PENDIENTE</div>' +
          '<div style="font-size:34px; font-weight:900; color:' + (ec.saldo > 0 ? 'var(--primary-dark)' : 'var(--green)') + ';">$' + fmtMoney(ec.saldo) + '</div>' +
        '</div>' +
      '</div>' +
    '</div>';

  if (ec.saldo > 0) {
    html +=
      '<div class="card" style="border-color:#86EFAC; background:#F0FDF4;">' +
        '<h4 style="margin:0 0 12px; font-size:18px; color:var(--green-dark);">💰 Registrar pago o mandar cuenta</h4>' +
        '<div class="grid-2" style="margin-bottom:12px;">' +
          '<div>' +
            '<label class="form-label" style="font-size:14px;">¿Cómo pagó?</label>' +
            '<select id="pagoMetodo" class="select" style="padding:10px 12px; font-size:16px;">' +
              '<option value="EFECTIVO">💵 Efectivo</option>' +
              '<option value="TRANSFERENCIA">🏦 Transferencia</option>' +
              '<option value="TARJETA">💳 Tarjeta</option>' +
            '</select>' +
          '</div>' +
          '<div>' +
            '<label class="form-label" style="font-size:14px;">O si solo deja abono ($):</label>' +
            '<div style="display:flex; gap:6px;">' +
              '<input type="number" id="pagoMontoAbono" class="input" style="padding:10px 12px; font-size:16px;" step="0.5" min="1" max="' + ec.saldo + '" placeholder="Ej. 200">' +
              '<button class="btn btn-soft btn-sm" onclick="procesarPago(false)">Abonar</button>' +
            '</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex; gap:10px; flex-wrap:wrap;">' +
          '<button class="btn btn-green" style="flex:1;" onclick="procesarPago(true)">✅ Liquidar todo ($' + fmtMoney(ec.saldo) + ') y cerrar 100%</button>' +
          (ec.waUrl
            ? '<a class="btn btn-wa" href="' + esc(ec.waUrl) + '" target="_blank" onclick="registrarEnvioWa(\'' + escAttr(c.id) + '\')">📲 Mandar cuenta por WhatsApp</a>'
            : '<button class="btn btn-soft" onclick="cerrarModal(\'modalEstadoCuenta\'); abrirModalCliente(\'' + escAttr(c.id) + '\')">📱 Agregar WhatsApp</button>') +
        '</div>' +
      '</div>';
  }

  html += '<h4 style="margin:14px 0 10px; font-size:18px;">🧾 Detalle de la cuenta actual</h4>';
  if (!ec.movimientos.length) {
    html += '<div class="empty-box" style="padding:16px; border:1.5px dashed var(--border); border-radius:14px;">Esta cuenta está al corriente en $0.00.</div>';
  } else {
    html += '<div class="mov-list">' + ec.movimientos.map(function(m) {
      const esAbono = m.tipo === 'ABONO';
      const cantTxt = m.cantidad > 1 ? (m.cantidad + 'x ') : '';
      return (
        '<div class="mov-row' + (m._pendiente ? ' is-pending' : (esAbono ? ' is-abono' : '')) + '">' +
          '<div>' +
            '<div style="font-weight:800;">' + esc(cantTxt + m.concepto) + (m._pendiente ? ' <span class="badge badge-amber" style="font-size:11px;">⏳ Por subir</span>' : '') + '</div>' +
            '<div style="font-size:14px; color:var(--text-muted);">📅 ' + formatearFechaCorta(m.fecha) + (m.notas ? ' • ' + esc(m.notas) : '') + '</div>' +
          '</div>' +
          '<div style="display:flex; align-items:center; gap:8px;">' +
            '<b style="font-size:18px; color:' + (esAbono ? 'var(--green-dark)' : 'var(--text)') + ';">' + (esAbono ? '−' : '') + '$' + fmtMoney(m.total) + '</b>' +
            '<button class="btn btn-danger-soft btn-sm" style="padding:5px 9px; min-height:34px;" onclick="anularDesdeCuenta(\'' + escAttr(m.id) + '\', \'' + escAttr(m.concepto) + '\', \'' + escAttr(m._txId || '') + '\')">✕</button>' +
          '</div>' +
        '</div>'
      );
    }).join('') + '</div>';
  }

  if (ec.saldo > 0) {
    html +=
      '<details style="margin-top:16px;">' +
        '<summary style="font-weight:800; cursor:pointer; font-size:15px; color:var(--green-dark);">👁️ Ver texto exacto de WhatsApp</summary>' +
        '<div class="wa-preview" style="margin-top:8px;">' + esc(ec.mensajeWhatsApp) + '</div>' +
        '<button class="btn btn-soft btn-sm" style="margin-top:8px;" onclick="copiarEstadoCuentaActual()">📋 Copiar mensaje</button>' +
      '</details>';
  }

  if (ec.historialCierres.length) {
    html +=
      '<details style="margin-top:16px;">' +
        '<summary style="font-weight:800; cursor:pointer; font-size:15px; color:var(--text-muted);">📚 Cuentas anteriores cerradas al 100% (' + ec.historialCierres.length + ')</summary>' +
        '<div class="mov-list" style="margin-top:8px;">' +
          ec.historialCierres.map(function(ci) {
            return (
              '<div class="mov-row">' +
                '<div>' +
                  '<div style="font-weight:800;">Cuenta #' + ci.cicloCerrado + ' cerrada al 100%</div>' +
                  '<div style="font-size:14px; color:var(--text-muted);">Pagada el ' + formatearFechaCorta(String(ci.fechaCierre || '').substring(0, 10)) + ' (' + esc(ci.metodoPago) + ')</div>' +
                '</div>' +
                '<span class="badge badge-green" style="font-size:15px;">$' + fmtMoney(ci.totalConsumido) + ' ✅</span>' +
              '</div>'
            );
          }).join('') +
        '</div>' +
      '</details>';
  }

  document.getElementById('ecBody').innerHTML = html;
}

function copiarEstadoCuentaActual() {
  const ec = construirEstadoCuentaLocal(APP.clienteCuentaAbiertaId);
  if (ec) copiarTexto(ec.mensajeWhatsApp);
}

function procesarPago(liquidarTodo) {
  const ec = construirEstadoCuentaLocal(APP.clienteCuentaAbiertaId);
  if (!ec || ec.saldo <= 0) return;

  const metodoPago = document.getElementById('pagoMetodo').value;
  let monto = ec.saldo;
  if (!liquidarTodo) {
    monto = parseFloat(document.getElementById('pagoMontoAbono').value);
    if (!monto || monto <= 0) {
      mostrarToast('Escribe cuánto está abonando.', 'error');
      return;
    }
    if (monto > ec.saldo + 0.01) {
      mostrarToast('El abono no puede ser mayor a $' + fmtMoney(ec.saldo), 'error');
      return;
    }
  }

  const esLiq = liquidarTodo || (ec.saldo - monto) <= 0.01;
  const pregunta = esLiq
    ? '¿Confirmas que ' + ec.cliente.nombre + ' liquidó toda su cuenta de $' + fmtMoney(ec.saldo) + ' (' + metodoPago + ')?\n\nSu cuenta quedará cerrada al 100% en $0.00.'
    : '¿Confirmas un abono parcial de $' + fmtMoney(monto) + ' (' + metodoPago + ') para ' + ec.cliente.nombre + '?';
  if (!confirm(pregunta)) return;

  const nuevoSaldo = esLiq ? 0 : roundMoney(ec.saldo - monto);
  const msgRecibo = construirMensajeReciboLocal(ec.cliente, esLiq ? ec.saldo : monto, nuevoSaldo, metodoPago, esLiq, APP.view.config);
  const waReciboUrl = construirUrlWhatsAppLocal(ec.cliente.telefono, msgRecibo, APP.view.config.CODIGO_PAIS || '52');

  encolarOperacion('PAGO', {
    idCliente: ec.cliente.id,
    liquidarTodo: esLiq,
    monto: esLiq ? ec.saldo : roundMoney(monto),
    metodoPago: metodoPago
  });

  const reciboInfo = {
    mensaje: esLiq
      ? '¡Cuenta de ' + ec.cliente.nombre + ' liquidada al 100%! Quedó en $0.00.'
      : 'Abono de $' + fmtMoney(monto) + ' registrado para ' + ec.cliente.nombre + '.',
    waReciboUrl: waReciboUrl
  };

  renderModalEstadoCuenta(ec.cliente.id, reciboInfo);
  mostrarToast(reciboInfo.mensaje, 'success');
}

function anularDesdeCuenta(idMov, concepto, txId) {
  confirmarAnularMovimiento(idMov, concepto, txId);
  renderModalEstadoCuenta(APP.clienteCuentaAbiertaId);
}

// ============================================================================
// COBRO QUINCENAL POR WHATSAPP
// ============================================================================

function abrirModalCobroQuincenal() {
  const hoy = fechaYmdLocal();
  const cola = [];

  APP.view.clientes.forEach(function(c) {
    if (c.saldo <= 0) return;
    const ec = construirEstadoCuentaLocal(c.id);
    if (!ec) return;
    cola.push({
      idCliente: c.id,
      nombre: c.nombre,
      empresa: c.empresa,
      telefono: c.telefono,
      tieneTelefono: limpiarTel(c.telefono).length >= 10,
      saldo: c.saldo,
      enviadoHoy: String(c.ultimoEnvioWA || '').substring(0, 10) === hoy,
      mensaje: ec.mensajeWhatsApp,
      waUrl: ec.waUrl
    });
  });

  cola.sort(function(a, b) {
    if (a.enviadoHoy !== b.enviadoHoy) return a.enviadoHoy ? 1 : -1;
    return b.saldo - a.saldo;
  });

  APP.colaQuincenal = cola;
  renderModalCobroQuincenal();
  abrirModal('modalCobroQuincenal');
}

function renderModalCobroQuincenal() {
  const cola = APP.colaQuincenal;
  const enviados = cola.filter(function(x) { return x.enviadoHoy; }).length;
  const pendientes = cola.length - enviados;

  document.getElementById('cqSubtitulo').textContent = cola.length === 0
    ? 'No hay cuentas pendientes por cobrar.'
    : 'Con saldo: ' + cola.length + ' • Enviados hoy: ' + enviados + ' • Faltan: ' + pendientes;

  const body = document.getElementById('cqBody');
  if (!cola.length) {
    body.innerHTML = '<div class="empty-box"><span class="empty-emoji">🎉</span>¡Nadie tiene cuenta pendiente en este momento!</div>';
    return;
  }

  let html = '';
  if (!navigator.onLine) {
    html += '<div class="card" style="background:var(--amber-soft); border-color:#FCD34D; padding:12px 14px;">⚠️ Estás sin internet. Puedes revisar o copiar los mensajes, pero necesitarás conexión para enviarlos por WhatsApp.</div>';
  }

  if (APP.view.config.TIENE_WEBHOOK && APP.conn.apiUrl && navigator.onLine) {
    html +=
      '<div class="card" style="background:var(--blue-soft); border-color:#93C5FD;">' +
        '<div class="flex-between">' +
          '<div>' +
            '<div style="font-weight:900; font-size:17px; color:#1E3A8A;">🚀 Envío automático conectado</div>' +
            '<div style="font-size:14px; color:#1E40AF;">Envía en 1 clic a los ' + pendientes + ' pendientes de hoy.</div>' +
          '</div>' +
          '<button class="btn btn-primary" onclick="ejecutarEnvioAutomaticoTodos()">🚀 Enviar a todos ahora</button>' +
        '</div>' +
      '</div>';
  }

  html += '<div class="list-stack">' + cola.map(function(item, idx) {
    const badge = item.enviadoHoy
      ? '<span class="badge badge-green">✅ Enviado hoy</span>'
      : '<span class="badge badge-amber">⏳ Falta enviar</span>';
    return (
      '<div class="card" style="margin-bottom:0; border-left:6px solid ' + (item.enviadoHoy ? 'var(--green)' : 'var(--wa)') + ';">' +
        '<div class="flex-between" style="margin-bottom:10px;">' +
          '<div>' +
            '<div style="font-size:19px; font-weight:900;">' + esc(item.nombre) + ' ' + badge + '</div>' +
            '<div style="font-size:14px; color:var(--text-muted);">' +
              (item.empresa ? '🏢 ' + esc(item.empresa) + ' • ' : '') +
              (item.tieneTelefono ? '📱 ' + esc(item.telefono) : '<span style="color:var(--red); font-weight:800;">⚠️ Sin WhatsApp</span>') +
            '</div>' +
          '</div>' +
          '<div style="font-size:24px; font-weight:900; color:var(--primary-dark);">$' + fmtMoney(item.saldo) + '</div>' +
        '</div>' +
        '<details style="margin-bottom:12px;">' +
          '<summary style="cursor:pointer; font-weight:700; font-size:14px; color:var(--text-muted);">👁️ Ver detalle del mensaje</summary>' +
          '<div class="wa-preview" style="margin-top:8px;">' + esc(item.mensaje) + '</div>' +
        '</details>' +
        '<div style="display:flex; gap:8px; flex-wrap:wrap;">' +
          (item.tieneTelefono
            ? '<a class="btn ' + (item.enviadoHoy ? 'btn-soft' : 'btn-wa') + ' btn-sm" style="flex:1;" href="' + esc(item.waUrl) + '" target="_blank" onclick="marcarEnviadoEnCola(' + idx + ')">' +
                (item.enviadoHoy ? '📲 Volver a enviar WhatsApp' : '📲 Enviar WhatsApp a ' + esc(item.nombre.split(' ')[0])) +
              '</a>'
            : '<button class="btn btn-primary btn-sm" onclick="cerrarModal(\'modalCobroQuincenal\'); abrirModalCliente(\'' + escAttr(item.idCliente) + '\')">📱 Agregar teléfono</button>') +
          '<button class="btn btn-soft btn-sm" onclick="copiarTexto(APP.colaQuincenal[' + idx + '].mensaje)">📋 Copiar</button>' +
        '</div>' +
      '</div>'
    );
  }).join('') + '</div>';

  body.innerHTML = html;
}

function marcarEnviadoEnCola(idx) {
  const item = APP.colaQuincenal[idx];
  if (!item) return;
  item.enviadoHoy = true;
  renderModalCobroQuincenal();
  registrarEnvioWa(item.idCliente);
}

function registrarEnvioWa(idCliente) {
  encolarOperacion('MARCAR_WA', { idCliente: idCliente, fechaHora: ahoraIsoLocal() });
}

async function ejecutarEnvioAutomaticoTodos() {
  if (!confirm('¿Enviar automáticamente por WhatsApp a todas las personas pendientes de hoy?')) return;
  try {
    if (APP.queue.length > 0) await sincronizarAhora(true);
    mostrarToast('🚀 Enviando cuentas por WhatsApp...', 'success');
    const res = await llamarApi('enviarWhatsAppMasivo', { soloPendientesHoy: true });
    if (res.estado) {
      APP.base = res.estado;
      guardarBaseLocal();
      recalcularVistaLocal();
      renderTodo();
    }
    const r = res.resultados || { enviados: 0, errores: [] };
    mostrarToast('✅ Enviados: ' + r.enviados + (r.errores.length ? (' | Errores: ' + r.errores.length) : ''), r.errores.length ? 'warn' : 'success');
    abrirModalCobroQuincenal();
  } catch (err) {
    mostrarToast('Error: ' + (err.message || err), 'error');
  }
}

// ============================================================================
// CLIENTES, PRODUCTOS Y CONFIGURACIÓN
// ============================================================================

function renderCatalogoClientes() {
  const q = normalizarTexto(document.getElementById('buscarCatalogoClientes').value);
  const lista = APP.view.clientes.filter(function(c) {
    if (!q) return true;
    return normalizarTexto(c.nombre + ' ' + c.empresa + ' ' + c.telefono + ' ' + c.notas).indexOf(q) !== -1;
  });

  const cont = document.getElementById('listaCatalogoClientes');
  if (!lista.length) {
    cont.innerHTML = '<div class="card empty-box"><span class="empty-emoji">👥</span>No hay clientes registrados. Toca <b>"➕ Agregar persona"</b> arriba.</div>';
    return;
  }

  cont.innerHTML = lista.map(function(c) {
    return (
      '<div class="account-row">' +
        '<div class="account-main">' +
          '<div class="account-name">' + esc(c.nombre) + (c._pendiente ? ' <span class="badge badge-amber" style="font-size:11px;">⏳ Por subir</span>' : '') + '</div>' +
          '<div class="account-meta">' +
            (c.empresa ? '🏢 ' + esc(c.empresa) + ' • ' : '') +
            (c.telefono ? '📱 ' + esc(c.telefono) : '<span style="color:var(--red);">⚠️ Falta WhatsApp</span>') +
          '</div>' +
          (c.notas ? '<div class="account-meta" style="font-size:14px; margin-top:3px;">📝 ' + esc(c.notas) + '</div>' : '') +
        '</div>' +
        '<div class="account-actions">' +
          '<span class="badge ' + (c.saldo > 0 ? 'badge-amber' : 'badge-green') + '" style="font-size:15px;">$' + fmtMoney(c.saldo) + '</span>' +
          '<button class="btn btn-soft btn-sm" onclick="abrirModalCliente(\'' + escAttr(c.id) + '\')">✏️ Editar</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function abrirModalCliente(idCliente) {
  const c = idCliente ? buscarClientePorId(idCliente) : null;
  document.getElementById('modalClienteTitulo').textContent = c ? '✏️ Editar Cliente' : '➕ Nuevo Cliente';
  document.getElementById('cliId').value = c ? c.id : '';
  document.getElementById('cliNombre').value = c ? c.nombre : '';
  document.getElementById('cliEmpresa').value = c ? c.empresa : '';
  document.getElementById('cliTelefono').value = c ? c.telefono : '';
  document.getElementById('cliNotas').value = c ? c.notas : '';
  abrirModal('modalCliente');
  setTimeout(function() { document.getElementById('cliNombre').focus(); }, 100);
}

function abrirModalClienteConNombre() {
  const txt = document.getElementById('buscarClientePos').value.trim();
  abrirModalCliente();
  document.getElementById('cliNombre').value = txt;
}

function guardarClienteForm() {
  const idExistente = document.getElementById('cliId').value || null;
  const nombre = document.getElementById('cliNombre').value.trim();
  if (!nombre) {
    mostrarToast('Escribe el nombre de la persona.', 'error');
    return;
  }
  const tempId = idExistente ? null : ('TMP-CLI-' + Date.now());
  encolarOperacion('CLIENTE', {
    id: idExistente,
    tempId: tempId,
    nombre: nombre,
    empresa: document.getElementById('cliEmpresa').value.trim(),
    telefono: document.getElementById('cliTelefono').value.trim(),
    notas: document.getElementById('cliNotas').value.trim(),
    activo: true
  });
  cerrarModal('modalCliente');
  if (APP.tabActual === 'anotar' && tempId) seleccionarCliente(tempId);
  mostrarToast('✅ Persona guardada: ' + nombre, 'success');
}

function construirEmojiPicker() {
  document.getElementById('emojiPicker').innerHTML = EMOJIS_MENU.map(function(em) {
    return '<button type="button" class="emoji-opt" data-emoji="' + em + '" onclick="elegirEmoji(\'' + em + '\')">' + em + '</button>';
  }).join('');
}

function elegirEmoji(em) {
  document.getElementById('prdIcono').value = em;
  document.querySelectorAll('.emoji-opt').forEach(function(btn) {
    btn.classList.toggle('active', btn.dataset.emoji === em);
  });
}

function renderCatalogoProductos() {
  const q = normalizarTexto(document.getElementById('buscarCatalogoProductos').value);
  const lista = APP.view.productos.filter(function(p) {
    if (!q) return true;
    return normalizarTexto(p.nombre + ' ' + p.categoria).indexOf(q) !== -1;
  });

  const cont = document.getElementById('listaCatalogoProductos');
  if (!lista.length) {
    cont.innerHTML = '<div class="card empty-box">No se encontraron platillos.</div>';
    return;
  }

  cont.innerHTML = lista.map(function(p) {
    return (
      '<div class="account-row" style="' + (!p.activo ? 'opacity:0.55;' : '') + '">' +
        '<div style="display:flex; align-items:center; gap:14px; flex:1;">' +
          '<span style="font-size:34px;">' + esc(p.icono || '🍽️') + '</span>' +
          '<div>' +
            '<div class="account-name">' + esc(p.nombre) + (!p.activo ? ' <span class="badge badge-red">Oculto</span>' : '') + '</div>' +
            '<div class="account-meta">📂 ' + esc(p.categoria) + '</div>' +
          '</div>' +
        '</div>' +
        '<div style="display:flex; align-items:center; gap:12px;">' +
          '<div style="font-size:24px; font-weight:900; color:var(--primary-dark);">$' + fmtMoney(p.precio) + '</div>' +
          '<button class="btn btn-soft btn-sm" onclick="abrirModalProducto(\'' + escAttr(p.id) + '\')">✏️ Editar</button>' +
        '</div>' +
      '</div>'
    );
  }).join('');
}

function abrirModalProducto(idProducto) {
  const p = idProducto ? APP.view.productos.find(function(x) { return x.id === idProducto; }) : null;
  document.getElementById('modalProductoTitulo').textContent = p ? '✏️ Editar Platillo' : '➕ Nuevo Platillo';
  document.getElementById('prdId').value = p ? p.id : '';
  document.getElementById('prdNombre').value = p ? p.nombre : '';
  document.getElementById('prdPrecio').value = p ? p.precio : '';
  document.getElementById('prdCategoria').value = p ? p.categoria : 'Comidas';
  document.getElementById('prdActivo').checked = p ? p.activo !== false : true;
  document.getElementById('prdActivoWrap').style.display = p ? 'block' : 'none';
  elegirEmoji(p ? (p.icono || '🍲') : '🍲');
  abrirModal('modalProducto');
  setTimeout(function() { document.getElementById('prdNombre').focus(); }, 100);
}

function guardarProductoForm() {
  const idExistente = document.getElementById('prdId').value || null;
  const nombre = document.getElementById('prdNombre').value.trim();
  const precio = parseFloat(document.getElementById('prdPrecio').value);
  if (!nombre) { mostrarToast('Escribe el nombre del platillo.', 'error'); return; }
  if (!precio || precio <= 0) { mostrarToast('Escribe un precio mayor a $0.', 'error'); return; }

  encolarOperacion('PRODUCTO', {
    id: idExistente,
    tempId: idExistente ? null : ('TMP-PRD-' + Date.now()),
    nombre: nombre,
    precio: roundMoney(precio),
    categoria: document.getElementById('prdCategoria').value,
    icono: document.getElementById('prdIcono').value || '🍽️',
    activo: document.getElementById('prdActivo').checked
  });
  cerrarModal('modalProducto');
  mostrarToast('✅ Platillo guardado: ' + nombre, 'success');
}

function abrirModalConfig() {
  const c = APP.view.config || {};
  document.getElementById('cfgResumenConexion').textContent = APP.conn.apiUrl
    ? ('Conectado a: ' + APP.conn.apiUrl)
    : 'Aún no conectado a Google Sheets (solo modo local)';
  document.getElementById('cfgNombre').value = c.NOMBRE_COCINA || '';
  document.getElementById('cfgTransferencia').value = c.DATOS_TRANSFERENCIA || '';
  document.getElementById('cfgSaludo').value = c.MENSAJE_SALUDO || '';
  document.getElementById('cfgDespedida').value = c.MENSAJE_DESPEDIDA || '';
  document.getElementById('cfgPais').value = c.CODIGO_PAIS || '52';
  document.getElementById('cfgWebhookUrl').value = c.WEBHOOK_URL || '';
  document.getElementById('cfgWebhookToken').value = '';
  abrirModal('modalConfig');
}

function guardarConfigForm() {
  const payload = {
    NOMBRE_COCINA: document.getElementById('cfgNombre').value.trim() || 'Cocina Económica',
    DATOS_TRANSFERENCIA: document.getElementById('cfgTransferencia').value.trim(),
    MENSAJE_SALUDO: document.getElementById('cfgSaludo').value.trim(),
    MENSAJE_DESPEDIDA: document.getElementById('cfgDespedida').value.trim(),
    CODIGO_PAIS: document.getElementById('cfgPais').value.trim() || '52',
    WEBHOOK_URL: document.getElementById('cfgWebhookUrl').value.trim()
  };
  const tok = document.getElementById('cfgWebhookToken').value.trim();
  if (tok) payload.WEBHOOK_TOKEN = tok;

  encolarOperacion('CONFIG', payload);
  cerrarModal('modalConfig');
  mostrarToast('✅ Ajustes guardados', 'success');
}

// ============================================================================
// GENERADORES DE MENSAJE WHATSAPP (IDÉNTICOS AL BACKEND)
// ============================================================================

function construirMensajeWhatsAppLocal(cliente, detalle, totalConsumido, totalAbonado, saldo, config) {
  const nombreCocina = config.NOMBRE_COCINA || 'Cocina Económica';
  const saludoTpl = config.MENSAJE_SALUDO || 'Hola {nombre}, te comparto tu cuenta de {cocina}:';
  const despedida = config.MENSAJE_DESPEDIDA || 'Muchas gracias por tu preferencia.';
  const datosTransf = String(config.DATOS_TRANSFERENCIA || '').trim();

  const saludo = saludoTpl
    .replace(/\{nombre\}/g, cliente.nombre)
    .replace(/\{cocina\}/g, nombreCocina);

  const lineas = [saludo, '', '🍽️ *ESTADO DE CUENTA - ' + nombreCocina.toUpperCase() + '*'];
  if (cliente.fechaUltimoCierre) {
    lineas.push('📅 _Consumos desde tu último cierre (' + formatearFechaCorta(String(cliente.fechaUltimoCierre).substring(0, 10)) + ') al día de hoy:_');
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
    lineas.push('📆 *' + formatearFechaCorta(fecha) + '*');
    consumosPorDia[fecha].forEach(function(item) {
      const cantTxt = item.cantidad > 1 ? (item.cantidad + 'x ') : '';
      lineas.push('  • ' + cantTxt + item.concepto + ' — $' + fmtMoney(item.total));
    });
  });

  if (abonos.length > 0) {
    lineas.push('', '💵 *Abonos recibidos:*');
    abonos.forEach(function(ab) {
      lineas.push('  • ' + formatearFechaCorta(ab.fecha) + ' — -$' + fmtMoney(ab.total));
    });
  }

  lineas.push('', '━━━━━━━━━━━━━━━━');
  if (totalAbonado > 0) {
    lineas.push('Consumo acumulado: $' + fmtMoney(totalConsumido));
    lineas.push('Abonos aplicados: -$' + fmtMoney(totalAbonado));
  }
  lineas.push('💰 *TOTAL A PAGAR: $' + fmtMoney(saldo) + '*');
  lineas.push('━━━━━━━━━━━━━━━━');

  if (datosTransf) lineas.push('', '🏦 *Datos para transferencia:*', datosTransf);
  if (despedida) lineas.push('', despedida);
  return lineas.join('\n');
}

function construirMensajeReciboLocal(cliente, montoPagado, saldoRestante, metodoPago, esLiquidacion, config) {
  const nombreCocina = config.NOMBRE_COCINA || 'Cocina Económica';
  const hoyTxt = formatearFechaCorta(fechaYmdLocal());
  const lineas = ['Hola ' + cliente.nombre + ' 😊', ''];
  if (esLiquidacion) {
    lineas.push('✅ *COMPROBANTE DE PAGO - ' + nombreCocina.toUpperCase() + '*');
    lineas.push('Recibimos tu pago de *$' + fmtMoney(montoPagado) + '* (' + metodoPago + ') el ' + hoyTxt + '.');
    lineas.push('', '🎉 *Tu cuenta quedó cerrada al 100% ($0.00).*');
  } else {
    lineas.push('💵 *COMPROBANTE DE ABONO - ' + nombreCocina.toUpperCase() + '*');
    lineas.push('Recibimos tu abono de *$' + fmtMoney(montoPagado) + '* (' + metodoPago + ') el ' + hoyTxt + '.');
    lineas.push('Saldo pendiente actual: *$' + fmtMoney(saldoRestante) + '*.');
  }
  lineas.push('', '¡Muchas gracias por tu pago!');
  return lineas.join('\n');
}

function construirUrlWhatsAppLocal(telefono, mensaje, codigoPais) {
  const limpio = limpiarTel(telefono);
  if (limpio.length < 10) return '';
  const prefijo = String(codigoPais || '52').replace(/\D/g, '');
  const completo = limpio.startsWith(prefijo) ? limpio : (prefijo + limpio);
  return 'https://wa.me/' + completo + '?text=' + encodeURIComponent(mensaje);
}

// ============================================================================
// UTILIDADES
// ============================================================================

function buscarClientePorId(id) {
  if (!id || !APP.view) return null;
  return APP.view.clientes.find(function(c) { return c.id === id; }) || null;
}

function abrirModal(id) { document.getElementById(id).classList.add('open'); }
function cerrarModal(id) { document.getElementById(id).classList.remove('open'); }

let toastTimer = null;
function mostrarToast(msg, tipo) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.className = 'toast show ' + (tipo || '');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function() { el.classList.remove('show'); }, 3500);
}

function copiarTexto(texto) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(texto).then(function() {
      mostrarToast('📋 Copiado al portapapeles', 'success');
    });
  } else {
    const ta = document.createElement('textarea');
    ta.value = texto;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    document.body.removeChild(ta);
    mostrarToast('📋 Copiado al portapapeles', 'success');
  }
}

function normalizarTexto(str) {
  return String(str || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim();
}

function limpiarTel(t) { return String(t || '').replace(/\D/g, ''); }
function roundMoney(n) { return Math.round((Number(n) || 0) * 100) / 100; }
function fmtMoney(n) { return roundMoney(n).toFixed(2); }

function ahoraIsoLocal() {
  const d = new Date();
  const pad = function(n) { return String(n).padStart(2, '0'); };
  return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' +
         pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

function fechaYmdLocal() { return ahoraIsoLocal().substring(0, 10); }

function formatearFechaCorta(ymd) {
  if (!ymd || ymd.length < 10) return ymd || '';
  const p = ymd.split('-');
  const meses = ['Ene','Feb','Mar','Abr','May','Jun','Jul','Ago','Sep','Oct','Nov','Dic'];
  return parseInt(p[2], 10) + '/' + (meses[parseInt(p[1], 10) - 1] || p[1]) + '/' + p[0];
}

function formatearFechaLarga(ymd) {
  if (!ymd || ymd.length < 10) return '';
  const p = ymd.split('-');
  const meses = ['enero','febrero','marzo','abril','mayo','junio','julio','agosto','septiembre','octubre','noviembre','diciembre'];
  return parseInt(p[2], 10) + ' de ' + (meses[parseInt(p[1], 10) - 1] || p[1]) + ' de ' + p[0];
}

function esc(str) {
  return String(str == null ? '' : str)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function escAttr(str) {
  return String(str == null ? '' : str)
    .replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n').replace(/\r/g, '')
    .replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

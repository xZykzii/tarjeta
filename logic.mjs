import {
  totalContratoDe, proximaCuotaNumero, importeCuota, restanteCuotaDe,
  montoExigibleHasta, resumenImportesCompra, importesDeCompra, abonoDeCompra,
  hasPlanExplicito, registrarPagoCompra
} from "./cuotas-item.mjs";

export function proximaFechaDia(hoy, dia) {
  const fecha = new Date(hoy.getFullYear(), hoy.getMonth(), dia);
  fecha.setHours(0, 0, 0, 0);
  const base = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  if (fecha < base) fecha.setMonth(fecha.getMonth() + 1);
  return fecha;
}

export function proximosHitosCiclo(hoy, diaFacturacion, diaPago) {
  return {
    cierre: proximaFechaDia(hoy, diaFacturacion),
    pago: proximaFechaDia(hoy, diaPago)
  };
}

export function crearAgenda(items, estadoDe, limite = 3) {
  return items
    .map((item) => ({ item, estado: estadoDe(item) }))
    .filter(({ estado }) => estado.venc && estado.estado !== "completo")
    .sort((a, b) => {
      const aAtrasado = a.estado.estado === "atrasado" ? 0 : 1;
      const bAtrasado = b.estado.estado === "atrasado" ? 0 : 1;
      return aAtrasado - bAtrasado || a.estado.venc - b.estado.venc;
    })
    .slice(0, limite);
}

export const MESES_PROYECCION = 6;

function periodoProyectado(id, mes = null) {
  return { id, mes, monto: 0, cuotas: 0, compras: [] };
}

function mesRelativo(fecha, base) {
  return (fecha.getFullYear() - base.getFullYear()) * 12 + fecha.getMonth() - base.getMonth();
}

function distribuirCompra(item, vencimientoDe, elegirPeriodo) {
  const importes = importesDeCompra(item);
  const comprasPorPeriodo = new Map();
  let abono = abonoDeCompra(item);
  for (let indice = Number(item.pagadas) || 0; indice < importes.length; indice++) {
    if (importes[indice] <= 0) continue;
    const vencimiento = vencimientoDe(item.fechaCompra, indice + 1);
    const fecha = vencimiento instanceof Date && Number.isFinite(vencimiento.getTime()) ? vencimiento : null;
    const periodo = elegirPeriodo(fecha);
    const monto = importes[indice] - abono;
    const compra = comprasPorPeriodo.get(periodo) || {
      item, primeraCuota: indice + 1, vencimiento: fecha, cuotas: 0, monto: 0
    };
    compra.cuotas++;
    compra.monto += monto;
    periodo.cuotas++;
    periodo.monto += monto;
    comprasPorPeriodo.set(periodo, compra);
    abono = 0;
  }
  comprasPorPeriodo.forEach((compra, periodo) => periodo.compras.push(compra));
}

export function proyectarCuotas(items, hoy, vencimientoDe) {
  const meses = Array.from({ length: MESES_PROYECCION }, (_, indice) => (
    periodoProyectado(`mes-${indice}`, new Date(hoy.getFullYear(), hoy.getMonth() + indice, 1))
  ));
  const atrasadas = periodoProyectado("atrasadas");
  const posteriores = periodoProyectado("posteriores");
  const sinFecha = periodoProyectado("sin-fecha");
  const inicioDelDia = new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate());
  const elegirPeriodo = (fecha) => {
    if (!fecha) return sinFecha;
    if (fecha < inicioDelDia) return atrasadas;
    return meses[mesRelativo(fecha, inicioDelDia)] || posteriores;
  };

  items.forEach(item => distribuirCompra(item, vencimientoDe, elegirPeriodo));
  [atrasadas, ...meses, posteriores].forEach(periodo => {
    periodo.compras.sort((a, b) => a.vencimiento - b.vencimiento);
  });
  return { meses, atrasadas, posteriores, sinFecha };
}

export function filtrarItems(items, texto, estado, estadoDe) {
  const termino = String(texto || "").toLowerCase().trim();
  return items.filter((item) => {
    const coincideTexto = !termino || `${item.persona} ${item.item} ${item.tarjeta}`.toLowerCase().includes(termino);
    const coincideEstado = !estado || estadoDe(item).estado === estado;
    return coincideTexto && coincideEstado;
  });
}

function finDelMes(hoy) {
  const fechaReferencia = hoy instanceof Date && !Number.isNaN(hoy.getTime())
    ? hoy
    : new Date();
  return new Date(
    fechaReferencia.getFullYear(),
    fechaReferencia.getMonth() + 1,
    0
  );
}

export function calcularMontoExigibleMes(item, hoy, vencimientoDe) {
  const totales = Math.max(1, Number(item.totales) || 1);
  if (!proximaCuotaNumero(item)) return 0;
  const finDeMes = finDelMes(hoy);
  let cuotasExigibles = 0;

  for (let numero = 1; numero <= totales; numero++) {
    const vencimiento = vencimientoDe(item.fechaCompra, numero);
    if (!(vencimiento instanceof Date) || Number.isNaN(vencimiento.getTime())) {
      return restanteCuotaDe(item);
    }
    if (vencimiento > finDeMes) break;
    cuotasExigibles = numero;
  }

  return montoExigibleHasta(item, cuotasExigibles);
}

function cuotasConVencimientoDelMes(items, hoy, vencimientoDe) {
  const fin = finDelMes(hoy);
  return items.flatMap((item, indice) => importesDeCompra(item).flatMap((importe, posicion) => {
    const cuota = posicion + 1;
    if (cuota <= item.pagadas || importe <= 0) return [];
    const fecha = vencimientoDe(item.fechaCompra, cuota);
    if (!(fecha instanceof Date) || !Number.isFinite(fecha.getTime()) || fecha > fin) return [];
    return [{ indice, cuota, fecha }];
  })).sort((a, b) => a.fecha - b.fecha || a.indice - b.indice || a.cuota - b.cuota);
}

export function prepararAbonoMensual(items, monto, hoy, vencimientoDe) {
  if (!Number.isSafeInteger(monto) || monto <= 0) throw new TypeError("Monto de abono inválido.");
  const actualizados = new Map();
  const pagos = [];
  let restante = monto;
  for (const { indice, cuota } of cuotasConVencimientoDelMes(items, hoy, vencimientoDe)) {
    if (restante <= 0) break;
    const original = items[indice];
    const item = actualizados.get(indice) ?? original;
    const disponible = hasPlanExplicito(item) ? Math.floor(restante) : restante;
    if (disponible <= 0 || cuota !== proximaCuotaNumero(item)) continue;
    const pago = registrarPagoCompra(item, disponible);
    pagos.push({ item: original, pago });
    actualizados.set(indice, pago.compra);
    restante -= pago.pagadoAhora;
  }
  return { aplicado: monto - restante, pagos };
}

export function resumirTarjeta(items, estadoDe, pagadoDe) {
  return items.reduce((resumen, item) => {
    const totalContrato = totalContratoDe(item);
    const pagado = pagadoDe(item);
    const pendiente = Math.max(0, Number(item.total) || 0);
    const estado = estadoDe(item);
    const completo = Number(item.pagadas || 0) >= Number(item.totales || 0);

    resumen.totalContrato += totalContrato;
    resumen.pagado += pagado;
    resumen.pendiente += pendiente;
    if (!completo) {
      const montoExigible = Number(estado.montoExigibleMes);
      resumen.mensual += Number.isFinite(montoExigible)
        ? Math.max(0, montoExigible)
        : Number(item.monto) || 0;
    }
    if (estado.estado === "atrasado") {
      resumen.atrasado += estado.montoAtrasado;
      resumen.itemsAtrasados++;
    }
    return resumen;
  }, {
    totalContrato: 0,
    pagado: 0,
    pendiente: 0,
    mensual: 0,
    atrasado: 0,
    itemsAtrasados: 0
  });
}

function crearFilaReporte(item, estadoDe, pagadoDe, incluyeIdentidad) {
  const estado = estadoDe(item);
  const totalContrato = totalContratoDe(item);
  const importes = resumenImportesCompra(item);
  const fila = {
    item: String(item.item || "-"),
    tipo: item.pagoUnico ? "Pago único" : "Cuotas",
    montoCuota: importeCuota(item, proximaCuotaNumero(item) || 1),
    montoCuotaMinima: importes.minimo,
    montoCuotaMaxima: importes.maximo,
    hasCuotasDiferentes: importes.hasImportesDiferentes,
    cuotasImportes: importes.cuotas,
    origen: item.origen || "manual",
    cuotasPagadas: Number(item.pagadas) || 0,
    cuotasTotales: Number(item.totales) || 1,
    totalContrato,
    pagado: pagadoDe(item),
    pendiente: Math.max(0, Number(item.total) || 0),
    estado: estado.estado,
    vencimiento: estado.venc || null,
    montoAtrasado: Number(estado.montoAtrasado) || 0
  };
  if (incluyeIdentidad) {
    fila.persona = String(item.persona || "-");
    fila.tarjeta = String(item.tarjeta || "-");
  }
  return fila;
}

export function crearReportePersona(items, persona, estadoDe, pagadoDe) {
  const nombre = String(persona || "").trim();
  const pendientes = items.filter((item) => (
    item.persona === nombre && Math.max(0, Number(item.total) || 0) > 0
  ));
  return {
    persona: nombre,
    filas: pendientes.map((item) => crearFilaReporte(item, estadoDe, pagadoDe, false)),
    resumen: resumirTarjeta(pendientes, estadoDe, pagadoDe)
  };
}

export function crearReporteGeneral(items, estadoDe, pagadoDe) {
  return {
    filas: items.map((item) => crearFilaReporte(item, estadoDe, pagadoDe, true)),
    resumen: resumirTarjeta(items, estadoDe, pagadoDe)
  };
}

import test from "node:test";
import assert from "node:assert/strict";
import {
  calcularMontoExigibleMes, crearAgenda, crearReporteGeneral, crearReportePersona,
  filtrarItems, proximosHitosCiclo, resumirTarjeta, proyectarCuotas, prepararAbonoMensual
} from "../logic.mjs";
import { crearPlanCuotas } from "../planes-cuotas.mjs";

function vencimientoMensual(fechaCompra, numero) {
  const compra = new Date(`${fechaCompra}T00:00:00`);
  const salto = compra.getDate() >= 10 ? 1 : 0;
  return new Date(compra.getFullYear(), compra.getMonth() + salto + numero - 1, 25);
}

test("calcula los próximos hitos antes y después del cierre", () => {
  const antes = proximosHitosCiclo(new Date(2026, 7, 9), 10, 25);
  assert.equal(antes.cierre.toISOString().slice(0, 10), "2026-08-10");
  assert.equal(antes.pago.toISOString().slice(0, 10), "2026-08-25");

  const despues = proximosHitosCiclo(new Date(2026, 7, 26), 10, 25);
  assert.equal(despues.cierre.toISOString().slice(0, 10), "2026-09-10");
  assert.equal(despues.pago.toISOString().slice(0, 10), "2026-09-25");
});

test("la agenda prioriza atrasos, ordena por fecha y limita resultados", () => {
  const items = [
    { item: "Futuro", estado: "aldia", venc: new Date(2026, 9, 25) },
    { item: "Próximo", estado: "proximo", venc: new Date(2026, 8, 25) },
    { item: "Atrasado reciente", estado: "atrasado", venc: new Date(2026, 7, 25) },
    { item: "Atrasado antiguo", estado: "atrasado", venc: new Date(2026, 6, 25) },
    { item: "Sin fecha", estado: "sinfecha", venc: null }
  ];
  const agenda = crearAgenda(items, (item) => item, 3);
  assert.deepEqual(agenda.map(({ item }) => item.item), ["Atrasado antiguo", "Atrasado reciente", "Próximo"]);
});

test("acumula las cuotas impagas hasta el mes actual sin sumar meses futuros", () => {
  const item = {
    monto: 2000,
    totales: 8,
    pagadas: 2,
    abonado: 0,
    fechaCompra: "2026-05-01"
  };

  assert.equal(
    calcularMontoExigibleMes(item, new Date(2026, 8, 3), vencimientoMensual),
    6000
  );
  assert.equal(
    calcularMontoExigibleMes(item, new Date(2026, 8, 26), vencimientoMensual),
    6000
  );
  assert.equal(
    calcularMontoExigibleMes({ ...item, abonado: 500 }, new Date(2026, 8, 3), vencimientoMensual),
    5500
  );
});

test("omite una cuota que comienza el mes siguiente", () => {
  const item = {
    monto: 2000,
    totales: 3,
    pagadas: 0,
    abonado: 0,
    fechaCompra: "2026-09-10"
  };

  assert.equal(
    calcularMontoExigibleMes(item, new Date(2026, 8, 30), vencimientoMensual),
    0
  );
});

test("un abono de $5.000 baja el pendiente mensual de $77.114 a $72.114", () => {
  const hoy = new Date(2026, 11, 24);
  const diciembre = { monto: 75114, totales: 1, pagadas: 0, fechaCompra: "2026-12-01" };
  const atraso = { monto: 2000, totales: 1, pagadas: 0, fechaCompra: "2026-11-01" };
  const futuro = { monto: 18000, totales: 1, pagadas: 0, fechaCompra: "2026-12-10" };
  const compras = [diciembre, futuro, atraso];
  const mensual = items => items.reduce((suma, item) => suma + calcularMontoExigibleMes(item, hoy, vencimientoMensual), 0);
  assert.equal(mensual(compras), 77114);

  const abono = prepararAbonoMensual(compras, 5000, hoy, vencimientoMensual);
  assert.equal(abono.aplicado, 5000);
  assert.deepEqual(abono.pagos.map(({ item, pago }) => [item.fechaCompra, pago.pagadoAhora]), [
    ["2026-11-01", 2000], ["2026-12-01", 3000]
  ]);
  const cambios = new Map(abono.pagos.map(({ item, pago }) => [item, pago.compra]));
  assert.equal(mensual(compras.map(item => cambios.get(item) ?? item)), 72114);
  assert.equal(mensual(compras), 77114);
});

test("el abono mensual se limita a cuotas con vencimiento hasta este mes", () => {
  const hoy = new Date(2026, 11, 24);
  const planCuotas = crearPlanCuotas({
    modalidad: "personalizadas", montoOriginal: 11000, numeroCuotas: 3, cuotas: [2000, 3000, 6000]
  });
  const compra = { planCuotas, totales: 3, pagadas: 0, abonado: 500, fechaCompra: "2026-11-01" };
  const sinFecha = { monto: 3000, totales: 1, pagadas: 0, fechaCompra: null };
  const abono = prepararAbonoMensual([compra, sinFecha], 20000, hoy, vencimientoMensual);
  assert.equal(abono.aplicado, 4500);
  assert.deepEqual(abono.pagos.map(({ pago }) => [pago.cuota, pago.pagadoAhora]), [[1, 1500], [2, 3000]]);
  assert.equal(calcularMontoExigibleMes(abono.pagos.at(-1).pago.compra, hoy, vencimientoMensual), 0);
});

test("los importes decimales legados conservan el remanente del saldo antes de un plan exacto", () => {
  const hoy = new Date(2026, 11, 24);
  const antiguo = { monto: 500.5, totales: 1, pagadas: 0, fechaCompra: "2026-11-01" };
  const planCuotas = crearPlanCuotas({ modalidad: "una_cuota", montoOriginal: 1000, numeroCuotas: 1 });
  const actual = { planCuotas, totales: 1, pagadas: 0, fechaCompra: "2026-12-01" };
  const abono = prepararAbonoMensual([actual, antiguo], 1000, hoy, vencimientoMensual);
  assert.deepEqual(abono.pagos.map(({ pago }) => pago.pagadoAhora), [500.5, 499]);
  assert.equal(abono.aplicado, 999.5);
});

test("resume toda la tarjeta sin depender del subconjunto visible", () => {
  const items = [
    { monto: 10000, totales: 3, pagadas: 1, total: 20000, estado: "aldia", montoAtrasado: 0, montoExigibleMes: 10000 },
    { monto: 5000, totales: 2, pagadas: 0, total: 10000, estado: "atrasado", montoAtrasado: 5000, montoExigibleMes: 10000 },
    { monto: 7000, totales: 1, pagadas: 1, total: 0, estado: "completo", montoAtrasado: 0, montoExigibleMes: 0 }
  ];
  const resumen = resumirTarjeta(items, (item) => item, (item) => item.monto * item.pagadas);
  assert.deepEqual(resumen, {
    totalContrato: 47000,
    pagado: 17000,
    pendiente: 30000,
    mensual: 20000,
    atrasado: 5000,
    itemsAtrasados: 1
  });

  const visibles = filtrarItems(
    [
      { persona: "Ana", item: "Notebook", tarjeta: "Visa", estado: "aldia" },
      { persona: "Luis", item: "Teléfono", tarjeta: "Visa", estado: "atrasado" }
    ],
    "luis",
    "atrasado",
    (item) => item
  );
  assert.equal(visibles.length, 1);
  assert.equal(visibles[0].item, "Teléfono");
  assert.equal(resumen.pendiente, 30000);
});

test("el reporte personal filtra la deuda y no expone datos de tarjetas ni terceros", () => {
  const items = [
    { persona: "Germán", tarjeta: "Visa privada", item: "Notebook", monto: 10000, totales: 3, pagadas: 1, total: 20000 },
    { persona: "Germán", tarjeta: "Visa privada", item: "Pagado", monto: 5000, totales: 1, pagadas: 1, total: 0 },
    { persona: "Luis", tarjeta: "Mastercard privada", item: "Teléfono", monto: 8000, totales: 2, pagadas: 0, total: 16000 }
  ];
  const estadoDe = () => ({ estado: "aldia", venc: new Date(2026, 8, 25), montoAtrasado: 0 });
  const reporte = crearReportePersona(items, "Germán", estadoDe, (item) => item.monto * item.pagadas);
  const serializado = JSON.stringify(reporte);

  assert.equal(reporte.filas.length, 1);
  assert.equal(reporte.resumen.pendiente, 20000);
  assert.deepEqual(Object.keys(reporte.filas[0]).includes("tarjeta"), false);
  assert.doesNotMatch(serializado, /Visa privada|Mastercard privada|Luis|Teléfono/);
});

test("el reporte general conserva personas, tarjetas y totales", () => {
  const items = [
    { persona: "Germán", tarjeta: "Visa", item: "Notebook", monto: 10000, totales: 3, pagadas: 1, total: 20000 },
    { persona: "Luis", tarjeta: "Mastercard", item: "Teléfono", monto: 8000, totales: 2, pagadas: 0, total: 16000 }
  ];
  const estadoDe = () => ({ estado: "aldia", venc: null, montoAtrasado: 0 });
  const reporte = crearReporteGeneral(items, estadoDe, (item) => item.monto * item.pagadas);

  assert.equal(reporte.filas.length, 2);
  assert.equal(reporte.resumen.pendiente, 36000);
  assert.equal(reporte.filas[0].tarjeta, "Visa");
  assert.equal(reporte.filas[1].persona, "Luis");
});

test("la proyección conserva el total y agrupa vencidas, seis meses, posteriores y sin fecha", () => {
  const vieja = { fechaCompra: "2026-09-16", monto: 1000, pagadas: 1, totales: 9, abonado: 250 };
  const sinFecha = { ...vieja, fechaCompra: null, totales: 2 };
  const pagada = { ...vieja, totales: 1 };
  const proyeccion = proyectarCuotas([vieja, sinFecha, pagada], new Date(2026, 11, 26), vencimientoMensual);
  const { meses, atrasadas, posteriores, sinFecha: sinProgramar } = proyeccion;

  assert.deepEqual(meses.map(periodo => periodo.monto), [0, 1000, 1000, 1000, 1000, 1000]);
  assert.equal(meses[1].mes.getFullYear(), 2027);
  assert.equal(atrasadas.monto, 1750);
  assert.equal(atrasadas.cuotas, 2);
  assert.equal(atrasadas.compras.length, 1);
  assert.equal(atrasadas.compras[0].primeraCuota, 2);
  assert.equal(posteriores.monto, 1000);
  assert.equal(sinProgramar.monto, 750);
  assert.equal([...meses, atrasadas, posteriores, sinProgramar].reduce((suma, periodo) => suma + periodo.monto, 0), 8500);
  assert.equal(vieja.abonado, 250);
  assert.equal(vieja.pagadas, 1);
});

test("la proyección conserva el día de pago y los importes asignados a cada persona", () => {
  const planCuotas = crearPlanCuotas({ modalidad: "personalizadas", montoOriginal: 100, numeroCuotas: 3, cuotas: [30, 40, 50] });
  const compra = {
    fechaCompra: "2026-12-09", monto: 30, pagadas: 0, totales: 3, abonado: 5,
    planCuotas, cuotasAsignadas: [0, 15, 20], compraGrupoId: "grupo"
  };
  const otra = { ...compra, cuotasAsignadas: [30, 25, 30], abonado: 0 };
  const hoy = new Date(2026, 11, 25, 16);
  const { meses, atrasadas } = proyectarCuotas([compra, otra], hoy, vencimientoMensual);

  assert.equal(atrasadas.monto, 0);
  assert.deepEqual(meses.map(periodo => periodo.monto), [30, 35, 50, 0, 0, 0]);
  assert.equal(meses[0].cuotas, 1);
  assert.equal(meses[1].compras[0].monto, 10);
  assert.equal(meses[1].compras[0].primeraCuota, 2);
  const despues = proyectarCuotas([compra, otra], new Date(2026, 11, 26), vencimientoMensual);
  assert.equal(despues.atrasadas.monto, 30);
  assert.equal(despues.meses[0].monto, 0);
});

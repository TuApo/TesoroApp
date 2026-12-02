'use strict';
/** Lo que usa la app de escritorio (electron-nodo.js), con la forma de §8.1. */
const nodo = require('./index');
const baliza = require('./lib/baliza');

async function arrancarNodo({ dirDatos, logger, ...resto } = {}) {
  const log = logger && logger.info ? (tema, m) => logger.info(`[nodo:${tema}] ${m}`) : undefined;
  return nodo.arrancarNodo({ dirDatos, log, ...resto });
}

/**
 * Sin secreto no escucha: una baliza sin verificar llevaría el X-Token-Equipo a quien la falsificara.
 * Devuelve la función que la detiene.
 */
function escucharBaliza({ onNodo, secreto, puerto } = {}) {
  if (!secreto) return () => {};
  const oido = baliza.escucharBaliza({ secreto, puerto, alEncontrar: onNodo });
  return () => oido.cerrar();
}

module.exports = { arrancarNodo, escucharBaliza };

import { EnvironmentInjector, Injectable, computed, inject, signal } from '@angular/core';
import { CicloNativoService } from '../nativo/ciclo-nativo.service';
import { asegurarPersistencia, detectarPlataforma } from '../security/plataforma.util';
import { leerToken } from '../security/renovacion-token';
import { NetworkStatusService } from '../services/network-status.service';
import { obtenerUsuarioActual } from '../utils/usuario-actual';
import { adaptadoresReales } from './adaptadores';
import { AlmacenCapacitor } from './almacen/almacen-capacitor';
import { AlmacenElectron } from './almacen/almacen-electron';
import { AlmacenSync } from './almacen/almacen.interfaz';
import { CifradorWebCrypto } from './almacen/cifrado-sync';
import { SistemaArchivosCapacitor } from './almacen/sistema-archivos';
import { ClienteHttpSync, ClienteServidorSync } from './cliente-sync';
import { FiltroConsulta, consultarConOverlay } from './consulta-local';
import { Coordinador, MotivoParada } from './coordinador';
import { Descarga, ESPACIO_MINIMO_BYTES, ParadaDescarga, kConjuntos, kManifiesto } from './descarga';
import { Reciclador } from './reciclaje';
import {
  AdaptadorCola, ElementoExterno, EntradaOperacion, EstadoConjunto, FilaConsulta, Manifiesto, ManejadorOperacion, OperacionLocal,
} from './sync.modelos';

const K_DISPOSITIVO = 'dispositivo_id';

/** Como la búsqueda en línea: la cédula sin espacios, puntos ni guiones. */
function normalizarCedula(c: string): string {
  return c.replace(/[\s.\-]/g, '').toUpperCase();
}
const K_ULTIMA = 'ultima_sincronizacion_ms';
const K_DIA_RECICLAJE = 'reciclaje_ultimo_dia';
const K_ARCHIVADOS = 'rechazos_archivados';
const PERIODO_ENVIO_MS = 60_000;
const PERIODO_DESCARGA_MS = 15 * 60_000;

export interface DepsSyncService {
  almacen: AlmacenSync;
  cliente: ClienteServidorSync;
  adaptadores: AdaptadorCola[];
  usuario: () => string | null;
  plataforma: string;
  appVersion?: () => Promise<string>;
  ahora?: () => number;
}

async function medirEspacioWeb(): Promise<number | null> {
  try {
    const e = await navigator.storage?.estimate?.();
    if (!e?.quota) return null;
    return Math.max(0, e.quota - (e.usage ?? 0));
  } catch {
    return null;
  }
}

/** El servidor toma el usuario del `sub` del JWT y rechaza otro: `user.id` de localStorage puede venir sin guiones. */
function usuarioDelToken(): string | null {
  try {
    const t = leerToken()?.replace(/^Bearer\s+/, '');
    const sub = t ? JSON.parse(atob(t.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))?.sub : null;
    if (sub) return String(sub);
  } catch { /* token ilegible: se usa el de la sesión */ }
  return obtenerUsuarioActual().id || null;
}

async function versionDeLaApp(): Promise<string> {
  try {
    const electron = (window as any).electron;
    if (electron?.version) return await electron.version.get();
    const { App } = await import('@capacitor/app');
    return (await App.getInfo()).version;
  } catch {
    return 'desconocida';
  }
}

/** Fachada del motor para las pantallas. Sólo corre en las apps instaladas (Electron y Capacitor). */
@Injectable({ providedIn: 'root' })
export class SyncService {
  private readonly injector = inject(EnvironmentInjector);
  private readonly red = inject(NetworkStatusService);
  private readonly ciclo = inject(CicloNativoService);

  private deps: DepsSyncService | null = null;
  private coordinador: Coordinador | null = null;
  private descarga: Descarga | null = null;
  private reciclador: Reciclador | null = null;
  private dispositivoId = '';
  private arranque: Promise<void> | null = null;
  private relojes: ReturnType<typeof setInterval>[] = [];

  readonly operaciones = signal<OperacionLocal[]>([]);
  readonly externas = signal<ElementoExterno[]>([]);
  readonly conjuntos = signal<EstadoConjunto[]>([]);
  readonly ultimaSincronizacion = signal<number | null>(null);
  readonly enviando = signal(false);
  readonly descargando = signal(false);
  readonly paradaEnvio = signal<MotivoParada>(null);
  readonly paradaDescarga = signal<ParadaDescarga>(null);
  /** Filas guardadas que este equipo no pudo descifrar. Se conservan y cuentan como pendientes. */
  readonly ilegibles = signal(0);
  readonly persistencia = signal<'concedida' | 'denegada' | 'no-soportada' | null>(null);
  readonly espacioLibre = signal<number | null>(null);
  readonly maxOfflineHasta = signal<string | null>(null);
  /** Falló el arranque del almacén: no se puede guardar nada, y hay que decirlo. */
  readonly errorAlmacen = signal<string | null>(null);
  private readonly reloj = signal(Date.now());

  readonly activo = signal(false);
  readonly sinEspacio = computed(() => this.paradaDescarga() === 'sin-espacio');

  private readonly propias = computed(() => {
    const u = this.deps?.usuario();
    return this.operaciones().filter(o => !u || o.usuario_id === u);
  });

  readonly pendientes = computed(() => this.propias().filter(o => ['BORRADOR', 'PENDIENTE', 'ENVIANDO', 'BLOQUEADA'].includes(o.estado)));
  readonly porValidar = computed(() => this.propias().filter(o => o.estado === 'PENDIENTE_VALIDACION'));
  /** Claves de lo archivado. Es solo una marca: la fila sigue en su cola, intacta y sin reciclarse (I1). */
  private readonly archivados = signal<ReadonlySet<string>>(new Set());
  private readonly opVisible = (o: OperacionLocal) => !this.archivados().has(`op:${o.op_id}`);
  private readonly externaVisible = (e: ElementoExterno) => !this.archivados().has(`ext:${e.origen}:${e.id}`);

  readonly rechazados = computed(() => this.propias().filter(o => o.estado === 'RECHAZADA' && this.opVisible(o)));
  readonly conflictos = computed(() => this.propias().filter(o => o.estado === 'CONFLICTO' && this.opVisible(o)));
  readonly opsArchivadas = computed(() => this.propias().filter(o => !this.opVisible(o)));
  readonly externasVisibles = computed(() => this.externas().filter(this.externaVisible));
  readonly externasArchivadas = computed(() => this.externas().filter(e => !this.externaVisible(e)));
  readonly externasPendientes = computed(() => this.externas().filter(e => e.estado === 'PENDIENTE'));
  readonly externasRechazadas = computed(() => this.externas().filter(e => e.estado === 'RECHAZADA' && this.externaVisible(e)));

  /** Todo lo que falta subir en este equipo, de cualquier cola y de cualquier usuario. Es lo que debe avisar un logout. */
  readonly totalSinConfirmar = computed(() =>
    this.operaciones().filter(o => o.estado !== 'CONFIRMADA' && this.opVisible(o)).length
    + this.externas().filter(this.externaVisible).length + this.ilegibles());

  readonly antiguedadMs = computed(() => {
    const u = this.ultimaSincronizacion();
    return u === null ? null : Math.max(0, this.reloj() - u);
  });

  /** Arranca el motor una sola vez. Lo llama la app al iniciar, antes de que se abra ninguna pantalla. */
  iniciar(): Promise<void> {
    this.arranque ??= this.arrancar();
    return this.arranque;
  }

  private arrancar(): Promise<void> {
    const plataforma = detectarPlataforma();
    if (plataforma !== 'electron' && plataforma !== 'android' && plataforma !== 'ios') return Promise.resolve();
    const usuario = usuarioDelToken;
    const almacen: AlmacenSync = plataforma === 'electron'
      ? new AlmacenElectron()
      : new AlmacenCapacitor(new SistemaArchivosCapacitor(), new CifradorWebCrypto(), medirEspacioWeb);
    return this.configurar({
      almacen, plataforma, usuario, cliente: new ClienteHttpSync(), adaptadores: adaptadoresReales(this.injector),
      appVersion: versionDeLaApp,
    }).then(() => this.escuchar());
  }

  /** Separado del arranque real para poder probarlo con un almacén y un servidor simulados. */
  async configurar(deps: DepsSyncService): Promise<void> {
    this.deps = deps;
    const ahora = deps.ahora ?? (() => Date.now());
    try {
      const info = await deps.almacen.abrir();
      this.ilegibles.set(info.ilegibles);
      this.dispositivoId = await deps.almacen.kvLeer<string>(K_DISPOSITIVO) ?? '';
      if (!this.dispositivoId) {
        this.dispositivoId = crypto.randomUUID();
        await deps.almacen.kvEscribir(K_DISPOSITIVO, this.dispositivoId);
      }
      this.ultimaSincronizacion.set(await deps.almacen.kvLeer<number>(K_ULTIMA));
    } catch (e) {
      this.errorAlmacen.set((e as Error).message ?? String(e));
      return;
    }
    this.coordinador = new Coordinador({
      almacen: deps.almacen, cliente: deps.cliente, usuario: deps.usuario, dispositivo: () => this.dispositivoId, ahora,
      alCambiar: () => void this.refrescar(),
    });
    this.descarga = new Descarga({ almacen: deps.almacen, cliente: deps.cliente, usuario: deps.usuario, ahora });
    this.reciclador = new Reciclador(deps.almacen, { ahora });
    this.activo.set(true);
    this.persistencia.set(await asegurarPersistencia());
    await this.refrescar();
  }

  private escuchar(): void {
    if (!this.coordinador) return;
    this.ciclo.iniciar();
    this.ciclo.momentoDeSincronizar$.subscribe(() => void this.sincronizarAhora());
    this.red.isOnline$.subscribe(v => { if (v) void this.sincronizarAhora(); });
    this.relojes.push(setInterval(() => { this.reloj.set(Date.now()); void this.subir(); }, PERIODO_ENVIO_MS));
    this.relojes.push(setInterval(() => void this.sincronizarAhora(), PERIODO_DESCARGA_MS));
    // Primero los manejadores: un rechazo que llegue en la primera pasada debe encontrar a quién avisar.
    void this.enlazarDocumentos().finally(() => void this.sincronizarAhora());
  }

  private async cargarEnlaceDocumentos() {
    const { EnlaceSyncDocumentosService } = await import('../documentos-offline/enlace-sync-documentos.service');
    return this.injector.get(EnlaceSyncDocumentosService);
  }

  private async enlazarDocumentos(): Promise<void> {
    try {
      await (await this.cargarEnlaceDocumentos()).iniciar();
    } catch (e) {
      console.warn('[sync] enlace de documentos', e);
    }
  }

  /** «Preparar el día»: sube, baja y fuerza las plantillas y assets de documentos. */
  async prepararDia(): Promise<void> {
    await this.iniciar();
    await this.sincronizarAhora();
    await (await this.cargarEnlaceDocumentos()).prepararDocumentos(true);
  }

  private exigirCoordinador(): Coordinador {
    if (!this.coordinador) throw new Error(this.errorAlmacen() ?? 'El guardado en el equipo no está disponible aquí');
    return this.coordinador;
  }

  /** Guarda en el equipo. Al resolver, está en disco: la UI debe decir «guardado, falta subir» (I2). */
  async encolar(entrada: EntradaOperacion): Promise<OperacionLocal> {
    await this.iniciar();
    const op = await this.exigirCoordinador().encolar(entrada);
    if (!entrada.borrador) void this.subir();
    return op;
  }

  async confirmarBorrador(opId: string, payload?: unknown): Promise<OperacionLocal> {
    const op = await this.exigirCoordinador().confirmarBorrador(opId, payload);
    void this.subir();
    return op;
  }

  async reintentar(opId: string, opciones?: { usarVersionActual?: boolean }): Promise<void> {
    await this.marcarArchivado(`op:${opId}`, false);
    await this.exigirCoordinador().reintentar(opId, opciones);
    await this.subir();
  }

  async reintentarExterna(origen: string, id: string): Promise<void> {
    await this.deps?.adaptadores.find(a => a.origen === origen)?.reintentar?.(id);
    await this.refrescar();
  }

  /**
   * Quita de la bandeja un rechazo que ya se dio por definitivo. No borra nada: la fila conserva su
   * estado y sus archivos, sus dependientes siguen bloqueadas y el reciclaje no la toca.
   */
  async archivarRechazo(opId: string): Promise<void> {
    const op = this.operaciones().find(o => o.op_id === opId);
    if (op?.estado !== 'RECHAZADA' && op?.estado !== 'CONFLICTO') return;
    await this.marcarArchivado(`op:${opId}`, true);
  }

  async archivarExterna(origen: string, id: string): Promise<void> {
    const e = this.externas().find(x => x.origen === origen && x.id === id);
    if (e?.estado !== 'RECHAZADA') return;
    await this.marcarArchivado(`ext:${origen}:${id}`, true);
  }

  async restaurarRechazo(opId: string): Promise<void> {
    await this.marcarArchivado(`op:${opId}`, false);
  }

  async restaurarExterna(origen: string, id: string): Promise<void> {
    await this.marcarArchivado(`ext:${origen}:${id}`, false);
  }

  private async marcarArchivado(clave: string, archivado: boolean): Promise<void> {
    const nuevo = new Set(this.archivados());
    if (archivado) nuevo.add(clave); else nuevo.delete(clave);
    await this.deps?.almacen.kvEscribir(K_ARCHIVADOS, [...nuevo]);
    this.archivados.set(nuevo);
  }

  /**
   * Lo que el aviso de logout debe sumar: lo de este motor, leído del almacén en ese momento. Las
   * colas externas las cuenta quien pregunta. Las filas ilegibles cuentan: pueden ser de esta persona.
   */
  async contarOperacionesSinConfirmar(): Promise<number> {
    await this.iniciar();
    if (!this.deps || !this.coordinador) return 0;
    const u = this.deps.usuario();
    const ops = await this.deps.almacen.listar(u ? { usuario_id: u } : {});
    return ops.filter(o => o.estado !== 'CONFIRMADA').length + await this.deps.almacen.ilegibles();
  }

  registrarManejador(m: ManejadorOperacion): void {
    this.exigirCoordinador().registrar(m);
  }

  async leerArchivo(sha256: string): Promise<Uint8Array | null> {
    return this.deps?.almacen.leerArchivo(sha256) ?? null;
  }

  async consultar(filtro: FiltroConsulta): Promise<FilaConsulta[]> {
    const usuario = this.deps?.usuario();
    if (!this.deps || !usuario) return [];
    return consultarConOverlay(this.deps.almacen, usuario, filtro);
  }

  /**
   * Reportes de una cédula en la lista descargada (§4, `vetados`). `lista=false` si este equipo no la
   * tiene completa: entonces no se puede decir «sin reportes», y quien pregunta debe avisarlo.
   */
  async vetadosDeCedula(cedula: string): Promise<{ lista: boolean; descargada_ms: number | null; filas: FilaConsulta[] }> {
    await this.iniciar();
    const usuario = this.deps?.usuario();
    if (!this.deps || !usuario) return { lista: false, descargada_ms: null, filas: [] };
    const est = (await this.deps.almacen.kvLeer<Record<string, EstadoConjunto>>(kConjuntos(usuario)))?.['vetados'];
    const buscada = normalizarCedula(cedula);
    const filas = (await this.deps.almacen.lecturaConsultar(usuario, { conjunto: 'vetados', entidad: 'vetado' }))
      .filter(f => normalizarCedula(String(f.datos['cedula'] ?? '')) === buscada)
      .map(f => ({ id: f.id, ...f.datos, _version: f.version }));
    // Una copia vieja pero completa sirve para avisar; una a medias no sirve para descartar.
    return { lista: !!est?.descargado_ms && !est.no_disponible && !est.en_snapshot, descargada_ms: est?.descargado_ms ?? null, filas };
  }

  private async subir(): Promise<void> {
    if (!this.coordinador || !this.red.onlineStatus()) return;
    this.enviando.set(true);
    try {
      const r = await this.coordinador.enviarPendientes();
      this.paradaEnvio.set(r.parada);
      if (!r.parada) await this.marcarSincronizado();
    } finally {
      this.enviando.set(false);
      await this.refrescar();
    }
  }

  /** Al entrar, al volver la red, cada 15 min y desde «Preparar el día». */
  async sincronizarAhora(): Promise<void> {
    if (!this.coordinador || !this.descarga || !this.deps) return;
    await this.subir();
    if (this.red.onlineStatus()) {
      for (const a of this.deps.adaptadores) {
        await a.sincronizar().catch(e => console.warn(`[sync] ${a.origen}`, e));
      }
      await this.bajar();
    }
    await this.tocaReciclar();
    await this.refrescar();
  }

  /** Una vez por usuario y versión. Si falla se reintenta en el siguiente ciclo: no frena lo demás. */
  private async registrarDispositivo(): Promise<void> {
    const { almacen, cliente, usuario, plataforma, appVersion } = this.deps!;
    const u = usuario();
    if (!u) return;
    const app_version = (await appVersion?.()) ?? 'desconocida';
    const clave = `dispositivo_registrado:${u}`;
    if ((await almacen.kvLeer<string>(clave)) === app_version) return;
    try {
      await cliente.registrarDispositivo({ dispositivo_id: this.dispositivoId, plataforma, app_version });
      await almacen.kvEscribir(clave, app_version);
    } catch (e) {
      console.warn('[sync] registro de dispositivo', e);
    }
  }

  private async bajar(): Promise<void> {
    if (this.descargando()) return;
    this.descargando.set(true);
    try {
      await this.registrarDispositivo();
      const r = await this.descarga!.descargar();
      this.paradaDescarga.set(r.parada);
      this.maxOfflineHasta.set(r.max_offline_hasta);
      await this.alinearDocumentos();
      if (!r.parada && !this.paradaEnvio()) await this.marcarSincronizado();
    } finally {
      this.descargando.set(false);
    }
  }

  /**
   * El conjunto `documentos` del servidor es un índice: plantillas y escaneos los baja
   * `EnlaceSyncDocumentos`. Si cambió una versión se fuerzan ya, sin esperar sus 12 h, y el conjunto solo
   * cuenta como completo cuando están en el equipo; si no, se vería «sincronizado» sin poder generar.
   */
  private async alinearDocumentos(): Promise<void> {
    const u = this.deps?.usuario();
    if (!u || !this.deps) return;
    const { almacen } = this.deps;
    const estados = await almacen.kvLeer<Record<string, EstadoConjunto>>(kConjuntos(u));
    const est = estados?.['documentos'];
    if (!est || est.no_disponible) return;
    try {
      const m = await almacen.kvLeer<Manifiesto>(kManifiesto(u));
      const versiones = m?.versiones_plantillas_completo === false ? null : JSON.stringify(m?.versiones_plantillas ?? {});
      const clave = `versiones_plantillas:${u}`;
      const previas = await almacen.kvLeer<string>(clave);
      const enlace = await this.cargarEnlaceDocumentos();
      const cambio = versiones !== null && versiones !== previas;
      await enlace.prepararDocumentos(cambio);
      const listos = await enlace.documentosListos();
      if (cambio && listos) await almacen.kvEscribir(clave, versiones);
      if (!listos) {
        estados!['documentos'] = { ...est, completo: false };
        await almacen.kvEscribir(kConjuntos(u), estados);
      }
    } catch (e) {
      console.warn('[sync] documentos', e);
    }
  }

  private async marcarSincronizado(): Promise<void> {
    const ms = (this.deps?.ahora ?? Date.now)();
    this.ultimaSincronizacion.set(ms);
    await this.deps?.almacen.kvEscribir(K_ULTIMA, ms);
  }

  /** Al arrancar, al cambiar de día y con presión de espacio (§4). */
  private async tocaReciclar(): Promise<void> {
    const usuario = this.deps?.usuario();
    if (!usuario || !this.reciclador || !this.coordinador) return;
    const libres = await this.deps!.almacen.espacioLibre();
    this.espacioLibre.set(libres);
    const presion = libres !== null && libres < ESPACIO_MINIMO_BYTES;
    const hoy = new Date((this.deps!.ahora ?? Date.now)()).toDateString();
    const ultimo = await this.deps!.almacen.kvLeer<string>(K_DIA_RECICLAJE);
    if (!presion && ultimo === hoy) return;
    await this.coordinador.exclusivo(() => this.reciclador!.ejecutar(usuario, { presion }));
    await this.deps!.almacen.kvEscribir(K_DIA_RECICLAJE, hoy);
  }

  async refrescar(): Promise<void> {
    if (!this.deps) return;
    const { almacen, usuario, adaptadores } = this.deps;
    this.operaciones.set(await almacen.listar());
    this.archivados.set(new Set(await almacen.kvLeer<string[]>(K_ARCHIVADOS) ?? []));
    this.ilegibles.set(await almacen.ilegibles());
    const u = usuario();
    if (!u) {
      this.externas.set([]);
      return;
    }
    const estados = await almacen.kvLeer<Record<string, EstadoConjunto>>(kConjuntos(u));
    this.conjuntos.set(Object.values(estados ?? {}));
    this.maxOfflineHasta.set((await almacen.kvLeer<Manifiesto>(kManifiesto(u)))?.max_offline_hasta ?? null);
    const listas = await Promise.all(adaptadores.map(a => a.listar(u).catch(() => [] as ElementoExterno[])));
    this.externas.set(listas.flat());
  }
}

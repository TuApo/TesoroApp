import {
  ChangeDetectionStrategy, Component, DestroyRef, ElementRef, Injector, OnInit, afterNextRender, computed, inject, signal,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { MatAutocompleteModule, MatAutocompleteSelectedEvent } from '@angular/material/autocomplete';
import { MatSnackBar, MatSnackBarModule } from '@angular/material/snack-bar';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { catchError, debounceTime, distinctUntilChanged, firstValueFrom, of, switchMap } from 'rxjs';

import { AdminService } from '../../services/admin.service';
import {
  OficinasService, OrigenFirma, ResponsableOficina, ResponsablePayload, RolOficina, UsuarioResponsable,
} from '../../services/oficinas/oficinas.service';
import { claveOficina, nombresSedesSeleccion } from '@/app/shared/utils/sedes-seleccion';

/** Persona elegida en el editor: la cuenta de la plataforma (o la que ya estaba escrita a mano). */
interface Persona {
  usuario_id: string | null;
  nombre: string;
  documento: string;
  tipo_documento: string;
  detalle?: string;
  /** Tiene firma digital en su cuenta (Cuenta › Perfil). */
  firma_cuenta?: boolean;
  /** Tiene firma capturada en Cédula y Huella. */
  firma_biometrica?: boolean;
}

const TEXTO_FIRMA: Record<string, string> = {
  CARGADA: 'Firma cargada',
  CUENTA: 'Firma de su cuenta',
  BIOMETRIA: 'Firma biométrica',
};
const AYUDA_FIRMA: Record<string, string> = {
  CARGADA: 'La imagen cargada en esta pantalla: es la que sale en el contrato.',
  CUENTA: 'Su firma digital de Cuenta › Perfil: es la que sale en el contrato.',
  BIOMETRIA: 'La firma capturada en Cédula y Huella: es la que sale en el contrato.',
};

/** 1/0 de MySQL, true/false o null → booleano. */
function si(v: unknown): boolean {
  return v === true || v === 1 || v === '1' || v === 'true';
}

interface Edicion {
  rol: RolOficina;
  /** Oficina desde la que se abrió (la que se edita); null = asignación nueva. */
  oficina: string;
  actual: ResponsableOficina | null;
}

const FIRMA_MAX_BYTES = 600 * 1024;

/** Mientras el backend no responde: los dos de hoy, para que la tabla tenga columnas. */
const ROLES_POR_DEFECTO: RolOficina[] = [
  { codigo: 'LIDER_OFICINA', ruta: 'lider-oficina', nombre: 'Líder de oficina' },
  { codigo: 'LIDER_GESTION_HUMANA', ruta: 'lider-gestion-humana', nombre: 'Líder de gestión humana' },
];

/**
 * Pestaña «Oficinas» de Parametrización de vacantes (pedido 2026-11-11): por cada oficina se escoge,
 * entre las cuentas de personal de la plataforma, el líder de oficina y el líder de gestión humana.
 * El líder de oficina firma como testigo 1 de los contratos (antes «Líderes de oficina», V80_1).
 */
@Component({
  selector: 'app-oficinas-parametrizacion',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [
    ReactiveFormsModule, MatButtonModule, MatIconModule, MatTooltipModule, MatFormFieldModule, MatInputModule,
    MatSelectModule, MatAutocompleteModule, MatSnackBarModule, MatProgressSpinnerModule,
  ],
  template: `
    <div class="oficinas">
      <p class="ayuda">
        Responsables de cada oficina. El <strong>líder de oficina</strong> firma como testigo 1 de los
        contratos de la oficina donde se entrevistó al candidato (si la oficina no tiene, firma quien
        puso al candidato en APLICA). El <strong>líder de gestión humana</strong> por ahora solo queda registrado.
      </p>

      <div class="barra">
        <mat-form-field appearance="outline" class="filtro" subscriptSizing="dynamic">
          <mat-label>Buscar oficina</mat-label>
          <mat-icon matPrefix>filter_list</mat-icon>
          <input matInput [formControl]="filtro" autocomplete="off">
        </mat-form-field>
        <span class="resumen">{{ resumen() }}</span>
      </div>

      @if (cargando()) {
        <div class="cargando"><mat-spinner diameter="32"></mat-spinner></div>
      } @else if (error(); as e) {
        <div class="error"><mat-icon>block</mat-icon> {{ e }}</div>
      } @else {
        <div class="tabla-envoltura">
          <table class="tabla">
            <thead>
              <tr>
                <th>Oficina</th>
                @for (r of roles(); track r.codigo) { <th>{{ r.nombre }}</th> }
              </tr>
            </thead>
            <tbody>
              @for (o of oficinasFiltradas(); track o) {
                <tr>
                  <td class="col-oficina">{{ o }}</td>
                  @for (r of roles(); track r.codigo) {
                    @let resp = responsable(o, r);
                    <td [class.vacia]="!resp" [class.editando]="enEdicion(o, r)" [attr.data-rol]="r.nombre">
                      @if (resp) {
                        @let origen = origenFirma(resp);
                        <div class="celda-datos">
                          <div class="celda-nombre">
                            <strong>{{ resp.nombre }}</strong>
                            <span class="celda-acciones">
                              <button mat-icon-button class="btn-mini" matTooltip="Cambiar" (click)="editar(o, r)">
                                <mat-icon>edit</mat-icon>
                              </button>
                              @if (origen === 'CARGADA' || origen === 'CUENTA') {
                                <button mat-icon-button class="btn-mini" matTooltip="Ver firma" (click)="verFirma(o, r)">
                                  <mat-icon>visibility</mat-icon>
                                </button>
                              }
                              <button mat-icon-button class="btn-mini" matTooltip="Quitar" (click)="quitar(o, r)">
                                <mat-icon>person_remove</mat-icon>
                              </button>
                            </span>
                          </div>
                          <span>{{ resp.tipo_documento }} {{ resp.documento }}</span>
                          <span class="etiquetas">
                            <span class="etiqueta" [class.ok]="origen" [class.aviso]="!origen" [matTooltip]="ayudaFirma(origen)">{{ textoFirma(origen) }}</span>
                            @if (!resp.usuario_id) {
                              <span class="etiqueta aviso" matTooltip="No hay una cuenta de la plataforma con esa cédula">Sin cuenta en la plataforma</span>
                            }
                            @if (!resp.activo) { <span class="etiqueta aviso">Inactivo</span> }
                          </span>
                        </div>
                      } @else {
                        <button mat-stroked-button class="btn-asignar" (click)="editar(o, r)">
                          <mat-icon>person_add</mat-icon> Asignar
                        </button>
                      }
                    </td>
                  }
                </tr>
                @let ed = edicion();
                @if (ed && mismaOficina(ed.oficina, o)) {
                  <tr class="fila-editor">
                    <td [attr.colspan]="roles().length + 1">
                      <section class="editor" aria-label="Asignar responsable">
                        <header class="editor-titulo">
                          <mat-icon>{{ ed.actual ? 'edit' : 'person_add' }}</mat-icon>
                          <h3>{{ ed.rol.nombre }} · {{ ed.oficina }}</h3>
                        </header>

                        <div class="editor-campos">
                          <mat-form-field appearance="outline" class="campo-oficinas" subscriptSizing="dynamic">
                            <mat-label>Oficinas</mat-label>
                            <mat-select [formControl]="oficinasSel" multiple>
                              @for (o of oficinas(); track o) {
                                <mat-option [value]="o">{{ o }}</mat-option>
                              }
                            </mat-select>
                            <mat-hint>La misma persona puede quedar en varias oficinas a la vez.</mat-hint>
                          </mat-form-field>

                          <mat-form-field appearance="outline" class="campo-persona" subscriptSizing="dynamic">
                            <mat-label>Persona (nombre, cédula o correo)</mat-label>
                            <mat-icon matPrefix>search</mat-icon>
                            <input matInput [formControl]="busqueda" [matAutocomplete]="auto" autocomplete="off" maxlength="80">
                            <mat-autocomplete #auto="matAutocomplete" [displayWith]="textoUsuario" (optionSelected)="elegir($event)">
                              @for (u of resultados(); track u.usuario_id) {
                                <mat-option [value]="u">
                                  <span class="opcion-nombre">{{ u.nombre || u.correo }}</span>
                                  <span class="opcion-detalle">{{ detalleUsuario(u) }}</span>
                                </mat-option>
                              }
                              @if (buscando()) {
                                <mat-option disabled>Buscando…</mat-option>
                              } @else if (sinResultados()) {
                                <mat-option disabled>Sin cuentas de personal con «{{ busqueda.value }}»</mat-option>
                              }
                            </mat-autocomplete>
                            <mat-hint>Solo cuentas de personal (sin aspirantes ni operarios).</mat-hint>
                          </mat-form-field>
                        </div>

                        @if (persona(); as p) {
                          <div class="persona">
                            <mat-icon>{{ p.usuario_id ? 'account_circle' : 'person_outline' }}</mat-icon>
                            <div>
                              <strong>{{ p.nombre }}</strong>
                              <span>{{ p.tipo_documento }} {{ p.documento }}{{ p.detalle ? ' · ' + p.detalle : '' }}</span>
                              @if (!p.usuario_id) {
                                <span class="nota">No hay una cuenta de la plataforma con esa cédula.</span>
                              }
                            </div>
                          </div>
                        }

                        <div class="firma">
                          <input #archivo type="file" accept="image/png,image/jpeg" hidden (change)="leerFirma($event)">
                          <button mat-stroked-button type="button" (click)="archivo.click()">
                            <mat-icon>draw</mat-icon> {{ firma() ? 'Cambiar firma' : (origenEnEditor() ? 'Cargar otra firma' : 'Cargar firma') }}
                          </button>
                          @if (firma(); as f) {
                            <img [src]="f" alt="Firma" class="firma-img">
                            <button mat-icon-button type="button" matTooltip="Quitar firma" (click)="quitarFirma()">
                              <mat-icon>close</mat-icon>
                            </button>
                          } @else {
                            <span class="nota" [class.nota-aviso]="!origenEnEditor()">{{ notaFirmaEditor() }}</span>
                          }
                        </div>

                        <div class="editor-acciones">
                          <button mat-button type="button" (click)="cerrarEditor()">Cancelar</button>
                          <button mat-flat-button color="primary" type="button" (click)="guardar()"
                                  [disabled]="!puedeGuardar() || guardando()">
                            {{ guardando() ? 'Guardando…' : 'Guardar' }}
                          </button>
                        </div>
                      </section>
                    </td>
                  </tr>
                }
                @let fv = firmaVista();
                @if (fv && mismaOficina(fv.oficina, o)) {
                  <tr class="fila-firma">
                    <td [attr.colspan]="roles().length + 1">
                      <div class="vista-firma">
                        <span>Firma · {{ fv.titulo }}</span>
                        <img [src]="fv.firma" alt="Firma registrada">
                        <button mat-icon-button matTooltip="Cerrar" (click)="firmaVista.set(null)"><mat-icon>close</mat-icon></button>
                      </div>
                    </td>
                  </tr>
                }
              } @empty {
                <tr><td [attr.colspan]="roles().length + 1" class="vacio">Ninguna oficina coincide.</td></tr>
              }
            </tbody>
          </table>
        </div>
      }

    </div>
  `,
  styles: [`
    :host { display: block; }
    .oficinas { display: flex; flex-direction: column; gap: 16px; }
    .ayuda { margin: 0; color: var(--muted, #64748b); font-size: .9rem; line-height: 1.45; }
    /* El editor se abre en una fila justo debajo de la oficina que se edita. scroll-margin: en
       Parametrización de vacantes la barra de pestañas va pegada arriba (sticky). */
    .editor { border: 1px solid var(--border, #e2e8f0); border-radius: 12px; padding: 16px; background: var(--surface, #fff);
              display: flex; flex-direction: column; gap: 12px; box-shadow: 0 4px 12px rgba(15, 23, 42, .06);
              scroll-margin-top: 72px; scroll-margin-bottom: 16px; }
    .tabla tr.fila-editor > td, .tabla tr.fila-firma > td { background: var(--surface-2, #f8fafc); padding: 4px 12px 12px; }
    .tabla td.editando { background: rgba(140, 213, 10, .10); box-shadow: inset 3px 0 0 var(--lime, #8cd50a); }
    .editor-titulo { display: flex; align-items: center; gap: 8px; }
    .editor-titulo h3 { margin: 0; font-size: 1rem; font-weight: 600; }
    .editor-campos { display: flex; flex-wrap: wrap; gap: 12px; }
    .campo-oficinas { flex: 1 1 260px; }
    .campo-persona { flex: 2 1 320px; }
    .opcion-nombre { display: block; font-weight: 500; line-height: 1.2; }
    .opcion-detalle { display: block; font-size: .78rem; opacity: .7; line-height: 1.2; }
    .persona { display: flex; align-items: flex-start; gap: 10px; padding: 10px 12px; border-radius: 8px;
               background: var(--surface-2, #f8fafc); }
    .persona div { display: flex; flex-direction: column; gap: 2px; }
    .persona span { font-size: .85rem; }
    .firma { display: flex; align-items: center; flex-wrap: wrap; gap: 8px; }
    .firma-img { max-height: 56px; max-width: 200px; border: 1px solid var(--border, #ccc); background: #fff; }
    .editor-acciones { display: flex; justify-content: flex-end; gap: 8px; }
    .nota { color: var(--muted, #64748b); font-size: .82rem; }
    .barra { display: flex; align-items: center; gap: 16px; flex-wrap: wrap; }
    .filtro { flex: 0 1 320px; }
    .resumen { color: var(--muted, #64748b); font-size: .85rem; }
    .cargando { display: flex; justify-content: center; padding: 32px; }
    .error { display: flex; align-items: center; gap: 8px; padding: 16px; border-radius: 8px;
             background: var(--warn-bg, #fef3c7); color: var(--warn-fg, #92400e); }
    .tabla-envoltura { overflow-x: auto; border: 1px solid var(--border, #e2e8f0); border-radius: 12px; }
    .tabla { width: 100%; border-collapse: collapse; font-size: .9rem; }
    .tabla th { text-align: left; padding: 10px 12px; font-weight: 600; background: var(--surface-2, #f8fafc);
                border-bottom: 1px solid var(--border, #e2e8f0); white-space: nowrap; }
    .tabla td { padding: 8px 12px; border-bottom: 1px solid var(--border, #e2e8f0); vertical-align: middle; }
    .tabla tr:last-child td { border-bottom: none; }
    .col-oficina { font-weight: 600; white-space: nowrap; }
    .celda-datos { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
    .celda-datos > span { font-size: .82rem; color: var(--muted, #64748b); }
    /* Los botones van pegados al nombre que editan (pedido 2026-11-11). */
    .celda-nombre { display: flex; align-items: center; flex-wrap: wrap; gap: 2px 6px; }
    .celda-acciones { display: inline-flex; align-items: center; }
    .btn-mini { --mat-icon-button-state-layer-size: 30px; --mdc-icon-button-state-layer-size: 30px;
                width: 30px; height: 30px; padding: 5px; color: var(--muted, #64748b); }
    .btn-mini mat-icon { font-size: 18px; width: 18px; height: 18px; }
    .btn-mini:hover { color: var(--navy, #21263c); }
    .nota-aviso { color: var(--warn-fg, #92400e); }
    .etiquetas { display: flex; flex-wrap: wrap; gap: 4px; }
    .etiqueta { font-size: .72rem; padding: 1px 8px; border-radius: 999px; background: var(--surface-2, #f1f5f9);
                color: var(--muted, #64748b); }
    .etiqueta.ok { background: rgba(140, 213, 10, .18); color: var(--navy, #21263c); }
    .etiqueta.aviso { background: var(--warn-bg, #fef3c7); color: var(--warn-fg, #92400e); }
    .btn-asignar { opacity: .85; }
    .vacio { text-align: center; padding: 24px; color: var(--muted, #64748b); }
    .vista-firma { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .vista-firma img { max-height: 90px; max-width: 280px; background: #fff; border: 1px solid #ccc; }
    @media (max-width: 700px) {
      .tabla thead { display: none; }
      .tabla, .tabla tbody, .tabla tr, .tabla td { display: block; width: 100%; box-sizing: border-box; }
      .tabla tr { border-bottom: 1px solid var(--border, #e2e8f0); padding: 4px 0; }
      .tabla td { border-bottom: none; }
      .tabla td[data-rol]::before { content: attr(data-rol); display: block; font-size: .72rem; font-weight: 600;
                                    text-transform: uppercase; letter-spacing: .03em; color: var(--muted, #64748b); }
    }
  `],
})
export class OficinasParametrizacionComponent implements OnInit {
  private svc = inject(OficinasService);
  private admin = inject(AdminService);
  private snack = inject(MatSnackBar);
  private destroyRef = inject(DestroyRef);
  private host = inject(ElementRef);
  private injector = inject(Injector);

  roles = signal<RolOficina[]>(ROLES_POR_DEFECTO);
  responsables = signal<ResponsableOficina[]>([]);
  sedes = signal<string[]>([]);
  cargando = signal(true);
  error = signal<string | null>(null);
  guardando = signal(false);

  edicion = signal<Edicion | null>(null);
  persona = signal<Persona | null>(null);
  /** Firma nueva elegida en el editor (data URL). */
  firma = signal<string | null>(null);
  firmaQuitada = signal(false);
  /** Firma abierta con «Ver firma»: se muestra en una fila debajo de su oficina. */
  firmaVista = signal<{ oficina: string; titulo: string; firma: string } | null>(null);

  resultados = signal<UsuarioResponsable[]>([]);
  buscando = signal(false);
  sinResultados = signal(false);

  filtro = new FormControl('', { nonNullable: true });
  busqueda = new FormControl<string | UsuarioResponsable>('', { nonNullable: true });
  oficinasSel = new FormControl<string[]>([], { nonNullable: true });
  private textoFiltro = signal('');
  private oficinasElegidas = signal<string[]>([]);

  /** Oficinas de Selección + las que ya tengan responsable (aunque la sede ya no opere). */
  oficinas = computed(() => {
    const vistos = new Set<string>();
    const out: string[] = [];
    for (const o of [...this.sedes(), ...this.responsables().map((r) => r.oficina)]) {
      const k = claveOficina(o);
      if (!k || vistos.has(k)) continue;
      vistos.add(k);
      out.push(o);
    }
    return out.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
  });

  oficinasFiltradas = computed(() => {
    const f = claveOficina(this.textoFiltro());
    return f ? this.oficinas().filter((o) => claveOficina(o).includes(f)) : this.oficinas();
  });

  private porCelda = computed(() => new Map(this.responsables().map((r) => [this.clave(r.oficina, r.rol), r])));

  resumen = computed(() => {
    const total = this.oficinas().length;
    if (!total) return '';
    return this.roles()
      .map((r) => `${r.nombre}: ${this.oficinas().filter((o) => this.responsable(o, r)).length}/${total}`)
      .join(' · ');
  });

  puedeGuardar = computed(() => {
    const p = this.persona();
    return !!p && !!p.nombre.trim() && !!p.documento.trim() && this.oficinasElegidas().length > 0;
  });

  ngOnInit(): void {
    this.admin.traerSucursales().subscribe({
      next: (data: unknown) => this.sedes.set(nombresSedesSeleccion(data)),
      error: () => this.sedes.set([]),
    });
    this.filtro.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((v) => this.textoFiltro.set(v));
    this.oficinasSel.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((v) => this.oficinasElegidas.set(v ?? []));
    this.busqueda.valueChanges.pipe(
      debounceTime(300),
      distinctUntilChanged(),
      switchMap((v) => {
        const q = typeof v === 'string' ? v.trim() : '';
        this.sinResultados.set(false);
        if (q.length < 2) { this.buscando.set(false); return of([] as UsuarioResponsable[]); }
        this.buscando.set(true);
        return this.svc.buscarUsuarios(q).pipe(catchError(() => of([] as UsuarioResponsable[])));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe((lista) => {
      this.buscando.set(false);
      this.resultados.set(lista ?? []);
      const q = this.busqueda.value;
      this.sinResultados.set(typeof q === 'string' && q.trim().length >= 2 && !(lista ?? []).length);
    });
    this.cargar();
  }

  responsable(oficina: string, rol: RolOficina): ResponsableOficina | null {
    return this.porCelda().get(this.clave(oficina, rol.codigo)) ?? null;
  }

  detalleUsuario(u: UsuarioResponsable): string {
    return [u.documento ? `${u.tipo_documento || 'CC'} ${u.documento}` : null, u.rol, u.sede].filter(Boolean).join(' · ');
  }

  private clave(oficina: string, rol: string): string {
    return `${claveOficina(oficina)}|${rol}`;
  }

  private cargar(): void {
    this.cargando.set(true);
    this.svc.responsables().subscribe({
      next: (r) => {
        if (r?.roles?.length) this.roles.set(r.roles);
        this.responsables.set(r?.responsables ?? []);
        this.error.set(null);
        this.cargando.set(false);
      },
      error: (e) => {
        this.cargando.set(false);
        this.error.set(e?.status === 403
          ? 'Solo ADMIN o GERENCIA pueden ver y cambiar los responsables de las oficinas.'
          : 'No se pudieron cargar los responsables de las oficinas.');
      },
    });
  }

  editar(oficina: string, rol: RolOficina): void {
    const actual = this.responsable(oficina, rol);
    this.edicion.set({ rol, oficina, actual });
    this.firma.set(null);
    this.firmaQuitada.set(false);
    this.resultados.set([]);
    this.busqueda.setValue('', { emitEvent: false });
    this.oficinasSel.setValue([oficina]);
    this.persona.set(actual ? {
      usuario_id: actual.usuario_id, nombre: actual.nombre, documento: actual.documento,
      tipo_documento: actual.tipo_documento || 'CC',
      firma_cuenta: si(actual.tiene_firma_cuenta), firma_biometrica: si(actual.tiene_firma_biometrica),
    } : null);
    this.firmaVista.set(null);
    // El editor se abre justo debajo de la fila; si queda por fuera de la vista, se acerca lo justo.
    this.mostrar('.fila-editor .editor');
  }

  /** De dónde sale la firma de un responsable (lo calcula ms-hr; el respaldo es para un backend viejo). */
  origenFirma(r: ResponsableOficina): OrigenFirma {
    if (r.firma_origen !== undefined) return r.firma_origen;
    return si(r.tiene_firma) ? 'CARGADA' : null;
  }

  textoFirma(o: OrigenFirma): string {
    return o ? TEXTO_FIRMA[o] : 'Sin firma';
  }

  ayudaFirma(o: OrigenFirma): string {
    return o ? AYUDA_FIRMA[o]
      : 'No tiene firma cargada aquí, ni en su cuenta, ni biométrica: el contrato sale con el espacio en blanco.';
  }

  /** La firma que quedaría al guardar lo que hay en el editor. */
  origenEnEditor = computed<OrigenFirma>(() => {
    const ed = this.edicion();
    const p = this.persona();
    if (this.firma()) return 'CARGADA';
    if (!p) return null;
    const misma = !!ed?.actual && ed.actual.documento === p.documento;
    if (misma && !this.firmaQuitada() && si(ed!.actual!.tiene_firma)) return 'CARGADA';
    if (p.firma_cuenta) return 'CUENTA';
    if (p.firma_biometrica) return 'BIOMETRIA';
    return null;
  });

  notaFirmaEditor = computed(() => {
    const ed = this.edicion();
    const p = this.persona();
    if (!p) return 'Escoja la persona para ver si ya tiene firma.';
    const cambiaPersona = !!ed?.actual && ed.actual.documento !== p.documento && si(ed.actual.tiene_firma);
    const antes = this.firmaQuitada() ? 'Se quitará la firma cargada. '
      : cambiaPersona ? 'La firma cargada era de la persona anterior y se quitará. ' : '';
    switch (this.origenEnEditor()) {
      case 'CARGADA': return 'Se conserva la firma cargada aquí.';
      case 'CUENTA': return antes + 'Se usará la firma de su cuenta (Cuenta › Perfil). Puede cargar otra si prefiere.';
      case 'BIOMETRIA': return antes + 'Se usará su firma biométrica (Cédula y Huella). Puede cargar otra si prefiere.';
      default: return antes + 'No tiene firma: cárguela aquí o pídale que la registre en Cuenta › Perfil.';
    }
  });

  mismaOficina(a: string, b: string): boolean {
    return claveOficina(a) === claveOficina(b);
  }

  /** Celda que se está editando (se resalta mientras el editor está abierto debajo). */
  enEdicion(oficina: string, rol: RolOficina): boolean {
    const ed = this.edicion();
    return !!ed && ed.rol.codigo === rol.codigo && this.mismaOficina(ed.oficina, oficina);
  }

  /** Desplaza lo mínimo para que el elemento se vea, después de que Angular lo pinte. */
  private mostrar(selector: string): void {
    afterNextRender(() => {
      const el = (this.host.nativeElement as HTMLElement).querySelector(selector) as HTMLElement | null;
      if (el && typeof el.scrollIntoView === 'function') el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }, { injector: this.injector });
  }

  /** Lo que muestra el input al escoger una cuenta (el control guarda el objeto). */
  textoUsuario = (u: string | UsuarioResponsable | null): string =>
    typeof u === 'string' ? u : (u?.nombre || u?.correo || '');

  cerrarEditor(): void {
    this.edicion.set(null);
    this.persona.set(null);
    this.firma.set(null);
    this.firmaQuitada.set(false);
    this.resultados.set([]);
    this.busqueda.setValue('', { emitEvent: false });
  }

  elegir(ev: MatAutocompleteSelectedEvent): void {
    const u = ev.option.value as UsuarioResponsable;
    this.persona.set({
      usuario_id: u.usuario_id,
      nombre: (u.nombre || '').trim().toUpperCase(),
      documento: String(u.documento ?? '').trim(),
      tipo_documento: tipoDocumento(u.tipo_documento),
      detalle: [u.rol, u.sede].filter(Boolean).join(' · '),
      firma_cuenta: si(u.tiene_firma_cuenta),
      firma_biometrica: si(u.tiene_firma_biometrica),
    });
    // El input queda con el nombre y no dispara otra búsqueda.
    this.busqueda.setValue(this.textoUsuario(u), { emitEvent: false });
    if (!u.nombre?.trim() || !u.documento) this.aviso('Esa cuenta no tiene nombre o cédula registrados: complétela en Gestión de usuarios.');
  }

  leerFirma(ev: Event): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (!['image/png', 'image/jpeg'].includes(file.type)) { this.aviso('La firma debe ser PNG o JPG'); return; }
    if (file.size > FIRMA_MAX_BYTES) { this.aviso('La firma pesa más de 600 KB'); return; }
    const fr = new FileReader();
    fr.onload = () => { this.firma.set(String(fr.result)); this.firmaQuitada.set(false); };
    fr.readAsDataURL(file);
  }

  quitarFirma(): void {
    this.firma.set(null);
    this.firmaQuitada.set(true);
  }

  async guardar(): Promise<void> {
    const ed = this.edicion();
    const p = this.persona();
    if (!ed || !p || !this.puedeGuardar()) return;
    const base: ResponsablePayload = {
      usuario_id: p.usuario_id,
      nombre: p.nombre.trim(),
      documento: p.documento.trim(),
      tipo_documento: p.tipo_documento || 'CC',
      activo: true,
    };
    this.guardando.set(true);
    let ok = 0;
    const fallidas: string[] = [];
    for (const oficina of this.oficinasSel.value) {
      const body: ResponsablePayload = { ...base };
      const antes = this.responsable(oficina, ed.rol);
      if (this.firma()) body.firma = this.firma()!;
      else if (this.firmaQuitada()) body.firma = '';
      // La firma cargada era de la persona que estaba: no puede quedar pegada a la nueva.
      else if (antes && si(antes.tiene_firma) && antes.documento !== base.documento) body.firma = '';
      try {
        await firstValueFrom(this.svc.guardar(oficina, ed.rol, body));
        ok++;
      } catch (e: any) {
        fallidas.push(`${oficina}${e?.error?.error ? ` (${e.error.error})` : ''}`);
      }
    }
    this.guardando.set(false);
    this.aviso(fallidas.length
      ? `Guardado en ${ok}; fallaron: ${fallidas.join(', ')}`
      : `${ed.rol.nombre} guardado en ${ok} oficina(s)`);
    if (!fallidas.length) this.cerrarEditor();
    this.cargar();
  }

  verFirma(oficina: string, rol: RolOficina): void {
    this.svc.firma(oficina, rol).subscribe({
      next: (r) => {
        const de = r.origen === 'CUENTA' ? ' (de su cuenta)' : ' (cargada aquí)';
        this.firmaVista.set({ oficina, titulo: `${rol.nombre} de ${oficina}${de}`, firma: r.firma });
        this.mostrar('.fila-firma .vista-firma');
      },
      error: () => this.aviso('No se pudo cargar la firma'),
    });
  }

  quitar(oficina: string, rol: RolOficina): void {
    const consecuencia = rol.codigo === 'LIDER_OFICINA'
      ? ' El testigo 1 de los contratos de esa oficina pasará a ser quien pone APLICA.'
      : '';
    if (!confirm(`¿Quitar el ${rol.nombre.toLowerCase()} de ${oficina}?${consecuencia}`)) return;
    this.svc.quitar(oficina, rol).subscribe({
      next: () => {
        this.aviso(`${rol.nombre} de ${oficina} quitado`);
        const ed = this.edicion();
        if (ed && ed.rol.codigo === rol.codigo && claveOficina(ed.oficina) === claveOficina(oficina)) this.cerrarEditor();
        this.cargar();
      },
      error: () => this.aviso('No se pudo quitar'),
    });
  }

  private aviso(msg: string): void {
    this.snack.open(msg, 'Cerrar', { duration: 4500 });
  }
}

/** Tipo de documento como lo acepta ms-hr (solo letras, mayúsculas); CC si no viene. */
export function tipoDocumento(valor: string | null | undefined): string {
  const t = String(valor ?? '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 10);
  return t || 'CC';
}

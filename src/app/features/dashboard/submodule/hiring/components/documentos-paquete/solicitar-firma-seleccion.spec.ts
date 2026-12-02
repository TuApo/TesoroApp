import Swal from 'sweetalert2';
import { elegirDocumentosAFirmar, CuadroSolicitarFirma } from './solicitar-firma-seleccion';

/** Cuadro «Solicitar firma» con el SweetAlert real: casillas, maestro y lo que devuelve. */
describe('elegirDocumentosAFirmar', () => {
  const cuadro: CuadroSolicitarFirma = {
    correo: 'maria@correo.co',
    correoConfirmado: true,
    pendiente: false,
    documentos: [
      { clave: 'contrato', nombre: 'Contrato', diligenciados: 0 },
      { clave: 'ficha-tecnica', nombre: 'Ficha técnica', diligenciados: 3 },
      { clave: 'tratamiento-datos', nombre: 'Tratamiento <de> datos', diligenciados: 0 },
    ],
  };

  const espera = () => new Promise((r) => setTimeout(r, 0));
  const casillas = () => Array.from(Swal.getPopup()!.querySelectorAll<HTMLInputElement>('input.dp-firma-doc'));
  const maestro = () => Swal.getPopup()!.querySelector<HTMLInputElement>('#dp-firma-todos')!;
  const texto = (sel: string) => Swal.getPopup()!.querySelector(sel)!.textContent;

  /** Abre el cuadro; la promesa va envuelta para que el await no espere a que se cierre. */
  async function abrir(): Promise<{ p: Promise<string[] | null> }> {
    const p = elegirDocumentosAFirmar(cuadro);
    await espera();
    return { p };
  }

  afterEach(() => Swal.close());

  it('lista todos los documentos marcados y, sin tocar nada, devuelve todos', async () => {
    const { p } = await abrir();
    expect(casillas().map((c) => c.value)).toEqual(['contrato', 'ficha-tecnica', 'tratamiento-datos']);
    expect(casillas().every((c) => c.checked)).toBeTrue();
    expect(maestro().checked).toBeTrue();
    expect(texto('#dp-firma-todos-txt')).toBe('Deseleccionar todos');
    expect(Swal.getPopup()!.innerHTML).toContain('Tratamiento &lt;de&gt; datos');
    expect(Swal.getPopup()!.textContent).toContain('Diligenciado · 3 datos');
    Swal.clickConfirm();
    expect(await p).toEqual(['contrato', 'ficha-tecnica', 'tratamiento-datos']);
  });

  it('con un subconjunto devuelve solo los marcados y el maestro queda indeterminado', async () => {
    const { p } = await abrir();
    casillas()[1].click();   // desmarca la ficha técnica
    expect(maestro().indeterminate).toBeTrue();
    expect(maestro().checked).toBeFalse();
    expect(texto('#dp-firma-todos-txt')).toBe('Seleccionar todos');
    expect(texto('#dp-firma-cuenta')).toBe('2 de 3');
    expect(Swal.getPopup()!.querySelector<HTMLElement>('#dp-firma-parcial')!.style.display).toBe('');
    expect(casillas()[1].closest('.dpf-doc')!.classList.contains('marcado')).toBeFalse();
    expect(Swal.getConfirmButton()!.textContent).toBe('Solicitar firma (2)');
    Swal.clickConfirm();
    expect(await p).toEqual(['contrato', 'tratamiento-datos']);
  });

  it('Deseleccionar todos deja el botón deshabilitado y no deja enviar', async () => {
    const { p } = await abrir();
    maestro().click();
    expect(casillas().some((c) => c.checked)).toBeFalse();
    expect(Swal.getConfirmButton()!.disabled).toBeTrue();
    expect(texto('#dp-firma-cuenta')).toBe('0 de 3');
    // Aunque se fuerce la confirmación, avisa y no cierra.
    Swal.getConfirmButton()!.disabled = false;
    Swal.clickConfirm();
    await espera();
    expect(Swal.isVisible()).toBeTrue();
    expect(Swal.getValidationMessage()!.textContent).toContain('Marca al menos un documento');
    // Seleccionar todos vuelve a marcarlos.
    maestro().click();
    expect(casillas().every((c) => c.checked)).toBeTrue();
    expect(Swal.getConfirmButton()!.disabled).toBeFalse();
    Swal.clickConfirm();
    expect(await p).toEqual(['contrato', 'ficha-tecnica', 'tratamiento-datos']);
  });

  it('desde parcial, el maestro marca todos', async () => {
    const { p } = await abrir();
    casillas()[0].click();
    maestro().click();
    expect(casillas().every((c) => c.checked)).toBeTrue();
    expect(maestro().indeterminate).toBeFalse();
    Swal.clickConfirm();
    expect((await p)!.length).toBe(3);
  });

  it('Cancelar devuelve null', async () => {
    const { p } = await abrir();
    Swal.clickCancel();
    expect(await p).toBeNull();
  });

  // 23-nov-2026: lo ya firmado en la oficina no se reenvía sin querer (se firmaría de nuevo).
  it('los ya firmados para este contrato salen sin marcar y con su chip', async () => {
    const p = elegirDocumentosAFirmar({ ...cuadro, documentos: [
      { ...cuadro.documentos[0], firmado: 'en la oficina el 23/11/2026 15:52:16' },
      cuadro.documentos[1], cuadro.documentos[2]] });
    await espera();
    expect(casillas().map((c) => c.checked)).toEqual([false, true, true]);
    expect(texto('#dp-firma-cuenta')).toBe('2 de 3');
    expect(texto('.dpf-chip.firmado')).toBe('Ya firmado en la oficina el 23/11/2026 15:52:16');
    Swal.clickConfirm();
    expect(await p).toEqual(['ficha-tecnica', 'tratamiento-datos']);
  });
});
